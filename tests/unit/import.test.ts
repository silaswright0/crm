import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { companyDomain, guessTargets, nameFromEmail, normalizeOrganization, normalizePerson, rawRows, retarget } from "@/lib/import-fields";
import { decodeText, detectDelimiter, parseByName, parseDelimited, parseJson, parseText, parseVcards, toTable } from "@/lib/import-parse";
import { parseXlsx, sheetRows } from "@/lib/import-xlsx";

function guessFor(kind: "people" | "organizations", text: string) {
  const table = toTable(parseText(kind, text));
  return Object.fromEntries(table.headers.map((header, index) => [header, guessTargets(kind, table.headers, table.records)[index]]));
}

describe("reading delimited text", () => {
  test("quotes, escaped quotes, line breaks inside quotes, and CRLF", () => {
    const rows = parseDelimited('Name,Notes\r\n"Doe, Jane","Said ""hi""\nthen left"\r\nBob,\r\n', ",");
    assert.deepEqual(rows, [["Name", "Notes"], ["Doe, Jane", 'Said "hi"\nthen left'], ["Bob", ""]]);
  });

  test("finds the delimiter: semicolons (European Excel), tabs (pasted), pipes", () => {
    assert.equal(detectDelimiter("Name;Email;City\nJane;j@a.ca;Toronto, ON\n"), ";");
    assert.equal(detectDelimiter("Name\tEmail\nJane\tj@a.ca\n"), "\t");
    assert.equal(detectDelimiter("Name|Email\nJane|j@a.ca\n"), "|");
    assert.equal(detectDelimiter("Name,Email\nJane,j@a.ca\n"), ",");
  });

  test("Windows-1252 text from Excel is not garbled, and a UTF-8 byte order mark is dropped", () => {
    assert.equal(decodeText(new Uint8Array([0x4a, 0x6f, 0xe9])), "Joé".normalize());
    assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), "A");
  });

  test("a header row is recognized, and a file of bare data is not mistaken for one", () => {
    assert.equal(parseText("people", "Name,Email\nJane,jane@acme.ca").firstRowIsHeader, true);
    assert.equal(parseText("people", "Jane Doe,jane@acme.ca\nBob,bob@acme.ca").firstRowIsHeader, false);
  });

  test("row numbers point at the file's rows, skipping blank lines", () => {
    const table = toTable(parseText("people", "Name\nJane\n\nBob\n"));
    assert.deepEqual(table.rowNumbers, [2, 4]);
  });
});

describe("matching columns from other tools", () => {
  test("Google Contacts export", () => {
    const guess = guessFor(
      "people",
      "First Name,Middle Name,Last Name,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Value,Organization Name,Organization Title\nJane,Q,Doe,jane@acme.ca,j@home.ca,416 555 0100,Acme,Owner",
    );
    assert.equal(guess["First Name"], "firstName");
    assert.equal(guess["Last Name"], "lastName");
    assert.equal(guess["E-mail 1 - Value"], "email");
    assert.equal(guess["E-mail 2 - Value"], "note");
    assert.equal(guess["Phone 1 - Value"], "phone");
    assert.equal(guess["Organization Name"], "organization");
    assert.equal(guess["Organization Title"], "title");
    assert.equal(guess["Middle Name"], "note");
  });

  test("Outlook, HubSpot, and Pipedrive style headers", () => {
    const outlook = guessFor("people", "First Name,Last Name,E-mail Address,Mobile Phone,Company,Job Title,Web Page\nA,B,a@b.ca,555 123 4567,Acme,CEO,acme.ca");
    assert.equal(outlook["E-mail Address"], "email");
    assert.equal(outlook["Mobile Phone"], "phone");
    assert.equal(outlook["Company"], "organization");
    assert.equal(outlook["Job Title"], "title");
    assert.equal(outlook["Web Page"], "organizationDomain");

    const pipedrive = guessFor("people", "Person - Name,Person - Email - Work,Person - Organization,Person - Phone - Mobile\nA,a@b.ca,Acme,5551234567");
    assert.equal(pipedrive["Person - Name"], "name");
    assert.equal(pipedrive["Person - Email - Work"], "email");
    assert.equal(pipedrive["Person - Organization"], "organization");
    assert.equal(pipedrive["Person - Phone - Mobile"], "phone");
  });

  test("a company's phone is not its name, and a LinkedIn URL is not a company website", () => {
    const orgs = guessFor("organizations", "Company Name,Company Phone,Website,Industry\nAcme,555,acme.ca,Food");
    assert.equal(orgs["Company Name"], "name");
    assert.equal(orgs["Company Phone"], "note");
    assert.equal(orgs["Website"], "domain");
    const linkedin = guessFor("people", "First Name,Last Name,URL,Email Address,Company,Position\nA,B,https://www.linkedin.com/in/ab,a@b.ca,Acme,CEO");
    assert.equal(linkedin["URL"], "note");
    assert.equal(linkedin["Position"], "title");
  });

  test("unnamed columns are matched by their values; empty and id columns are skipped", () => {
    const table = toTable(parseText("people", "Jane Doe,jane@acme.ca,+1 416 555 0100,,3f2b6f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b\nBob Ray,bob@ray.ca,(905) 555-0199,,6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d"));
    assert.deepEqual(guessTargets("people", table.headers, table.records), ["name", "email", "phone", "skip", "skip"]);
  });

  test("choosing a field for one column frees it from another", () => {
    assert.deepEqual(retarget(["name", "note", "email"], 1, "name"), ["note", "name", "email"]);
  });
});

