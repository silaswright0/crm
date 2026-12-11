import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { guessTargets, rawRows } from "@/lib/import-fields";
import { guessStage, normalizeRow, parseDate, parseMoney, resolveStage, stageKey, type StageOption } from "@/lib/import-deals";
import { parseByName, parseText, toTable } from "@/lib/import-parse";

const NOW = new Date("2026-12-10T12:00:00Z");

function targetsFor(csv: string) {
  const table = toTable(parseText("all", csv));
  return Object.fromEntries(table.headers.map((header, index) => [header, guessTargets("all", table.headers, table.records)[index]]));
}

const STAGES: StageOption[] = [
  { id: "s-new", name: "New", kind: "open", board: "sales", position: 0 },
  { id: "s-talk", name: "Talking", kind: "open", board: "sales", position: 1 },
  { id: "s-prop", name: "Proposal", kind: "open", board: "sales", position: 2 },
  { id: "s-won", name: "Won", kind: "won", board: "sales", position: 3 },
  { id: "s-lost", name: "Lost", kind: "lost", board: "sales", position: 4 },
  { id: "o-welcome", name: "Welcome", kind: "open", board: "onboarding", position: 0 },
  { id: "o-setup", name: "Setup", kind: "open", board: "onboarding", position: 1 },
  { id: "o-steady", name: "Steady", kind: "done", board: "onboarding", position: 3 },
];

describe("reading deal values and dates", () => {
  test("money as other tools write it", () => {
    assert.equal(parseMoney("$1,200.50"), 120050);
    assert.equal(parseMoney("CA$ 1 200"), 120000);
    assert.equal(parseMoney("1.200,50 €"), 120050);
    assert.equal(parseMoney("1200,5"), 120050);
    assert.equal(parseMoney("1,200"), 120000);
    assert.equal(parseMoney(""), null);
    assert.equal(parseMoney("call me"), undefined);
    assert.equal(parseMoney("-50"), undefined);
    assert.equal(parseMoney("99999999999"), undefined);
  });

  test("dates: ISO, month first unless the day says otherwise, dotted day first, Excel numbers, words", () => {
    assert.equal(parseDate("2026-03-14 10:30:00", NOW)?.toISOString(), "2026-03-14T10:30:00.000Z");
    assert.equal(parseDate("3/4/2026", NOW)?.toISOString().slice(0, 10), "2026-03-04");
    assert.equal(parseDate("14/3/2026", NOW)?.toISOString().slice(0, 10), "2026-03-14");
    assert.equal(parseDate("04.03.2026", NOW)?.toISOString().slice(0, 10), "2026-03-04");
    assert.equal(parseDate("46000", NOW)?.toISOString().slice(0, 10), "2025-12-09");
    assert.equal(parseDate("Mar 14, 2026", NOW)?.getFullYear(), 2026);
    assert.equal(parseDate("2026-02-30", NOW), undefined);
    assert.equal(parseDate("soon", NOW), undefined);
    assert.equal(parseDate("", NOW), null);
  });
});

describe("matching deal columns from other CRMs", () => {
  test("Pipedrive deal export", () => {
    const byHeader = targetsFor(
      "Deal - Title,Deal - Value,Deal - Stage,Deal - Status,Deal - Pipeline,Deal - Organization,Deal - Contact person,Person - Email,Deal - Next activity date,Deal - Last activity date,Deal - Deal created\n" +
        "Spring catering,1200,Proposal Made,open,Default pipeline,Acme Bakery,Jane Doe,jane@acme.ca,2026-12-15,2026-11-01,2026-09-01\n",
    );
    assert.deepEqual(byHeader, {
      "Deal - Title": "dealTitle",
      "Deal - Value": "dealValue",
      "Deal - Stage": "stage",
      "Deal - Status": "status",
      "Deal - Pipeline": "board",
      "Deal - Organization": "organization",
      "Deal - Contact person": "name",
      "Person - Email": "email",
      "Deal - Next activity date": "nextStepDue",
      "Deal - Last activity date": "lastActivity",
      "Deal - Deal created": "createdDate",
    });
  });

  test("HubSpot deals and Salesforce opportunities", () => {
    const hubspot = targetsFor("Deal Name,Amount,Deal Stage,Pipeline,Associated Company,Create Date,Last Activity Date\nWebsite,5000,Closed Won,Sales Pipeline,Acme,2026-01-02,2026-02-03\n");
    assert.equal(hubspot["Deal Name"], "dealTitle");
    assert.equal(hubspot.Amount, "dealValue");
    assert.equal(hubspot["Deal Stage"], "stage");
    assert.equal(hubspot.Pipeline, "board");
    assert.equal(hubspot["Associated Company"], "organization");
    assert.equal(hubspot["Create Date"], "createdDate");
    assert.equal(hubspot["Last Activity Date"], "lastActivity");

    const salesforce = targetsFor("Opportunity Name,Account Name,Amount,Stage,Next Step,Close Date,Probability (%)\nRefit,Zed Studio,9000,Negotiation/Review,Call Tom,2027-01-31,60\n");
    assert.equal(salesforce["Opportunity Name"], "dealTitle");
    assert.equal(salesforce["Account Name"], "organization");
    assert.equal(salesforce.Stage, "stage");
    assert.equal(salesforce["Next Step"], "nextStep");
    assert.equal(salesforce["Probability (%)"], "note");
  });

  test("a contacts file stays a contacts file, and a list of companies names organizations", () => {
    const contacts = targetsFor("Name,Email,Status,Lifecycle Stage\nJane,jane@acme.ca,Active,Customer\n");
    assert.equal(contacts.Status, "note");
    assert.equal(contacts["Lifecycle Stage"], "note");
    const companies = targetsFor("Name,Website,Industry\nAcme Bakery,acme.ca,Food\n");
    assert.deepEqual(companies, { Name: "organization", Website: "organizationDomain", Industry: "industry" });
  });
});

