import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { organizationDomain } from "@/lib/format";
import { checkMailHost, isPublicAddress, pinMailHost } from "@/lib/mail-host";
import { classifyMailError } from "@/lib/mail";
import { providerForHost } from "@/lib/mail-providers";
import { passwordProblem } from "@/lib/password-reset";
import { allow } from "@/lib/rate-limit";
import { waitSpan } from "@/lib/book";

const nodeEnv = process.env.NODE_ENV;
afterEach(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = nodeEnv;
});
function production() {
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
}

describe("mail hosts a book saves", () => {
  test("private, loopback, metadata, and mapped addresses are not public", () => {
    for (const ip of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "172.17.0.2", "192.168.1.1", "100.64.1.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1"]) {
      assert.equal(isPublicAddress(ip), false, ip);
    }
  });

  test("ordinary internet addresses are public", () => {
    for (const ip of ["8.8.8.8", "142.250.1.1", "2607:f8b0::1", "::ffff:8.8.8.8"]) {
      assert.equal(isPublicAddress(ip), true, ip);
    }
  });

  test("only mail ports are accepted", async () => {
    production();
    assert.deepEqual(await checkMailHost("203.0.113.9", 5432), { ok: false, problem: "host-port" });
    // Port 25 is relay between mail servers; books submit mail, so it is not accepted either.
    assert.deepEqual(await checkMailHost("203.0.113.9", 25), { ok: false, problem: "host-port" });
  });

  test("in production a private address is refused even when typed as an IP", async () => {
    production();
    assert.deepEqual(await pinMailHost("169.254.169.254"), { ok: false, reason: "private" });
    assert.deepEqual(await pinMailHost("127.0.0.1"), { ok: false, reason: "private" });
  });
});

describe("mail errors", () => {
  const reply = (response: string, code = "EAUTH") => Object.assign(new Error(`Invalid login: ${response}`), { response, code });

  test("two-step accounts without an app password are told so", () => {
    assert.equal(classifyMailError(reply("534-5.7.9 Application-specific password required. https://support.google.com/mail/?p=InvalidSecondFactor")), "second-factor");
  });

  test("rejected passwords, from several providers", () => {
    assert.equal(classifyMailError(reply("535-5.7.8 Username and Password not accepted. BadCredentials")), "password");
    assert.equal(classifyMailError(reply("550 5.1.1 Mailbox does not exist")), "password");
    assert.equal(classifyMailError(reply("535 5.7.0 (#AUTH005) Too many bad auth attempts.")), "password");
  });

  test("providers that refuse passwords altogether", () => {
    assert.equal(classifyMailError(reply("535 5.7.139 Authentication unsuccessful, basic authentication is disabled.")), "basic-auth-off");
  });

  test("an unreachable host", () => {
    assert.equal(classifyMailError(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" })), "reach");
  });

  test("providers are recognised from the host", () => {
    assert.equal(providerForHost("smtp.gmail.com")?.key, "gmail");
    assert.equal(providerForHost("smtp.mail.me.com")?.key, "icloud");
    assert.equal(providerForHost("smtp.office365.com")?.appPassword, null);
    assert.equal(providerForHost("mail.example.com"), null);
    // Every suggested setting uses 587, which hosts such as Hetzner leave open when they block 465.
    for (const host of ["smtp.gmail.com", "smtp.mail.me.com", "smtp.fastmail.com", "smtp.mail.yahoo.com", "smtp.zoho.com"]) {
      assert.equal(providerForHost(host)?.port, 587, host);
    }
  });
});

describe("input rules", () => {
  test("organization domains are cleaned or refused", () => {
    assert.equal(organizationDomain("https://Acme.com/about"), "acme.com");
    for (const bad of ["@evil.com", "acme.com@evil.com", "javascript:alert(1)", "localhost", "-bad.com", "a b.com"]) {
      assert.equal(organizationDomain(bad), null, bad);
    }
  });

  test("passwords are 10 to 72 bytes", () => {
    assert.equal(passwordProblem("short"), "password");
    assert.equal(passwordProblem("a-fine-password"), null);
    assert.equal(passwordProblem("é".repeat(40)), "password"); // 80 bytes in UTF-8
  });

  test("waits are whole days and hours up to 90 days", () => {
    assert.equal(waitSpan(2, 3), 51);
    assert.equal(waitSpan("", ""), 0);
    assert.equal(waitSpan(91, 0), null);
    assert.equal(waitSpan(0, 24), null);
    assert.equal(waitSpan(1.5, 0), null);
  });
});

describe("rate limits", () => {
  test("a flood of keys in one bucket does not reset another bucket", () => {
    const window = 60_000;
    for (let i = 0; i < 30; i += 1) allow("test-ip:1.2.3.4", 30, window);
    for (let i = 0; i < 25_000; i += 1) allow(`test-email:user${i}@example.com`, 10, window);
    assert.equal(allow("test-ip:1.2.3.4", 30, window), false);
  });
});