describe("normalizing rows", () => {
  test("first and last name join; an invalid email is kept in the note, not dropped", () => {
    const result = normalizePerson({ line: 2, firstName: "Jane", lastName: "Doe", email: "jane at acme" });
    assert.ok(result.ok);
    assert.equal(result.row.name, "Jane Doe");
    assert.equal(result.row.email, null);
    assert.match(result.row.note ?? "", /Email \(not valid\): jane at acme/);
  });

  test("a row with only an email gets a name from it", () => {
    assert.equal(nameFromEmail("jane.doe@acme.ca"), "Jane Doe");
    assert.equal(nameFromEmail("jd@acme.ca"), "jd@acme.ca");
    const result = normalizePerson({ line: 3, email: "Jane Doe <JANE.DOE@ACME.CA>" });
    assert.ok(result.ok);
    assert.equal(result.row.email, "jane.doe@acme.ca");
    assert.equal(result.row.name, "Jane Doe");
  });

  test("websites become domains; social and mail sites do not", () => {
    assert.equal(companyDomain("https://www.AcmeBakery.ca/about"), "acmebakery.ca");
    assert.equal(companyDomain("linkedin.com/in/jane"), null);
    assert.equal(companyDomain("gmail.com"), null);
    assert.equal(companyDomain("javascript:alert(1)"), null);
  });

  test("rows with nothing to name them are left out with a reason", () => {
    assert.deepEqual(normalizePerson({ line: 9, phone: "555" }), { ok: false, line: 9, reason: "No name or email" });
    assert.deepEqual(normalizeOrganization({ line: 4, industry: "Food" }), { ok: false, line: 4, reason: "No name or website" });
    const org = normalizeOrganization({ line: 5, domain: "https://acme.ca" });
    assert.ok(org.ok && org.row.name === "acme.ca");
  });

  test("values that are not strings, and over-long values, are handled", () => {
    const result = normalizePerson({ line: 1, name: "x".repeat(500), email: 42, title: { evil: true } });
    assert.ok(result.ok);
    assert.equal(result.row.name.length, 200);
    assert.equal(result.row.email, null);
    assert.equal(result.row.title, null);
  });

  test("unmatched columns become note lines labeled with their column name", () => {
    const rows = rawRows(["Name", "City", "Junk"], [["Jane", "Toronto", "x"]], ["name", "note", "skip"], [2]);
    assert.deepEqual(rows, [{ line: 2, name: "Jane", note: "City: Toronto" }]);
  });
});

