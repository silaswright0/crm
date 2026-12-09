"use server";

import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import { db } from "@/lib/db";
import { mcpTokens, users, workspaces } from "@/lib/db/schema";
import { seedWorkspace } from "@/lib/db/seed";
import { isEmail, text } from "@/lib/format";
import { isMailProblem } from "@/lib/mail";
import { providerForHost } from "@/lib/mail-providers";
import * as book from "@/lib/book";
import { isRecordId } from "@/lib/ids";
import { allow, allowClient } from "@/lib/rate-limit";
import { completeReset, passwordProblem, requestReset } from "@/lib/password-reset";
import { passwordResetAvailable } from "@/lib/system-mail";
import { emailVerificationRequired, isVerified, sendVerification } from "@/lib/email-verification";
import { billingConfigured, cancelSubscriptionNow, createCheckout, type BillingInterval } from "@/lib/billing";
import { deleteWorkspace } from "@/lib/account";
import { mintApiKey, revokeApiKey } from "@/lib/api/keys";
import { CONSULT_HIDDEN_COOKIE } from "@/lib/help";
import { importOrganizations, importPeople, importSource } from "@/lib/import";
import { BATCH_ROWS, DUPLICATE_MODES, type DuplicateMode, type ImportKind, type ImportSummary } from "@/lib/import-fields";
import { planSwitchAllowed } from "@/lib/runtime";
import { requireWorkspace } from "@/lib/session";
import { tokenHash as hashToken } from "@/lib/tokens";
import type { PipelineKind, Plan } from "@/lib/types";

function refresh() {
  revalidatePath("/", "layout");
}

function optionalId(value: FormDataEntryValue | null) {
  const id = text(value);
  if (!id) return null;
  return isRecordId(id) ? id : undefined;
}

function hasDbCode(error: unknown, code: string) {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && current.code === code) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

function isUniqueViolation(error: unknown) {
  return hasDbCode(error, "23505");
}

function boardHref(kind: PipelineKind, view: string, column?: "full" | "last") {
  const base = kind === "onboarding" ? "/onboarding" : "/sales";
  const path = view === "list" ? `${base}?view=list` : base;
  if (!column) return path;
  return path.includes("?") ? `${path}&column=${column}` : `${path}?column=${column}`;
}

function boardKind(value: string): PipelineKind | null {
  return value === "sales" || value === "onboarding" ? value : null;
}

async function enter(email: string, password: string, failure: string, redirectTo = "/counter") {
  try {
    await signIn("credentials", { email, password, redirectTo });
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    redirect(failure);
  }
}

const MCP_ISSUED = "ml_mcp_issued";
const HOOK_ISSUED = "ml_hook_issued";
const HOUR_MS = 60 * 60 * 1000;

function issuedCookie(maxAge: number, path = "/mcp") {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: (process.env.APP_URL ?? "").startsWith("https://"),
    path,
    maxAge,
  };
}

/** Hides the setup-call line on Home for this browser. It does not come back. */
export async function hideConsult() {
  await requireWorkspace();
  const jar = await cookies();
  jar.set(CONSULT_HIDDEN_COOKIE, "1", issuedCookie(60 * 60 * 24 * 365, "/"));
  revalidatePath("/counter");
}

/** A new webhook token is stored only as a hash, so it rides a two-minute cookie to be shown once. */
async function issueHookToken(id: string, token: string) {
  const jar = await cookies();
  jar.set(HOOK_ISSUED, `${id}.${token}`, issuedCookie(120, "/automations"));
}

