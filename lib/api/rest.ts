// The REST API, version 1: plain HTTP and JSON over the same operations MCP offers, so both behave the
// same way. Every request needs an API key (lib/api/keys.ts) for a book on Pro, and only ever reaches
// that book. Responses are { data } or { data, pagination }; errors are { error: { code, message } }.
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { authenticate } from "@/lib/api/keys";
import { callTool, ToolError } from "@/lib/mcp/handlers";
import { allow } from "@/lib/rate-limit";
import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export const API_BASE = "/api/v1";
const MAX_BODY_BYTES = 100_000;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
export const REQUESTS_PER_MINUTE = 120;
export const MAIL_PER_HOUR = 60;

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Args = Record<string, unknown>;
type Input = { params: Record<string, string>; query: URLSearchParams; body: Args; workspaceId: string; keyId: string };

export type Route = {
  method: Method;
  path: string;
  group: string;
  summary: string;
  /** Query parameters, for the reference page. */
  query?: string;
  /** A sample body, for the reference page. */
  example?: Args;
  status?: 200 | 201;
  list?: boolean;
  writes?: boolean;
  run: (input: Input) => Promise<unknown>;
};

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const tool = (name: string, args: (input: Input) => Args = ({ body, params }) => ({ ...body, ...params })) =>
  async (input: Input) => callTool(input.workspaceId, name, args(input));

/** A write that returns { id }, followed by a read of the whole record. */
const thenGet = (write: string, read: string, args?: (input: Input) => Args) => async (input: Input) => {
  const created = (await tool(write, args)(input)) as { id?: unknown };
  if (typeof created?.id !== "string") return created;
  return callTool(input.workspaceId, read, { id: created.id });
};

function pipelineOf(query: URLSearchParams) {
  const pipeline = query.get("pipeline");
  if (pipeline === null) return undefined;
  if (pipeline !== "sales" && pipeline !== "onboarding") throw new ApiError(400, "invalid_request", "pipeline is sales or onboarding.");
  return pipeline;
}

const MAIL_FILTERS = ["detail", "box", "personId", "address", "subject", "since", "before", "limit", "offset"];

/** Mail query parameters, passed through as given; the mail listing checks them. */
function mailFilters(query: URLSearchParams) {
  return Object.fromEntries(MAIL_FILTERS.flatMap((name) => (query.get(name) ? [[name, query.get(name)]] : [])));
}

