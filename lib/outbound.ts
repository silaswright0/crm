import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isStaging } from "@/lib/runtime";

// Requests this server makes to an address a user typed in (a Slack, Teams, or webhook URL). Only
// public HTTPS hosts are allowed, so a user cannot point the server at itself, Postgres, or the
// cloud provider's metadata address. Redirects are not followed for the same reason.

const TIMEOUT_MS = 10_000;

function v4Private(address: string) {
  const [a, b] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Loopback, private, link-local, carrier-grade NAT, multicast, and reserved addresses. */
export function isPrivateAddress(address: string) {
  const kind = isIP(address);
  if (kind === 4) return v4Private(address);
  if (kind !== 6) return true;
  const lower = address.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  return (
    lower === "::" ||
    lower === "::1" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb") ||
    lower.startsWith("ff")
  );
}

/** The URL when it is a plain https address on the default port, without a user name or password. */
export function httpsUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return null;
  if (isIP(host) && isPrivateAddress(host)) return null;
  return url;
}

/** Resolves the host now and refuses it if any of its addresses is private. */
export async function publicHttpsUrl(raw: string) {
  const url = httpsUrl(raw);
  if (!url) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return url;
  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) return null;
  } catch {
    return null;
  }
  return url;
}

export type PostResult = { ok: true } | { ok: false; error: string };

/** POSTs JSON to a user-given address. The error says what happened without echoing the address. */
export async function postJson(raw: string, body: unknown): Promise<PostResult> {
  const url = await publicHttpsUrl(raw);
  if (!url) return { ok: false, error: "The address is not a public https address." };
  if (isStaging()) {
    console.log(`[staging, post not sent] to=${url.hostname}`);
    return { ok: true };
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "MusterLog-Notifications/1" },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status >= 200 && response.status < 300) return { ok: true };
    if (response.status >= 300 && response.status < 400) return { ok: false, error: `The address redirected (${response.status}); give the final address.` };
    return { ok: false, error: `The address answered ${response.status}.` };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { ok: false, error: timedOut ? "The address did not answer within 10 seconds." : "The address could not be reached." };
  }
}

/** The last characters of an address, enough to tell two apart without showing the secret part. */
export function addressHint(raw: string) {
  const url = httpsUrl(raw);
  if (!url) return "";
  return `${url.hostname}/…${url.pathname.slice(-4)}`;
}