export async function signup(formData: FormData) {
  if (!(await allowClient("signup", 5, HOUR_MS))) redirect("/?mode=signup&error=slow");
  const name = text(formData.get("name"));
  const email = text(formData.get("email")).toLowerCase();
  const password = String(formData.get("password") ?? "");
  const workspaceName = text(formData.get("workspace"));

  if (!name || !workspaceName || !password) {
    redirect("/?mode=signup&error=missing");
  }
  // bcrypt reads only the first 72 bytes, so a longer password would silently stop counting past that.
  if (password.length < 10 || Buffer.byteLength(password, "utf8") > 72) redirect("/?mode=signup&error=password");
  if (!isEmail(email)) redirect("/?mode=signup&error=email");

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existing) redirect("/?mode=signup&error=unavailable");

  const verify = emailVerificationRequired();
  let created: { id: string } | undefined;
  try {
    created = await db.transaction(async (tx) => {
      const [workspace] = await tx
        .insert(workspaces)
        .values({ name: workspaceName })
        .returning({ id: workspaces.id });
      if (!workspace) throw new Error("Could not open a workspace.");

      const [user] = await tx
        .insert(users)
        .values({
          name,
          email,
          passwordHash: await bcrypt.hash(password, 10),
          workspaceId: workspace.id,
          emailVerifiedAt: verify ? null : new Date(),
        })
        .returning({ id: users.id });
      await seedWorkspace(tx, workspace.id);
      return user;
    });
  } catch (error) {
    if (isUniqueViolation(error)) redirect("/?mode=signup&error=unavailable");
    throw error;
  }

  if (verify && created) {
    try {
      await sendVerification({ id: created.id, name, email });
    } catch (error) {
      // The account is open either way; the banner offers to send the link again.
      console.error("verification email failed", error instanceof Error ? error.message : "unknown");
    }
  }
  await enter(email, password, "/?error=opened");
}

export async function login(formData: FormData) {
  if (!(await allowClient("login", 30, 15 * 60 * 1000))) redirect("/?error=slow");
  const email = text(formData.get("email")).toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!isEmail(email)) redirect("/?error=email");
  if (!password) redirect("/?error=CredentialsSignin");
  // Per-address cap too, so guessing one account's password from many IPs still slows down.
  if (!allow(`login-email:${email}`, 10, HOUR_MS)) redirect("/?error=slow");
  await enter(email, password, "/?error=CredentialsSignin");
}

export async function requestPasswordReset(formData: FormData) {
  if (!passwordResetAvailable()) redirect("/");
  if (!(await allowClient("reset", 5, HOUR_MS))) redirect("/reset?error=slow");
  const email = text(formData.get("email")).toLowerCase();
  if (!isEmail(email)) redirect("/reset?error=email");
  if (!allow(`reset-email:${email}`, 3, HOUR_MS)) redirect("/reset?error=slow");
  let outcome: Awaited<ReturnType<typeof requestReset>>;
  try {
    outcome = await requestReset(email);
  } catch (error) {
    console.error("password reset request failed", error instanceof Error ? error.message : "unknown");
    outcome = "failed";
  }
  if (outcome === "no-account") redirect("/reset?error=no-account");
  if (outcome === "failed") redirect("/reset?error=send");
  redirect(outcome === "logged" ? "/reset?sent=log" : "/reset?sent=1");
}

export async function completePasswordReset(formData: FormData) {
  const token = text(formData.get("token"));
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (!/^[0-9a-f]{64}$/.test(token)) redirect("/reset?error=link");
  if (!(await allowClient("reset-complete", 20, HOUR_MS))) redirect(`/reset/${token}?error=slow`);
  if (password !== confirm) redirect(`/reset/${token}?error=match`);
  if (passwordProblem(password)) redirect(`/reset/${token}?error=password`);
  const result = await completeReset(token, password);
  if (!result.ok) redirect(result.code === "link" ? "/reset?error=link" : `/reset/${token}?error=${result.code}`);
  redirect("/?notice=reset");
}

export async function resendVerification() {
  const { user } = await requireWorkspace();
  if (isVerified(user)) redirect("/counter");
  if (!allow(`verify-resend:${user.id}`, 3, HOUR_MS)) redirect("/counter?verify=slow");
  const outcome = await sendVerification(user);
  redirect(outcome === "failed" ? "/counter?verify=failed" : outcome === "logged" ? "/counter?verify=logged" : "/counter?verify=sent");
}

export async function changePassword(formData: FormData) {
  const { user } = await requireWorkspace();
  if (!allow(`change-password:${user.id}`, 10, HOUR_MS)) redirect("/settings?password=slow");
  const current = String(formData.get("current") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (!(await bcrypt.compare(current, user.passwordHash))) redirect("/settings?password=current");
  if (password !== confirm) redirect("/settings?password=match");
  if (passwordProblem(password)) redirect("/settings?password=length");
  await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(password, 10), passwordChangedAt: new Date() })
    .where(eq(users.id, user.id));
  // The change signs out every session, this one included, so sign this one straight back in.
  await enter(user.email, password, "/?notice=reset", "/settings?password=changed");
}