export const routes: Route[] = [
  {
    method: "GET",
    path: "/me",
    group: "Account",
    summary: "The book this key opens. Handy for checking a key works.",
    run: async ({ workspaceId, keyId }) => {
      const [workspace] = await db
        .select({ id: workspaces.id, name: workspaces.name, plan: workspaces.plan })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId));
      return { workspace, keyId };
    },
  },
  { method: "GET", path: "/people", group: "People", summary: "Everyone on the book.", query: "limit, offset", list: true, run: tool("list_people", () => ({})) },
  {
    method: "POST",
    path: "/people",
    group: "People",
    summary: "Add a person.",
    example: { name: "Jane Doe", email: "jane@acmebakery.ca" },
    status: 201,
    writes: true,
    run: thenGet("create_person", "get_person"),
  },
  { method: "GET", path: "/people/:id", group: "People", summary: "One person, with their timeline, next actions, and cards.", run: tool("get_person") },
  {
    method: "PATCH",
    path: "/people/:id",
    group: "People",
    summary: "Change a person. Send only the fields to change; null or \"\" clears one.",
    example: { phone: "+1 416 555 0100", title: "Owner", organizationId: "<organization id>" },
    writes: true,
    run: thenGet("update_person", "get_person"),
  },
  {
    method: "GET",
    path: "/organizations",
    group: "Organizations",
    summary: "Every organization on the book.",
    query: "limit, offset",
    list: true,
    run: tool("list_organizations", () => ({})),
  },
  {
    method: "POST",
    path: "/organizations",
    group: "Organizations",
    summary: "Add an organization.",
    example: { name: "Acme Bakery", domain: "acmebakery.ca" },
    status: 201,
    writes: true,
    run: thenGet("create_organization", "get_organization"),
  },
  { method: "GET", path: "/organizations/:id", group: "Organizations", summary: "One organization, with its people and cards.", run: tool("get_organization") },
  {
    method: "PATCH",
    path: "/organizations/:id",
    group: "Organizations",
    summary: "Change an organization. Send only the fields to change.",
    example: { industry: "Food and drink" },
    writes: true,
    run: thenGet("update_organization", "get_organization"),
  },
  {
    method: "GET",
    path: "/pipelines",
    group: "Cards",
    summary: "The two boards, sales and onboarding, with their stages in order. Stage ids are what cards move between.",
    run: async ({ workspaceId }) => {
      const stages = (await callTool(workspaceId, "list_stages", {})) as Record<string, unknown>;
      return [
        { kind: "sales", stages: stages.sales },
        { kind: "onboarding", stages: stages.onboarding },
      ];
    },
  },
  {
    method: "GET",
    path: "/cards",
    group: "Cards",
    summary: "Cards on both boards, or one.",
    query: "pipeline (sales | onboarding), limit, offset",
    list: true,
    run: async ({ workspaceId, query }) => {
      const pipeline = pipelineOf(query);
      const boards = (await callTool(workspaceId, "list_cards", pipeline ? { kind: pipeline } : {})) as Record<string, unknown[]>;
      return Object.entries(boards).flatMap(([kind, cards]) => cards.map((card) => ({ ...(card as Args), pipeline: kind })));
    },
  },
  {
    method: "POST",
    path: "/cards",
    group: "Cards",
    summary: "Add a card to a stage. The organization and person are found by name, or added.",
    example: { stageId: "<stage id>", title: "Spring catering order", organization: "Acme Bakery", person: "Jane Doe", value: 1200 },
    status: 201,
    writes: true,
    run: thenGet("create_card", "get_card"),
  },
  { method: "GET", path: "/cards/:id", group: "Cards", summary: "One card, with its checklist, timeline, and next actions.", run: tool("get_card") },
  {
    method: "PATCH",
    path: "/cards/:id",
    group: "Cards",
    summary: "Change a card's title, value (dollars), or person.",
    example: { title: "Spring catering order (40 people)", value: 1800 },
    writes: true,
    run: thenGet("update_card", "get_card"),
  },
  {
    method: "POST",
    path: "/cards/:id/move",
    group: "Cards",
    summary: "Move a card to another stage. Stage automations run as they do on the board.",
    example: { stageId: "<stage id>" },
    writes: true,
    run: async (input) => {
      await callTool(input.workspaceId, "move_card", { cardId: input.params.id, stageId: input.body.stageId });
      return callTool(input.workspaceId, "get_card", { id: input.params.id });
    },
  },
  { method: "DELETE", path: "/cards/:id", group: "Cards", summary: "Delete a card.", writes: true, run: tool("delete_card") },
  {
    method: "POST",
    path: "/notes",
    group: "Notes",
    summary: "Add a note to a card, a person, or an organization (give one id).",
    example: { personId: "<person id>", body: "Called about the spring order." },
    status: 201,
    writes: true,
    run: tool("add_note", ({ body }) => body),
  },
  {
    method: "GET",
    path: "/mail",
    group: "Mail",
    summary: "Mail, newest first, filtered and paged. detail picks how much of each letter: subjects, snippet, readable (default, quoted history stripped), or full.",
    query: "detail, box (in | out | all), personId, address, subject, since, before (dates), limit, offset",
    run: ({ workspaceId, query }) => callTool(workspaceId, "list_mail", mailFilters(query)),
  },
  {
    method: "GET",
    path: "/mail/subjects",
    group: "Mail",
    summary: "A compact index of up to 500 letters per page: one line each with id, time, direction, address and subject, no bodies.",
    query: "box, personId, address, subject, since, before, limit (default 100, up to 500), offset",
    run: ({ workspaceId, query }) => callTool(workspaceId, "list_mail_subjects", mailFilters(query)),
  },
  {
    method: "GET",
    path: "/mail/context",
    group: "Mail",
    summary:
      "Everything to know before writing to someone: person and organization, open cards, the recent conversation with quotes stripped, letters already scheduled to them, whether they are waiting on a reply, cautions, and a ready reply.",
    query: "personId, email, or messageId; limit (letters, up to 30)",
    run: ({ workspaceId, query }) =>
      callTool(workspaceId, "get_email_context", {
        ...(query.get("personId") ? { personId: query.get("personId") } : {}),
        ...(query.get("email") ? { email: query.get("email") } : {}),
        ...(query.get("messageId") ? { messageId: query.get("messageId") } : {}),
        ...(query.get("limit") ? { limit: Number(query.get("limit")) } : {}),
      }),
  },
  {
    method: "GET",
    path: "/mail/needs-reply",
    group: "Mail",
    summary: "The latest unanswered letter from each sender, longest wait first. No-reply senders are left out unless includeAutomated=true.",
    query: "limit (up to 50), minHours, includeAutomated",
    run: ({ workspaceId, query }) =>
      callTool(workspaceId, "list_letters_needing_reply", {
        ...(query.get("limit") ? { limit: Number(query.get("limit")) } : {}),
        ...(query.get("minHours") ? { minHours: Number(query.get("minHours")) } : {}),
        includeAutomated: query.get("includeAutomated") === "true",
      }),
  },
  {
    method: "GET",
    path: "/mail/search",
    group: "Mail",
    summary: "Letters matching words in the subject, text, or addresses, with an excerpt around each match.",
    query: "q (required), box, personId, limit (up to 50)",
    run: ({ workspaceId, query }) =>
      callTool(workspaceId, "search_mail", {
        query: query.get("q") ?? "",
        ...(query.get("box") ? { box: query.get("box") } : {}),
        ...(query.get("personId") ? { personId: query.get("personId") } : {}),
        ...(query.get("limit") ? { limit: Number(query.get("limit")) } : {}),
      }),
  },
  { method: "GET", path: "/mail/:id", group: "Mail", summary: "One letter in full, with the newly written part separated from the quoted history.", run: ({ workspaceId, params }) => callTool(workspaceId, "get_mail", { id: params.id }) },
  {
    method: "POST",
    path: "/mail",
    group: "Mail",
    summary:
      "Send a letter from the book's mailbox, right away. Needs a mailbox set up on the Mail page. To answer a letter, send replyToId (to and subject then default to a threaded reply).",
    example: { replyToId: "<letter id>", body: "Hi Jane, thanks for the order. ..." },
    status: 201,
    writes: true,
    run: async (input) => {
      if (!allow(`api-mail:${input.workspaceId}`, MAIL_PER_HOUR, 60 * 60 * 1000)) {
        throw new ApiError(429, "rate_limited", `The API sends at most ${MAIL_PER_HOUR} letters an hour per book.`);
      }
      return callTool(input.workspaceId, "send_mail", input.body);
    },
  },
];

