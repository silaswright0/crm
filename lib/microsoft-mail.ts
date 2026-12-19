import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isEmail } from "@/lib/format";

export const MICROSOFT_STATE_COOKIE = "ml_microsoft_mail";

/** Stored on a book that has only an Outlook sign-in, so the mail row has a host. Not used as an
 * SMTP server: Outlook mail goes through Microsoft Graph. */
export const OUTLOOK_HOST = "outlook.office365.com";

// Delegated, this mailbox only. Mail.ReadWrite is not requested: reading and sending do not need it.
const MAIL_SCOPES = [
  "offline_access",
  "openid",
  "email",
  "https://graph.microsoft.com/User.Read",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Mail.Send",
];

export function microsoftMailConfigured() {
  return Boolean(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET && process.env.AUTH_SECRET);
}

export function microsoftRedirectUri() {
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return `${base}/api/microsoft/mail/callback`;
}

/** common covers work accounts and personal Outlook.com. A tenant id locks the button to one company. */
function tenant() {
  const value = (process.env.MICROSOFT_TENANT || "common").trim();
  if (/^(common|organizations|consumers)$/i.test(value)) return value.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value;
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) return value;
  return "common";
}

function authority(kind: "authorize" | "token" | "admin") {
  // Admin consent has no meaning for a personal Microsoft account, so consumers uses organizations.
  const name = kind === "admin" && (tenant() === "common" || tenant() === "consumers") ? "organizations" : tenant();
  const path = kind === "admin" ? "adminconsent" : kind;
  return `https://login.microsoftonline.com/${name}/oauth2/v2.0/${path}`;
}

export function hasMailScopes(scope: string | null | undefined) {
  const parts = (scope ?? "").split(/\s+/).filter(Boolean);
  const has = (name: string) => parts.some((part) => part === name || part.endsWith(`/${name}`));
  return has("Mail.Read") && has("Mail.Send");
}