/** Delete the signed-in book and everything in it, after the password and the book's name. */
export async function deleteAccount(formData: FormData) {
  const { workspace, user } = await requireWorkspace();
  if (!allow(`delete-account:${user.id}`, 10, HOUR_MS)) redirect("/settings?delete=slow");
  if (text(formData.get("confirm")) !== workspace.name) redirect("/settings?delete=name");
  if (!(await bcrypt.compare(String(formData.get("password") ?? ""), user.passwordHash))) redirect("/settings?delete=password");
  // Stop billing first: a book must not be deleted while Stripe keeps charging for it.
  if (!(await cancelSubscriptionNow(workspace))) redirect("/settings?delete=billing");
  await deleteWorkspace(workspace.id);
  await signOut({ redirectTo: "/?notice=deleted" });
}

export async function logout() {
  await signOut({ redirectTo: "/" });
}

export async function createPerson(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.createPerson(workspace.id, {
    name: text(formData.get("name")),
    email: text(formData.get("email")),
  });
  if (!result.ok) return;
  refresh();
  if (text(formData.get("return")) === "record") redirect(`/people/${result.data.id}`);
}

export async function createOrganization(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.createOrganization(workspace.id, {
    name: text(formData.get("name")),
    domain: text(formData.get("domain")),
  });
  if (!result.ok) return;
  refresh();
  if (text(formData.get("return")) === "record") redirect(`/organizations/${result.data.id}`);
}

/** One batch of an import from the People or Organizations import page. The page sends at most
 * BATCH_ROWS rows at a time; every row is checked again on the server. */
export async function importBatch(input: {
  kind: ImportKind;
  rows: unknown[];
  duplicates: DuplicateMode;
  source: string;
  last: boolean;
}): Promise<ImportSummary | { error: string }> {
  const { workspace } = await requireWorkspace();
  if (input?.kind !== "people" && input?.kind !== "organizations") return { error: "Choose people or organizations." };
  if (!Array.isArray(input.rows) || input.rows.length > BATCH_ROWS) return { error: "That batch is too large." };
  if (!DUPLICATE_MODES.includes(input.duplicates)) return { error: "Choose what to do with duplicates." };
  // 5,000 rows is 25 batches or more; this leaves room for a few imports in a row.
  if (!allow(`import:${workspace.id}`, 150, HOUR_MS)) return { error: "Too many imports in the last hour. Wait a while, then try again." };
  const options = { duplicates: input.duplicates, source: importSource(input.source) };
  try {
    const summary =
      input.kind === "people"
        ? await importPeople(workspace.id, input.rows, options)
        : await importOrganizations(workspace.id, input.rows, options);
    if (input.last) refresh();
    return summary;
  } catch (error) {
    console.error("import failed", error instanceof Error ? error.message : "unknown");
    return { error: "That batch could not be saved. Nothing from it was written; try again." };
  }
}

export async function updatePerson(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const organizationId = optionalId(formData.get("organizationId"));
  if (organizationId === undefined) return;
  const result = await book.updatePerson(workspace.id, {
    id: text(formData.get("id")),
    name: text(formData.get("name")),
    email: text(formData.get("email")),
    phone: text(formData.get("phone")),
    title: text(formData.get("title")),
    organizationId,
  });
  if (!result.ok) return;
  refresh();
}

export async function updateOrganization(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.updateOrganization(workspace.id, {
    id: text(formData.get("id")),
    name: text(formData.get("name")),
    domain: text(formData.get("domain")),
    industry: text(formData.get("industry")),
  });
  if (!result.ok) return;
  refresh();
}

export async function createCard(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.createCard(workspace.id, {
    stageId: text(formData.get("stageId")),
    organization: text(formData.get("organization")),
    person: text(formData.get("person")),
    title: text(formData.get("title")),
    value: text(formData.get("value")),
  });
  if (!result.ok) return;
  refresh();
}

