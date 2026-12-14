import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readBooking } from "@/lib/booking";
import { buildCalendar, foldLine, icsText } from "@/lib/calendar-feed";
import { HEADERS, hubspotRows, pipedriveRows } from "@/lib/crm-import";
import { checkTarget, emailText, isDue, localParts, slackPayload, teamsPayload, webhookPayload, weekdaysLabel, type QuietDeal } from "@/lib/notify";
import { httpsUrl, isPrivateAddress } from "@/lib/outbound";
import { open } from "@/lib/secret-box";

describe("outbound addresses", () => {
  test("private, loopback, link-local, and mapped addresses are refused", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateAddress(address), true, address);
    }
    for (const address of ["8.8.8.8", "155.138.130.117", "2606:4700:4700::1111"]) {
      assert.equal(isPrivateAddress(address), false, address);
    }
  });

  test("only plain https on the default port to a public name", () => {
    assert.ok(httpsUrl("https://hooks.slack.com/services/T/B/x"));
    for (const raw of ["http://example.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://user:pw@example.com/", "https://example.com:8443/", "https://db.internal/", "nonsense"]) {
      assert.equal(httpsUrl(raw), null, raw);
    }
  });

  test("Slack digests need a Slack address, and the address is stored sealed", () => {
    assert.equal(checkTarget("slack", "https://example.com/hook").ok, false);
    const saved = checkTarget("slack", "https://hooks.slack.com/services/T0/B0/secretpart");
    assert.ok(saved.ok);
    assert.notEqual(saved.target, "https://hooks.slack.com/services/T0/B0/secretpart");
    assert.equal(open(saved.target), "https://hooks.slack.com/services/T0/B0/secretpart");
    assert.equal(saved.hint.includes("secretpart"), false);
  });
});

describe("digest timing", () => {
  const sub = { hour: 8, timeZone: "America/Toronto", weekdays: 62, lastSentOn: null as string | null };

  test("local parts follow the time zone", () => {
    const parts = localParts(new Date("2026-12-14T13:30:00Z"), "America/Toronto");
    assert.deepEqual(parts, { date: "2026-12-14", hour: 8, weekday: 1 });
    assert.equal(localParts(new Date("2026-12-14T13:30:00Z"), "Asia/Tokyo").date, "2026-12-14");
  });

  test("due from the chosen hour on a chosen day, once per local date", () => {
    assert.equal(isDue(sub, new Date("2026-12-14T12:59:00Z")), false, "7:59 in Toronto");
    assert.equal(isDue(sub, new Date("2026-12-14T13:00:00Z")), true, "8:00 Monday");
    assert.equal(isDue(sub, new Date("2026-12-15T03:00:00Z")), true, "catches up at 10 pm the same day");
    assert.equal(isDue({ ...sub, lastSentOn: "2026-12-14" }, new Date("2026-12-14T20:00:00Z")), false, "already sent today");
    assert.equal(isDue(sub, new Date("2026-12-13T15:00:00Z")), false, "Sunday is not a weekday");
    assert.equal(isDue({ ...sub, weekdays: 127 }, new Date("2026-12-13T15:00:00Z")), true, "every day includes Sunday");
  });

  test("weekday labels", () => {
    assert.equal(weekdaysLabel(127), "every day");
    assert.equal(weekdaysLabel(62), "weekdays");
    assert.equal(weekdaysLabel(1 | 8), "Sun, Wed");
  });
});