describe("vCard and JSON", () => {
  test("vCard 3 and 2.1 (quoted-printable), folded lines, several emails", () => {
    const sheet = parseVcards(
      [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "FN:Jane Doe",
        "N:Doe;Jane;;;",
        "EMAIL;TYPE=WORK:jane@acme.ca",
        "item1.EMAIL;TYPE=HOME:jane@home.ca",
        "ORG:Acme Bakery;Kitchen",
        "NOTE:Likes the long",
        "  loaf",
        "END:VCARD",
        "BEGIN:VCARD",
        "VERSION:2.1",
        "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ren=C3=A9;Ann;;;",
        "TEL;CELL:+1 416 555 0100",
        "END:VCARD",
      ].join("\r\n"),
    );
    const table = toTable(sheet);
    assert.deepEqual(table.headers, ["Name", "First name", "Last name", "Email", "Email 2", "Organization", "Notes", "Phone"]);
    assert.equal(table.records[0][5], "Acme Bakery");
    assert.equal(table.records[0][6], "Likes the long loaf");
    assert.equal(table.records[1][2], "René");
  });

  test("JSON arrays, wrapped lists, nested objects, and MusterLog's own export", () => {
    const nested = toTable(parseJson("people", JSON.stringify({ data: [{ name: { first: "Jane", last: "Doe" }, emails: ["a@b.ca", "c@d.ca"] }] })));
    assert.deepEqual(nested.headers, ["name.first", "name.last", "emails"]);
    assert.deepEqual(guessTargets("people", nested.headers, nested.records), ["firstName", "lastName", "email"]);

    const exported = JSON.stringify({
      organizations: [{ id: "o1", name: "Acme" }],
      people: [{ id: "3f2b6f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b", organizationId: "o1", name: "Jane", email: "jane@acme.ca" }],
    });
    const table = toTable(parseByName("people", "musterlog.json", exported));
    const targets = guessTargets("people", table.headers, table.records);
    const byHeader = Object.fromEntries(table.headers.map((header, index) => [header, targets[index]]));
    assert.equal(byHeader.organization, "organization");
    assert.equal(byHeader.id, "skip");
    assert.equal(byHeader.organizationId, "skip");
  });

  test("bad JSON says so", () => {
    assert.throws(() => parseJson("people", "{nope"), /could not be read/);
  });
});

/** A minimal .xlsx: a zip with stored (uncompressed) and deflated entries. */
async function makeXlsx(files: Record<string, string>, deflate: boolean) {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    let data = encoder.encode(content);
    if (deflate) {
      const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, end];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe("Excel workbooks", () => {
  const files = {
    "xl/workbook.xml": '<workbook><sheets><sheet name="Contacts" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>Name</t></si><si><t>Email</t></si><si><r><t>Jane </t></r><r><t>Doe</t></r></si><si><t>Tom &amp; Co</t></si></sst>",
    "xl/worksheets/sheet1.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>My contacts</t></is></c></row>' +
      '<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="C3" t="inlineStr"><is><t>Phone</t></is></c></row>' +
      '<row r="4"><c r="A4" t="s"><v>2</v></c><c r="B4" t="str"><v>jane@acme.ca</v></c><c r="C4"><v>4165550100</v></c></row>' +
      '<row r="5"><c r="A5" t="s"><v>3</v></c><c r="C5"><v>9055550199</v></c></row></sheetData></worksheet>',
  };

  for (const deflate of [false, true]) {
    test(`reads the first sheet (${deflate ? "deflated" : "stored"}), skipping a title row`, async () => {
      const sheet = await parseXlsx(await makeXlsx(files, deflate));
      const table = toTable(sheet);
      assert.deepEqual(table.headers, ["Name", "Email", "Phone"]);
      assert.deepEqual(table.records, [["Jane Doe", "jane@acme.ca", "4165550100"], ["Tom & Co", "", "9055550199"]]);
      assert.deepEqual(table.rowNumbers, [4, 5]);
    });
  }

  test("cells are placed by their column letter, gaps and all", () => {
    assert.deepEqual(sheetRows('<row r="1"><c r="A1"><v>1</v></c><c r="C1"><v>3</v></c></row>', []), [["1", "", "3"]]);
  });

  test("something that is not a workbook says so", async () => {
    await assert.rejects(parseXlsx(new TextEncoder().encode("hello")), /not an Excel workbook/);
  });
});