export async function moveCard(cardId: string, stageId: string) {
  const { workspace } = await requireWorkspace();
  const result = await book.moveCard(workspace.id, cardId, stageId);
  if (!result.ok) return;
  refresh();
}

export async function moveCardFromForm(formData: FormData) {
  await moveCard(text(formData.get("cardId")), text(formData.get("stageId")));
}

export async function addStage(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const kind = boardKind(text(formData.get("kind")));
  const view = text(formData.get("view"));
  const name = text(formData.get("name"));
  if (!kind) return;
  if (!name.trim()) redirect(boardHref(kind, view));

  const result = await book.addStage(workspace.id, { kind, name });
  if (!result.ok) return;
  refresh();
  redirect(boardHref(kind, view));
}

export async function deleteStage(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const stageId = text(formData.get("stageId"));
  const view = text(formData.get("view"));
  if (!stageId) return;

  const result = await book.deleteStage(workspace.id, stageId);
  if (!result.ok) {
    if (result.kind && (result.code === "last" || result.code === "full")) {
      redirect(boardHref(result.kind, view, result.code));
    }
    return;
  }
  refresh();
  redirect(boardHref(result.data.kind, view));
}

export async function moveStage(stageId: string, direction: "left" | "right") {
  const { workspace } = await requireWorkspace();
  const result = await book.moveStage(workspace.id, stageId, direction);
  if (!result.ok) return;
  refresh();
}

export async function renameStage(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const view = text(formData.get("view"));
  const result = await book.renameStage(workspace.id, {
    stageId: text(formData.get("stageId")),
    name: text(formData.get("name")),
  });
  if (!result.ok) return;
  refresh();
  redirect(boardHref(result.data.kind, view));
}

export async function editCard(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.updateCard(workspace.id, {
    id: text(formData.get("id")),
    title: text(formData.get("title")),
    value: text(formData.get("value")),
  });
  if (!result.ok) return;
  refresh();
}

export async function saveComment(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.saveComment(workspace.id, {
    id: text(formData.get("id")),
    comment: String(formData.get("comment") ?? ""),
  });
  if (!result.ok) return;
  refresh();
}

export async function deleteCard(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.deleteCard(workspace.id, text(formData.get("id")));
  if (!result.ok) return;
  refresh();
}

export async function updateCard(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const personId = optionalId(formData.get("personId"));
  if (personId === undefined) return;
  const result = await book.updateCard(workspace.id, {
    id: text(formData.get("id")),
    title: text(formData.get("title")),
    personId,
    value: text(formData.get("value")),
  });
  if (!result.ok) return;
  refresh();
}

export async function addNote(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const cardId = optionalId(formData.get("cardId"));
  const personId = optionalId(formData.get("personId"));
  const organizationId = optionalId(formData.get("organizationId"));
  if (cardId === undefined || personId === undefined || organizationId === undefined) return;

  const result = await book.addNote(workspace.id, {
    body: text(formData.get("body")),
    cardId,
    personId,
    organizationId,
  });
  if (!result.ok) return;
  refresh();
}

export async function saveNextAction(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const actionId = optionalId(formData.get("actionId"));
  if (actionId === undefined) return;
  const cardId = actionId ? null : optionalId(formData.get("cardId"));
  const personId = actionId ? null : optionalId(formData.get("personId"));
  const organizationId = actionId ? null : optionalId(formData.get("organizationId"));
  if (cardId === undefined || personId === undefined || organizationId === undefined) return;

  const result = await book.saveNextAction(workspace.id, {
    text: text(formData.get("text")),
    dueOn: text(formData.get("dueOn")),
    actionId,
    cardId,
    personId,
    organizationId,
  });
  if (!result.ok) return;
  refresh();
}

export async function completeNextAction(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.completeNextAction(workspace.id, text(formData.get("actionId")));
  if (!result.ok) return;
  refresh();
}

export async function toggleChecklist(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.toggleChecklist(workspace.id, text(formData.get("itemId")));
  if (!result.ok) return;
  refresh();
}

const UPGRADE = "/settings?billing=upgrade";

/** The signed-in book, if it is on Pro. A Free book is sent to Settings, which says why. */
async function proWorkspace() {
  const session = await requireWorkspace();
  if (session.workspace.plan !== "pro") redirect(UPGRADE);
  return session;
}

