import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { attachmentsOf } from "@/lib/mail";
import { imageName, imageType, renderMarkdown } from "@/lib/markdown";
import { cleanLayout, defaultStagePick, initialLayout, MAX_LAYOUT_STAGES, newStageName, newStageValue, type StageOption } from "@/lib/import-deals";
import { hubspotStageOrder, pipedriveStageOrder } from "@/lib/crm-import";

describe("letter markdown", () => {
  test("formats the common pieces", () => {
    const html = renderMarkdown("# Hi **Ada**\n\nThe _plan_:\n\n- one\n- two\n\n1. first\n\n> quoted\n\n[site](https://example.test/a_b) `x_y`");
    assert.match(html, /<h1[^>]*>Hi <strong>Ada<\/strong><\/h1>/);
    assert.match(html, /<em>plan<\/em>/);
    assert.match(html, /<ul[^>]*list-style:disc[^>]*><li>one<\/li><li>two<\/li><\/ul>/);
    assert.match(html, /<ol[^>]*><li>first<\/li><\/ol>/);
    assert.match(html, /<blockquote[^>]*>quoted<\/blockquote>/);
    assert.match(html, /<a href="https:\/\/example.test\/a_b"[^>]*>site<\/a>/, "underscores in a link stay as they are");
    assert.match(html, /<code[^>]*>x_y<\/code>/);
  });

  test("escapes HTML and refuses unsafe links and images", () => {
    const html = renderMarkdown('<script>alert(1)</script> [x](javascript:alert(1)) ![y](http://plain.test/a.png) "q"');
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!/href="javascript/i.test(html));
    assert.ok(!html.includes("<img"), "only https images or attached files");
    assert.ok(html.includes("&quot;q&quot;"));
  });

  test("shows an attached image by its name, inline by content id", () => {
    const html = renderMarkdown("![chart](chart_v2.png) ![](https://cdn.test/x.png) ![](missing.png)", new Map([["chart_v2.png", "img1@ml"]]));
    assert.match(html, /<img src="cid:img1@ml" alt="chart"/);
    assert.match(html, /<img src="https:\/\/cdn.test\/x.png"/);
    assert.equal(html.match(/<img/g)?.length, 2, "a name with no attached file shows no image");
  });

  test("leaves ordinary text alone", () => {
    assert.match(renderMarkdown("snake_case_word and 2*3*4"), />snake_case_word and 2\*3\*4</);
  });

  test("knows images by their bytes and keeps names safe", () => {
    assert.equal(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])), "image/png");
    assert.equal(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
    assert.equal(imageType(new TextEncoder().encode("<svg onload=x>")), null);
    assert.equal(imageName("C:\\fake\\path\\my chart<1>.png", 0), "my chart1.png");
    assert.equal(imageName("???", 2), "image-3");
  });
});

describe("attachments from the server's outline of a letter", () => {
  test("lists attachments and named inline parts, not the text parts", () => {
    const found = attachmentsOf({
      type: "multipart/mixed",
      childNodes: [
        { type: "multipart/alternative", childNodes: [{ type: "text/plain", size: 100 }, { type: "text/html", size: 300 }] },
        { type: "image/png", disposition: "inline", dispositionParameters: { filename: "logo.png" }, size: 2048 },
        { type: "application/pdf", disposition: "attachment", parameters: { name: "quote.pdf" }, size: 90000 },
      ],
    } as never);
    assert.deepEqual(found, [
      { name: "logo.png", size: 2048, type: "image/png" },
      { name: "quote.pdf", size: 90000, type: "application/pdf" },
    ]);
    assert.deepEqual(attachmentsOf(undefined), []);
  });
});

describe("new stages in the import's stage matching", () => {
  const stages: StageOption[] = [
    { id: "s1", name: "New", kind: "open", board: "sales", position: 0 },
    { id: "s2", name: "Proposal", kind: "open", board: "sales", position: 1 },
    { id: "s3", name: "Won", kind: "won", board: "sales", position: 2 },
    { id: "s4", name: "Lost", kind: "lost", board: "sales", position: 3 },
  ];
  test("uses a stage of the same name, else proposes a new one", () => {
    assert.equal(defaultStagePick("proposal", "sales", stages), "s2");
    assert.equal(defaultStagePick("Proposal Sent", "sales", stages), "s2", "one name inside the other");
    assert.equal(newStageName(defaultStagePick("Discovery Call", "sales", stages)), "Discovery Call");
    assert.equal(defaultStagePick("Closed Won", "sales", stages), "s3", "won and lost words go to those stages");
    assert.equal(defaultStagePick("", "sales", stages), "s1");
  });
  test("new-stage values carry a clean name", () => {
    assert.equal(newStageName(newStageValue("  Pilot  ")), "Pilot");
    assert.equal(newStageName(newStageValue("x".repeat(80)))?.length, 40);
    assert.equal(newStageName("s2"), null);
    assert.equal(newStageName("new:   "), null);
  });
});

describe("laying a board out from the file's stages", () => {
  test("follows the CRM's order, then guesses from the names, leaving won and lost out", () => {
    const found = [
      { label: "Contract sent", count: 2 },
      { label: "New lead", count: 1 },
      { label: "Demo booked", count: 5 },
      { label: "closed won", count: 3 },
      { label: "Lunch club", count: 1 },
    ];
    assert.deepEqual(initialLayout(found), ["New lead", "Lunch club", "Demo booked", "Contract sent"]);
    assert.deepEqual(initialLayout(found, ["Qualified", "Demo booked", "New lead"]), ["Qualified", "Demo booked", "New lead", "Lunch club", "Contract sent"]);
  });
  test("cleans what the page sends", () => {
    assert.deepEqual(cleanLayout([" Intro ", "intro", "", 5, "Close"]), ["Intro", "Close"]);
    assert.equal(cleanLayout([]), null);
    assert.equal(cleanLayout("Intro"), null);
    assert.equal(cleanLayout(Array.from({ length: 50 }, (_, index) => `S${index}`))?.length, MAX_LAYOUT_STAGES);
  });
  test("reads the stage order from Pipedrive and HubSpot", () => {
    const pipedrive = pipedriveStageOrder({
      deals: [{ pipeline_id: 2 }, { pipeline_id: 1 }],
      stages: [
        { name: "Proposal", pipeline_id: 2, order_nr: 3 },
        { name: "Lead", pipeline_id: 2, order_nr: 1 },
        { name: "Other pipeline", pipeline_id: 9, order_nr: 1 },
        { name: "Intro", pipeline_id: 1, order_nr: 1 },
        { name: "lead", pipeline_id: 1, order_nr: 2 },
      ],
    });
    assert.deepEqual(pipedrive, ["Lead", "Proposal", "Intro"]);
    const hubspot = hubspotStageOrder({
      deals: [{ properties: { pipeline: "default" } }],
      pipelines: [
        {
          id: "default",
          stages: [
            { label: "Closed won", displayOrder: 5, metadata: { isClosed: "true", probability: "1.0" } },
            { label: "Contract sent", displayOrder: 3, metadata: { isClosed: "false" } },
            { label: "Appointment", displayOrder: 1, metadata: { isClosed: "false" } },
          ],
        },
      ],
    });
    assert.deepEqual(hubspot, ["Appointment", "Contract sent"]);
  });
});