/** The route for a method and path, with path parameters; or which methods the path does allow. */
export function matchRoute(method: string, path: string) {
  const parts = path.split("/").filter(Boolean);
  const allowed: Method[] = [];
  for (const route of routes) {
    const pattern = route.path.split("/").filter(Boolean);
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const fits = pattern.every((segment, index) => {
      if (segment.startsWith(":")) {
        params[segment.slice(1)] = decodeURIComponent(parts[index]);
        return true;
      }
      return segment === parts[index];
    });
    if (!fits) continue;
    if (route.method === method) return { route, params, allowed };
    allowed.push(route.method);
  }
  return { route: null, params: {}, allowed };
}

function whole(value: string | null, fallback: number, max: number) {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new ApiError(400, "invalid_request", "limit and offset are whole numbers.");
  return Math.min(Number(value), max);
}

export function paginate(items: unknown[], query: URLSearchParams) {
  const limit = Math.max(1, whole(query.get("limit"), DEFAULT_LIMIT, MAX_LIMIT));
  const offset = whole(query.get("offset"), 0, Number.MAX_SAFE_INTEGER);
  const page = items.slice(offset, offset + limit);
  return {
    data: page,
    pagination: { total: items.length, limit, offset, nextOffset: offset + limit < items.length ? offset + limit : null },
  };
}