/** book.ts re-checks the plan; if the book left Pro mid-request, say so instead of doing nothing. */
function upgradeIfRefused(result: { ok: boolean; code?: string }) {
  if (!result.ok && result.code === "pro") redirect(UPGRADE);
}

const API_ISSUED = "ml_api_issued";

/** A new API key, shown once on the Developers page by way of a two-minute cookie. */
export async function createApiKey(formData: FormData) {
  const session = await proWorkspace();
  if (!allow(`api-key:${session.workspace.id}`, 20, HOUR_MS)) redirect("/developers?error=slow");
  const result = await mintApiKey(session.workspace.id, session.user.id, text(formData.get("name")));
  if (!result.ok) redirect(`/developers?error=${encodeURIComponent(result.error)}`);
  const jar = await cookies();
  jar.set(API_ISSUED, `${result.id}.${result.key}`, issuedCookie(120, "/developers"));
  refresh();
  redirect("/developers");
}

export async function deleteApiKey(formData: FormData) {
  const session = await proWorkspace();
  const id = optionalId(formData.get("id"));
  if (id) await revokeApiKey(session.workspace.id, id);
  refresh();
  redirect("/developers");
}

export async function mintMcpToken() {
  const session = await proWorkspace();
  if (!session) return;
  const token = `ml_${randomBytes(32).toString("hex")}`;
  const tokenHash = hashToken(token);
  await db
    .insert(mcpTokens)
    .values({
      workspaceId: session.workspace.id,
      userId: session.user.id,
      tokenHash,
    })
    .onConflictDoUpdate({
      target: mcpTokens.workspaceId,
      set: { userId: session.user.id, tokenHash, createdAt: new Date() },
    });
  const jar = await cookies();
  jar.set(MCP_ISSUED, token, issuedCookie(120));
  refresh();
  redirect("/mcp");
}

export async function disconnectGoogleMail() {
  const session = await proWorkspace();
  if (!session) return;
  await book.clearGoogleMail(session.workspace.id);
  refresh();
  redirect("/mail?box=config");
}

export async function saveMailAccount(formData: FormData) {
  const session = await proWorkspace();
  if (!session) return;
  const port = Number.parseInt(text(formData.get("port")), 10);
  const result = await book.saveMailHost(session.workspace.id, {
    host: text(formData.get("host")),
    port,
    username: text(formData.get("username")),
    password: String(formData.get("password") ?? ""),
    fromAddress: text(formData.get("fromAddress")),
  });
  upgradeIfRefused(result);
  if (!result.ok) {
    if (result.code && isMailProblem(result.code)) {
      // The provider (a key like "gmail", never the address) lets the page say where its app passwords are.
      const provider = providerForHost(text(formData.get("host")));
      redirect(`/mail?box=config&error=${result.code}${provider ? `&provider=${provider.key}` : ""}`);
    }
    return;
  }
  refresh();
  redirect("/mail");
}

export async function sendMail(formData: FormData) {
  const session = await proWorkspace();
  if (!session) return;
  const result = await book.sendLetter(session.workspace.id, {
    to: text(formData.get("to")),
    subject: text(formData.get("subject")),
    body: text(formData.get("body")),
  });
  upgradeIfRefused(result);
  if (!result.ok) {
    if (result.code === "host") redirect("/mail");
    if (result.code && isMailProblem(result.code)) redirect(`/mail?box=write&error=${result.code}`);
    return;
  }
  refresh();
  redirect("/mail?box=sent");
}

/** A ticked action's fields, or blanks when its box is unticked (the form sends nothing for an
 * unticked box, and a disabled section sends no fields either). */
function ticked(formData: FormData, box: string, value: string) {
  return formData.get(box) === "on" ? text(formData.get(value)) : "";
}

function automationError(code: string | undefined) {
  if (code === "delay" || code === "move" || code === "actions" || code === "invalid") redirect(`/automations?error=${code}`);
  if (code === "full") redirect("/automations?error=hooks");
}