export function signMicrosoftState(workspaceId: string) {
  const payload = Buffer.from(
    JSON.stringify({ workspaceId, exp: Date.now() + 10 * 60 * 1000, nonce: randomBytes(16).toString("hex") }),
  ).toString("base64url");
  const secret = process.env.AUTH_SECRET ?? "";
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function readMicrosoftState(state: string) {
  const secret = process.env.AUTH_SECRET;
  const dot = state.lastIndexOf(".");
  if (!secret || dot < 1) return null;
  const payload = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { workspaceId?: unknown; exp?: unknown };
    if (typeof data.workspaceId !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { workspaceId: data.workspaceId };
  } catch {
    return null;
  }
}

export function microsoftAuthorizeUrl(state: string) {
  const url = new URL(authority("authorize"));
  url.searchParams.set("client_id", process.env.MICROSOFT_CLIENT_ID ?? "");
  url.searchParams.set("redirect_uri", microsoftRedirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", MAIL_SCOPES.join(" "));
  url.searchParams.set("prompt", "select_account");
  url.searchParams.set("state", state);
  return url;
}

export function microsoftAdminUrl(state: string) {
  const url = new URL(authority("admin"));
  url.searchParams.set("client_id", process.env.MICROSOFT_CLIENT_ID ?? "");
  url.searchParams.set("redirect_uri", microsoftRedirectUri());
  url.searchParams.set("scope", MAIL_SCOPES.join(" "));
  url.searchParams.set("state", state);
  return url;
}

export function outlookNotice(code: string | null | undefined): { key: string; tone: "todo" | "muted"; text: string } | null {
  if (code === "admin") {
    return {
      key: "admin",
      tone: "todo",
      text: "Your organization has to approve MusterLog before this mailbox can connect. A Microsoft 365 admin uses Admin approval, signs in, and consents for the organization.",
    };
  }
  if (code === "approved") {
    return { key: "approved", tone: "muted", text: "Approved for the organization. Sign in with Microsoft to connect a mailbox." };
  }
  if (code === "config") return { key: "config", tone: "muted", text: "Outlook sign-in is not set up on this server yet." };
  if (code === "denied") return { key: "denied", tone: "muted", text: "Microsoft sign-in was cancelled." };
  if (code === "state") return { key: "state", tone: "muted", text: "That sign-in expired. Try again." };
  if (code === "scope") return { key: "scope", tone: "muted", text: "Microsoft did not allow mailbox access. Sign in again and accept it." };
  if (code === "token") return { key: "token", tone: "muted", text: "Microsoft did not return a mailbox address." };
  return null;
}

/** The mailbox address from Graph's profile. Personal accounts often leave mail empty. */
export function mailboxFromProfile(profile: { mail?: unknown; userPrincipalName?: unknown; otherMails?: unknown }) {
  const others = Array.isArray(profile.otherMails) ? profile.otherMails : [];
  for (const value of [profile.mail, profile.userPrincipalName, ...others]) {
    if (typeof value !== "string") continue;
    const email = value.trim().toLowerCase();
    if (isEmail(email)) return email;
  }
  return null;
}

export async function exchangeMicrosoftCode(code: string) {
  const token = await microsoftToken({
    code,
    client_id: process.env.MICROSOFT_CLIENT_ID ?? "",
    client_secret: process.env.MICROSOFT_CLIENT_SECRET ?? "",
    redirect_uri: microsoftRedirectUri(),
    grant_type: "authorization_code",
    scope: MAIL_SCOPES.join(" "),
  });
  if (!token?.access_token || !token.refresh_token) return { ok: false as const, reason: token?.reason ?? ("token" as const) };
  if (!hasMailScopes(token.scope)) return { ok: false as const, reason: "scope" as const };
  const email = (await microsoftEmail(token.access_token)) ?? emailFromIdToken(token.id_token);
  if (!email) return { ok: false as const, reason: "token" as const };
  return { ok: true as const, email, refreshToken: token.refresh_token };
}

export async function microsoftMailboxToken(refreshToken: string) {
  const token = await microsoftToken({
    refresh_token: refreshToken,
    client_id: process.env.MICROSOFT_CLIENT_ID ?? "",
    client_secret: process.env.MICROSOFT_CLIENT_SECRET ?? "",
    grant_type: "refresh_token",
    scope: MAIL_SCOPES.join(" "),
  });
  if (!token?.access_token) return { ok: false as const, problem: "microsoft" as const };
  // A refresh that omits scope kept the scopes already granted. A refresh that names scopes must still include mail.
  if (token.scope && !hasMailScopes(token.scope)) return { ok: false as const, problem: "microsoft-scope" as const };
  return { ok: true as const, accessToken: token.access_token, refreshToken: token.refresh_token ?? refreshToken };
}

async function microsoftToken(body: Record<string, string>) {
  const response = await fetch(authority("token"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const json = (await response.json().catch(() => null)) as {
    access_token?: unknown;
    refresh_token?: unknown;
    id_token?: unknown;
    scope?: unknown;
    error?: unknown;
    error_description?: unknown;
  } | null;
  if (!response.ok || !json || typeof json.access_token !== "string") {
    const description = `${json?.error ?? ""} ${json?.error_description ?? ""}`;
    const reason = /AADSTS65001|consent_required|admin consent/i.test(description) ? ("admin" as const) : ("token" as const);
    return { access_token: null, refresh_token: null, id_token: null, scope: "", reason };
  }
  return {
    access_token: json.access_token,
    refresh_token: typeof json.refresh_token === "string" ? json.refresh_token : null,
    id_token: typeof json.id_token === "string" ? json.id_token : null,
    scope: typeof json.scope === "string" ? json.scope : "",
    reason: "token" as const,
  };
}

async function microsoftEmail(accessToken: string) {
  const response = await fetch("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,otherMails", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { mail?: unknown; userPrincipalName?: unknown; otherMails?: unknown };
  return mailboxFromProfile(json);
}

function emailFromIdToken(idToken: string | null) {
  if (!idToken) return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { email?: unknown; preferred_username?: unknown };
    return mailboxFromProfile({ mail: data.email, userPrincipalName: data.preferred_username });
  } catch {
    return null;
  }
}
