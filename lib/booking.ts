import { isStaging } from "@/lib/runtime";

// Booked meetings from Calendly and Cal.com, turned into the plain contact a webhook rule takes
// ({ email, name, note }). Both services post their own JSON shape to a webhook rule's link
// (/api/hooks/<token>), which neither can send an Authorization header to. Anything else posted
// there is read as the plain shape, so Zapier, Make, or a form can use the same link.

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export type BookingRead =
  | { kind: "contact"; source: "calendly" | "cal.com" | "plain"; contact: Json }
  | { kind: "ignore"; reason: string };

function when(iso: string, timeZone: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleString("en-US", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return date.toISOString();
  }
}

function noteFor(source: string, eventName: string, start: string, timeZone: string, extra: string[]) {
  const at = start ? when(start, timeZone) : "";
  const head = `Booked through ${source}${eventName ? `: ${eventName}` : ""}${at ? `, ${at}` : ""}.`;
  return [head, ...extra.filter(Boolean)].join("\n\n");
}

/** Calendly invitee.created: { event, payload: { email, name, timezone, scheduled_event: { name, start_time }, questions_and_answers } } */
function calendly(body: Json): BookingRead | null {
  const event = str(body.event);
  if (!event.startsWith("invitee.")) return null;
  if (event !== "invitee.created") return { kind: "ignore", reason: `Calendly ${event} is not used.` };
  const invitee = isRecord(body.payload) ? body.payload : {};
  const scheduled = isRecord(invitee.scheduled_event) ? invitee.scheduled_event : {};
  const answers = Array.isArray(invitee.questions_and_answers)
    ? invitee.questions_and_answers
        .filter(isRecord)
        .map((item) => `${str(item.question)}: ${str(item.answer)}`)
        .filter((line) => line.length > 2)
    : [];
  return {
    kind: "contact",
    source: "calendly",
    contact: {
      email: str(invitee.email),
      name: str(invitee.name) || [str(invitee.first_name), str(invitee.last_name)].filter(Boolean).join(" "),
      note: noteFor("Calendly", str(scheduled.name), str(scheduled.start_time), str(invitee.timezone), [answers.join("\n")]),
    },
  };
}

/** Cal.com BOOKING_CREATED: { triggerEvent, payload: { title, startTime, attendees: [{ email, name, timeZone }], responses, additionalNotes } } */
function calCom(body: Json): BookingRead | null {
  const trigger = str(body.triggerEvent);
  if (!trigger) return null;
  if (trigger === "PING") return { kind: "ignore", reason: "Cal.com test ping received." };
  if (trigger !== "BOOKING_CREATED") return { kind: "ignore", reason: `Cal.com ${trigger} is not used.` };
  const booking = isRecord(body.payload) ? body.payload : {};
  const attendee = Array.isArray(booking.attendees) ? booking.attendees.find(isRecord) : undefined;
  const responses = isRecord(booking.responses) ? booking.responses : {};
  const company = isRecord(responses.company) ? str(responses.company.value) : str(responses.company);
  return {
    kind: "contact",
    source: "cal.com",
    contact: {
      email: str(attendee?.email),
      name: str(attendee?.name),
      company,
      note: noteFor("Cal.com", str(booking.title) || str(booking.type), str(booking.startTime), str(attendee?.timeZone), [str(booking.additionalNotes) && `Notes: ${str(booking.additionalNotes)}`]),
    },
  };
}

export function readBooking(body: unknown): BookingRead {
  if (!isRecord(body)) return { kind: "contact", source: "plain", contact: {} };
  return calendly(body) ?? calCom(body) ?? { kind: "contact", source: "plain", contact: body };
}

const CALENDLY_API = "https://api.calendly.com";

/** Subscribes a Calendly user's new bookings to `url`, using a personal access token that is not kept. */
export async function subscribeCalendly(accessToken: string, url: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isStaging()) return { ok: false, error: "Calendly is not connected from staging. Use the live site." };
  const headers = { authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
  const signal = () => AbortSignal.timeout(10_000);
  try {
    const me = await fetch(`${CALENDLY_API}/users/me`, { headers, signal: signal() });
    if (me.status === 401) return { ok: false, error: "Calendly did not accept that token. Make a new personal access token and paste it again." };
    if (!me.ok) return { ok: false, error: `Calendly answered ${me.status}.` };
    const resource = ((await me.json()) as { resource?: { uri?: string; current_organization?: string } }).resource;
    if (!resource?.uri || !resource.current_organization) return { ok: false, error: "Calendly did not say which account the token belongs to." };
    const created = await fetch(`${CALENDLY_API}/webhook_subscriptions`, {
      method: "POST",
      headers,
      signal: signal(),
      body: JSON.stringify({ url, events: ["invitee.created"], organization: resource.current_organization, user: resource.uri, scope: "user" }),
    });
    if (created.status === 403) return { ok: false, error: "Calendly webhooks need a paid Calendly plan (Standard or above)." };
    if (created.status === 409) return { ok: false, error: "Calendly already sends to this link." };
    if (!created.ok) return { ok: false, error: `Calendly refused the webhook (${created.status}).` };
    return { ok: true };
  } catch {
    return { ok: false, error: "Calendly could not be reached. Try again in a minute." };
  }
}