export async function createStageAutomation(formData: FormData) {
  const session = await proWorkspace();
  if (!session) return;
  const result = await book.createStageAutomation(session.workspace.id, {
    name: text(formData.get("name")),
    stageId: text(formData.get("stageId")),
    subject: ticked(formData, "sendLetter", "subject"),
    body: ticked(formData, "sendLetter", "body"),
    delayDays: ticked(formData, "sendLetter", "delayDays"),
    delayHours: ticked(formData, "sendLetter", "delayHours"),
    moveToStageId: ticked(formData, "moveCard", "moveToStageId"),
    moveDelayDays: ticked(formData, "moveCard", "moveDelayDays"),
    moveDelayHours: ticked(formData, "moveCard", "moveDelayHours"),
  });
  upgradeIfRefused(result);
  if (!result.ok) {
    automationError(result.code);
    return;
  }
  refresh();
  redirect("/automations");
}

export async function createWebhookAutomation(formData: FormData) {
  const session = await proWorkspace();
  if (!session) return;
  const result = await book.createWebhookAutomation(session.workspace.id, {
    name: text(formData.get("name")),
    cardStageId: ticked(formData, "addCard", "cardStageId"),
    subject: ticked(formData, "sendLetter", "subject"),
    body: ticked(formData, "sendLetter", "body"),
    delayDays: ticked(formData, "sendLetter", "delayDays"),
    delayHours: ticked(formData, "sendLetter", "delayHours"),
  });
  upgradeIfRefused(result);
  if (!result.ok) {
    automationError(result.code);
    return;
  }
  await issueHookToken(result.data.id, result.data.webhookToken);
  refresh();
  redirect("/automations");
}

export async function rotateWebhookToken(formData: FormData) {
  const session = await proWorkspace();
  if (!session) return;
  const result = await book.rotateWebhookToken(session.workspace.id, text(formData.get("id")));
  upgradeIfRefused(result);
  if (!result.ok) return;
  await issueHookToken(result.data.id, result.data.webhookToken);
  refresh();
  redirect("/automations");
}

export async function deleteAutomation(formData: FormData) {
  const session = await proWorkspace();
  if (!session) return;
  const result = await book.deleteAutomation(session.workspace.id, text(formData.get("id")));
  if (!result.ok) return;
  refresh();
}

export async function renameWorkspace(formData: FormData) {
  const { workspace } = await requireWorkspace();
  const result = await book.renameWorkspace(workspace.id, text(formData.get("name")));
  if (!result.ok) return;
  refresh();
}

/** Starts an embedded Stripe Checkout for Pro and hands its client secret to the popup. The plan only
 * changes when Stripe confirms payment (webhook, or the return to /settings), never here. */
export async function startCheckout(interval: BillingInterval): Promise<{ clientSecret: string } | { error: string }> {
  const { workspace, user } = await requireWorkspace();
  if (!billingConfigured()) return { error: "Billing is not set up on this server yet." };
  if (!isVerified(user)) return { error: "Confirm your email first: use the link we sent, or send a new one from the banner at the top." };
  if (interval !== "month" && interval !== "year") return { error: "Choose monthly or yearly." };
  if (workspace.plan === "pro") return { error: "This book is already on Pro." };
  if (!allow(`checkout:${workspace.id}`, 10, HOUR_MS)) return { error: "Wait a few minutes, then try again." };
  try {
    return { clientSecret: await createCheckout(workspace, user.email, interval) };
  } catch (error) {
    console.error("checkout failed", error instanceof Error ? error.message : "unknown");
    return { error: "Checkout could not start. Try again in a moment." };
  }
}

export async function setPlan(formData: FormData) {
  if (!planSwitchAllowed()) return;
  const { workspace } = await requireWorkspace();
  const plan = text(formData.get("plan"));
  if (plan !== "free" && plan !== "pro") return;
  await db
    .update(workspaces)
    .set({ plan: plan as Plan })
    .where(eq(workspaces.id, workspace.id));
  refresh();
}

export async function holdPlaceholder(formData: FormData) {
  const { workspace } = await requireWorkspace();
  if (workspace.plan !== "pro") return;
  const to = text(formData.get("to"));
  if (to !== "/mail" && to !== "/agents" && !to.startsWith("/mail/")) return;
  redirect(`${to}?notice=held`);
}
