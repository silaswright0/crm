import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { hasMailScopes, mailboxFromProfile, microsoftAdminUrl, microsoftAuthorizeUrl, outlookNotice, readMicrosoftState, signMicrosoftState } from "@/lib/microsoft-mail";
import { outlookProblem } from "@/lib/mail";

const saved = {
  AUTH_SECRET: process.env.AUTH_SECRET,
  MICROSOFT_CLIENT_ID: process.env.MICROSOFT_CLIENT_ID,
  MICROSOFT_CLIENT_SECRET: process.env.MICROSOFT_CLIENT_SECRET,
  MICROSOFT_TENANT: process.env.MICROSOFT_TENANT,
  APP_URL: process.env.APP_URL,
};

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("Outlook sign-in", () => {
  test("mail scopes are the two Graph permissions, however Microsoft spells them", () => {
    assert.equal(hasMailScopes("Mail.Read Mail.Send User.Read"), true);
    assert.equal(hasMailScopes("https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send"), true);
    assert.equal(hasMailScopes("Mail.Read"), false);
    assert.equal(hasMailScopes("Mail.Send"), false);
    assert.equal(hasMailScopes(""), false);
  });

  test("a profile yields a mailbox, including a personal account with mail left empty", () => {
    assert.equal(mailboxFromProfile({ mail: "Ada@Contoso.com", userPrincipalName: "ada@contoso.com" }), "ada@contoso.com");
    assert.equal(mailboxFromProfile({ mail: null, userPrincipalName: "ada@outlook.com" }), "ada@outlook.com");
    assert.equal(mailboxFromProfile({ mail: null, userPrincipalName: "live.com#ada", otherMails: ["ada@outlook.com"] }), "ada@outlook.com");
    assert.equal(mailboxFromProfile({ userPrincipalName: "not-an-email" }), null);
  });

  test("the sign-in state round-trips and rejects a tampered one", () => {
    process.env.AUTH_SECRET = "test-secret-that-is-long-enough-for-hmac";
    const state = signMicrosoftState("book-1");
    assert.equal(readMicrosoftState(state)?.workspaceId, "book-1");
    assert.equal(readMicrosoftState(`${state}x`), null);
    assert.equal(readMicrosoftState("nope"), null);
  });

  test("the button and the admin link point at this server's redirect", () => {
    process.env.AUTH_SECRET = "test-secret-that-is-long-enough-for-hmac";
    process.env.MICROSOFT_CLIENT_ID = "client-id";
    process.env.APP_URL = "https://crm.example.com";
    const state = signMicrosoftState("book-1");
    const signIn = microsoftAuthorizeUrl(state);
    assert.equal(signIn.searchParams.get("client_id"), "client-id");
    assert.equal(signIn.searchParams.get("redirect_uri"), "https://crm.example.com/api/microsoft/mail/callback");
    assert.match(signIn.searchParams.get("scope") ?? "", /Mail\.Read/);
    assert.match(signIn.searchParams.get("scope") ?? "", /Mail\.Send/);
    assert.equal(signIn.searchParams.get("prompt"), "select_account");
    const admin = microsoftAdminUrl(state);
    assert.match(admin.pathname, /adminconsent$/);
    assert.equal(admin.searchParams.get("redirect_uri"), "https://crm.example.com/api/microsoft/mail/callback");
  });

  test("only known return codes become a note", () => {
    assert.equal(outlookNotice("admin")?.tone, "todo");
    assert.equal(outlookNotice("connected"), null);
    assert.equal(outlookNotice("nope"), null);
  });

  test("a dead Microsoft token is not described as a Google problem", () => {
    const error = Object.assign(new Error("AADSTS70008: The refresh token has expired"), { response: "invalid_grant" });
    assert.equal(outlookProblem(error, "send"), "microsoft");
    const denied = Object.assign(new Error("ErrorAccessDenied"), { status: 403, response: "ErrorAccessDenied" });
    assert.equal(outlookProblem(denied, "read"), "microsoft-scope");
  });
});
