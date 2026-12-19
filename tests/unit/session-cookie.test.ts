import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isSessionCookieName,
  isSessionSetCookie,
  sessionCookieWriteOptions,
  stripCookiePersistence,
} from "@/lib/session-cookie-policy";

test("session cookie names cover the plain, secure, and chunked forms", () => {
  for (const name of ["authjs.session-token", "__Secure-authjs.session-token", "authjs.session-token.0", "__Secure-authjs.session-token.1"]) {
    assert.equal(isSessionCookieName(name), true, name);
  }
  for (const name of ["authjs.csrf-token", "ml_api_issued", "authjs.session-token.x"]) {
    assert.equal(isSessionCookieName(name), false, name);
  }
});

test("keeping signed in writes a 30-day cookie; secure mode writes a session cookie", () => {
  const kept = sessionCookieWriteOptions(true);
  assert.equal(kept.maxAge, 30 * 24 * 60 * 60);
  assert.equal(kept.httpOnly, true);
  const session = sessionCookieWriteOptions(false);
  assert.equal("maxAge" in session, false);
});

test("secure mode strips Max-Age and Expires from the session Set-Cookie", () => {
  const header =
    "authjs.session-token=abc; Path=/; Expires=Wed, 01 Jan 2027 00:00:00 GMT; Max-Age=2592000; HttpOnly; SameSite=Lax";
  assert.equal(isSessionSetCookie(header), true);
  assert.equal(stripCookiePersistence(header), "authjs.session-token=abc; Path=/; HttpOnly; SameSite=Lax");
});