describe("digest messages", () => {
  const deals: QuietDeal[] = [
    { id: "11111111-1111-4111-8111-111111111111", title: "Rebrand <& launch>", organization: "Harbour Bakery", stage: "Proposal", board: "sales", valueCents: 480000, quietDays: 9 },
  ];
  const digest = { workspaceName: "Studio", quietDays: 7, deals };

  test("email lists each deal with a link and says how to turn it off", () => {
    const text = emailText(digest);
    assert.match(text, /1 quiet deal in Studio/);
    assert.match(text, /Harbour Bakery · Proposal · 9 days quiet · \$4,800/);
    assert.match(text, /\/cards\/11111111-1111-4111-8111-111111111111/);
    assert.match(text, /\/integrations/);
  });

  test("Slack text escapes its control characters; Teams gets an Adaptive Card; webhooks get data", () => {
    assert.match(slackPayload(digest).text, /Rebrand &lt;&amp; launch&gt;/);
    const teams = teamsPayload(digest) as { type: string; attachments: { contentType: string; content: { type: string } }[] };
    assert.equal(teams.type, "message");
    assert.equal(teams.attachments[0].contentType, "application/vnd.microsoft.card.adaptive");
    assert.equal(teams.attachments[0].content.type, "AdaptiveCard");
    const hook = webhookPayload(digest, new Date("2026-12-14T13:00:00Z"));
    assert.equal(hook.event, "quiet_deals.digest");
    assert.equal(hook.count, 1);
    assert.match(hook.deals[0].url, /\/cards\//);
    assert.ok(hook.content.length <= 1900);
  });
});

describe("calendar feed", () => {
  test("text is escaped and long lines are folded at 75 octets", () => {
    assert.equal(icsText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
    const folded = foldLine(`SUMMARY:${"é".repeat(60)}`);
    for (const line of folded.split("\r\n")) assert.ok(Buffer.byteLength(line, "utf8") <= 75);
    assert.equal(folded.replace(/\r\n /g, ""), `SUMMARY:${"é".repeat(60)}`);
  });

  test("each next step is an all-day event on its due date", () => {
    const ics = buildCalendar(
      "MusterLog next steps",
      [{ id: "a1", text: "Send the quote", dueOn: "2026-12-31", about: "Harbour Bakery, rebrand", href: "https://crm.example/cards/1" }],
      new Date("2026-12-14T00:00:00Z"),
    );
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /DTSTART;VALUE=DATE:20261231\r\n/);
    assert.match(ics, /DTEND;VALUE=DATE:20270101\r\n/);
    assert.match(ics, /SUMMARY:Send the quote \(Harbour Bakery\\, rebrand\)/);
    assert.match(ics, /END:VCALENDAR\r\n$/);
  });
});

describe("booking webhooks", () => {
  test("Calendly invitee.created becomes a contact with what they booked", () => {
    const read = readBooking({
      event: "invitee.created",
      payload: {
        email: "jordan@example.com",
        name: "Jordan Rivera",
        timezone: "America/Vancouver",
        scheduled_event: { name: "Intro call", start_time: "2026-12-20T18:00:00.000000Z" },
        questions_and_answers: [{ question: "Company", answer: "Peak Roofing" }],
      },
    });
    assert.equal(read.kind, "contact");
    assert.ok(read.kind === "contact");
    assert.equal(read.source, "calendly");
    assert.equal(read.contact.email, "jordan@example.com");
    assert.match(String(read.contact.note), /Booked through Calendly: Intro call, Dec 20, 2026, 10:00 AM PST/);
    assert.match(String(read.contact.note), /Company: Peak Roofing/);
  });

  test("Cal.com BOOKING_CREATED becomes a contact; pings and cancellations are ignored", () => {
    const read = readBooking({
      triggerEvent: "BOOKING_CREATED",
      payload: { title: "30 min", startTime: "2026-12-20T15:00:00Z", attendees: [{ email: "ava@example.com", name: "Ava", timeZone: "America/Toronto" }], responses: { company: { value: "Brightside" } } },
    });
    assert.ok(read.kind === "contact");
    assert.equal(read.source, "cal.com");
    assert.equal(read.contact.company, "Brightside");
    assert.equal(readBooking({ triggerEvent: "PING" }).kind, "ignore");
    assert.equal(readBooking({ triggerEvent: "BOOKING_CANCELLED", payload: {} }).kind, "ignore");
    assert.equal(readBooking({ event: "invitee.canceled", payload: {} }).kind, "ignore");
  });

  test("anything else is the plain shape", () => {
    const read = readBooking({ email: "a@example.com", name: "A" });
    assert.ok(read.kind === "contact");
    assert.equal(read.source, "plain");
    assert.equal(read.contact.email, "a@example.com");
  });
});

describe("reading another CRM", () => {
  const column = (row: string[], name: (typeof HEADERS)[number]) => row[HEADERS.indexOf(name)];

  test("Pipedrive: one row per deal with its person and organization, then the rest", () => {
    const rows = pipedriveRows({
      persons: [
        { id: 1, name: "Maya Thompson", emails: [{ value: "maya@harbour.example", primary: true }], phones: [{ value: "416 555 0101", primary: true }], org_id: 10 },
        { id: 2, name: "Solo Person", emails: [] },
      ],
      organizations: [
        { id: 10, name: "Harbour Bakery" },
        { id: 11, name: "Empty Org" },
      ],
      deals: [
        { id: 100, title: "Rebrand", value: 4800, currency: "CAD", status: "won", stage_id: 5, pipeline_id: 1, person_id: 1, org_id: 10, add_time: "2026-10-01T00:00:00Z", update_time: "2026-11-01T00:00:00Z" },
        { id: 101, title: "Gone", status: "deleted", stage_id: 5, pipeline_id: 1 },
      ],
      stages: [{ id: 5, name: "Proposal" }],
      pipelines: [{ id: 1, name: "Sales pipeline" }],
    });
    assert.equal(rows.length, 3);
    assert.equal(rows[0]["Deal Title"], "Rebrand");
    assert.equal(rows[0].Email, "maya@harbour.example");
    assert.equal(rows[0].Organization, "Harbour Bakery");
    assert.equal(rows[0].Stage, "Proposal");
    assert.equal(rows[0]["Deal Status"], "won");
    assert.equal(rows[0].Value, "4800 CAD");
    assert.equal(rows[1].Name, "Solo Person");
    assert.equal(rows[2].Organization, "Empty Org");
  });

  test("HubSpot: stages and won or lost come from the pipeline", () => {
    const rows = hubspotRows({
      contacts: [{ id: "c1", properties: { firstname: "Ava", lastname: "Wilson", email: "ava@example.com" }, associations: { companies: { results: [{ id: "co1" }] } } }],
      companies: [{ id: "co1", properties: { name: "Brightside", domain: "brightside.example" } }],
      deals: [{ id: "d1", properties: { dealname: "Retainer", amount: "1200", pipeline: "default", dealstage: "closedlost" }, associations: { contacts: { results: [{ id: "c1" }] } } }],
      pipelines: [{ id: "default", label: "Sales Pipeline", stages: [{ id: "closedlost", label: "Closed lost", metadata: { isClosed: "true", probability: "0.0" } }] }],
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].Name, "Ava Wilson");
    assert.equal(rows[0].Organization, "Brightside");
    assert.equal(rows[0].Website, "brightside.example");
    assert.equal(rows[0].Stage, "Closed lost");
    assert.equal(rows[0]["Deal Status"], "lost");
    assert.ok(column(HEADERS.map(() => ""), "Name") === "");
  });
});