async function readBody(request: Request): Promise<Args> {
  if (request.method === "GET" || request.method === "DELETE") return {};
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) throw new ApiError(413, "body_too_large", "Bodies are limited to 100 KB.");
  const text = await request.text();
  if (!text.trim()) return {};
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new ApiError(413, "body_too_large", "Bodies are limited to 100 KB.");
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new ApiError(415, "unsupported_media_type", "Send JSON with Content-Type: application/json.");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "The body is not valid JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ApiError(400, "invalid_request", "The body must be a JSON object.");
  }
  return body as Args;
}

/** Pages show the change on their next load. Outside a Next request (the tests) there is nothing to refresh. */
function refreshPages() {
  try {
    revalidatePath("/", "layout");
  } catch {
    // no Next request context
  }
}

const TOOL_STATUS = { missing: [404, "not_found"], pro: [403, "plan_required"], invalid: [400, "invalid_request"] } as const;

function respond(status: number, payload: unknown, requestId: string, headers: Record<string, string> = {}) {
  return Response.json(payload, {
    status,
    headers: { "cache-control": "no-store", "x-request-id": requestId, ...headers },
  });
}

function failure(status: number, code: string, message: string, requestId: string, headers?: Record<string, string>) {
  return respond(status, { error: { code, message, requestId } }, requestId, headers);
}

export async function handleApi(request: Request, segments: string[]) {
  const requestId = randomBytes(8).toString("hex");
  const path = `/${segments.join("/")}`;
  const { route, params, allowed } = matchRoute(request.method, path);
  if (!route) {
    if (allowed.length) {
      return failure(405, "method_not_allowed", `${request.method} is not allowed here.`, requestId, { allow: allowed.join(", ") });
    }
    return failure(404, "not_found", `No route ${request.method} ${API_BASE}${path}.`, requestId);
  }

  const auth = await authenticate(request.headers.get("authorization"));
  if (!auth.ok) {
    return failure(auth.status, auth.code, auth.message, requestId, auth.status === 401 ? { "www-authenticate": "Bearer" } : {});
  }
  if (!allow(`api:${auth.keyId}`, REQUESTS_PER_MINUTE, 60 * 1000)) {
    return failure(429, "rate_limited", `Up to ${REQUESTS_PER_MINUTE} requests a minute per key.`, requestId, { "retry-after": "60" });
  }

  try {
    const body = await readBody(request);
    const query = new URL(request.url).searchParams;
    const result = await route.run({ params, query, body, workspaceId: auth.workspaceId, keyId: auth.keyId });
    if (route.writes) refreshPages();
    if (route.list && Array.isArray(result)) return respond(200, paginate(result, query), requestId);
    return respond(route.status ?? 200, { data: result }, requestId);
  } catch (error) {
    if (error instanceof ApiError) return failure(error.status, error.code, error.message, requestId);
    if (error instanceof ToolError) {
      const [status, code] = TOOL_STATUS[error.code];
      return failure(status, code, error.message, requestId);
    }
    console.error("api request failed", requestId, error instanceof Error ? error.message : "unknown");
    return failure(500, "internal_error", "Something went wrong on our side. Try again; quote the requestId if it keeps happening.", requestId);
  }
}