describe("one row, three records", () => {
  test("a row with a person, an organization, and a deal", () => {
    const result = normalizeRow(
      { line: 2, name: "Jane Doe", email: "jane@acme.ca", organization: "Acme Bakery", dealTitle: "Spring catering", dealValue: "$1,200", stage: "Proposal", nextStep: "Send quote", lastActivity: "2027-06-01", note: "City: Toronto" },
      true,
      NOW,
    );
    assert.ok(result.ok);
    assert.equal(result.row.person?.email, "jane@acme.ca");
    assert.equal(result.row.organization?.name, "Acme Bakery");
    assert.equal(result.row.deal?.valueCents, 120000);
    assert.equal(result.row.deal?.nextStepDue, "2026-12-10");
    assert.equal(result.row.deal?.lastActivity?.getTime(), NOW.getTime(), "a last activity in the future counts as now");
    assert.equal(result.row.note, "City: Toronto");
  });

  test("with deals off, or no deal columns, the deal values are kept in the note", () => {
    const result = normalizeRow({ line: 3, name: "Jane", dealTitle: "Spring catering", stage: "Proposal" }, false, NOW);
    assert.ok(result.ok);
    assert.equal(result.row.deal, null);
    assert.equal(result.row.note, "Deal: Spring catering\nStage: Proposal");
  });

  test("values and dates that cannot be read are noted, not lost", () => {
    const result = normalizeRow({ line: 4, organization: "Acme", dealValue: "lots", createdDate: "someday" }, true, NOW);
    assert.ok(result.ok);
    assert.equal(result.row.deal?.valueCents, null);
    assert.match(result.row.note ?? "", /Value \(not read\): lots/);
    assert.match(result.row.note ?? "", /Created \(not read\): someday/);
  });

  test("a deal with nothing to link it to is left out with a reason", () => {
    assert.deepEqual(normalizeRow({ line: 5, dealTitle: "Mystery" }, true, NOW), { ok: false, line: 5, reason: "A deal needs an organization or a person" });
    assert.deepEqual(normalizeRow({ line: 6, phone: "555" }, true, NOW), { ok: false, line: 6, reason: "No name, email, or organization" });
  });
});

describe("matching stages", () => {
  test("names, closed words, and the usual CRM stages find a stage", () => {
    assert.equal(guessStage("proposal", "sales", STAGES), "s-prop");
    assert.equal(guessStage("Closed Won", "sales", STAGES), "s-won");
    assert.equal(guessStage("closedlost", "sales", STAGES), "s-lost");
    assert.equal(guessStage("Qualified", "sales", STAGES), "s-talk");
    assert.equal(guessStage("Negotiation/Review", "sales", STAGES), "s-prop");
    assert.equal(guessStage("Lead In", "sales", STAGES), "s-new");
    assert.equal(guessStage("", "sales", STAGES), "s-new");
    assert.equal(guessStage("Something else", "onboarding", STAGES), "o-welcome");
    assert.equal(guessStage("Won", "onboarding", STAGES), "o-steady");
  });

  test("won and lost status win; a stage from the other board is not used", () => {
    const deal = { title: null, valueCents: null, board: null, stage: "Talking", status: null, nextStep: null, nextStepDue: null, createdAt: null, lastActivity: null };
    assert.equal(resolveStage(deal, "sales", { [stageKey("sales", "Talking")]: "s-talk" }, STAGES)?.id, "s-talk");
    assert.equal(resolveStage({ ...deal, status: "won" }, "sales", {}, STAGES)?.id, "s-won");
    assert.equal(resolveStage({ ...deal, stage: "Mystery" }, "sales", { [stageKey("sales", "Mystery")]: "o-setup" }, STAGES)?.id, "s-new");
    assert.equal(resolveStage(deal, "sales", {}, STAGES)?.id, "s-talk", "unmatched stages are guessed from their name");
    assert.equal(resolveStage({ ...deal, board: "onboarding", stage: "" }, "sales", {}, STAGES)?.id, "o-welcome");
  });
});

test("a whole MusterLog download becomes rows: a card per row, then people and organizations on their own", () => {
  const book = JSON.stringify({
    format: "musterlog-export-1",
    pipelines: [{ id: "p1", kind: "sales" }],
    stages: [{ id: "st1", pipelineId: "p1", name: "Proposal" }],
    organizations: [{ id: "o1", name: "Acme", domain: "acme.ca" }, { id: "o2", name: "Lonely Co" }],
    people: [{ id: "u1", name: "Jane", email: "jane@acme.ca", organizationId: "o1" }, { id: "u2", name: "Sam", email: "sam@x.ca" }],
    cards: [{ id: "c1", title: "Spring catering", valueCents: 120000, stageId: "st1", organizationId: "o1", personId: "u1", createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" }],
  });
  const table = toTable(parseByName("all", "musterlog.json", book));
  const targets = guessTargets("all", table.headers, table.records);
  const rows = rawRows(table.headers, table.records, targets, table.rowNumbers).map((row) => normalizeRow(row, true, NOW));
  assert.equal(rows.length, 3);
  const [card, sam, lonely] = rows.map((row) => (row.ok ? row.row : null));
  assert.equal(card?.deal?.title, "Spring catering");
  assert.equal(card?.deal?.valueCents, 120000);
  assert.equal(card?.deal?.board, "sales");
  assert.equal(card?.deal?.stage, "Proposal");
  assert.equal(card?.organization?.domain, "acme.ca");
  assert.equal(sam?.person?.name, "Sam");
  assert.equal(sam?.deal, null);
  assert.equal(lonely?.organization?.name, "Lonely Co");
});
