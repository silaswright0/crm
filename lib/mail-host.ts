import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// A book can save its own SMTP host, so the server would otherwise open a socket to any address a
// user types: the Postgres container, the droplet metadata service, or anything else on the private
// network. Every user-saved host is resolved here, and only public addresses on mail ports pass.

// Submission ports only. Port 25 is server-to-server relay, which a book never needs, and most hosts
// block it; leaving it out keeps "MusterLog does not use port 25" true for hosting providers.
export const MAIL_PORTS = [465, 587, 2525] as const;
export const IMAP_PORT = 993;

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

export function isPublicAddress(address: string) {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const ip = mapped ? mapped[1] : address;
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, "ipv4");
  if (family === 6) return !blocked.check(ip, "ipv6");
  return false;
}

export function mailPortAllowed(port: number) {
  return (MAIL_PORTS as readonly number[]).includes(port);
}

function privateHostsAllowed() {
  return process.env.NODE_ENV !== "production" || process.env.MAIL_ALLOW_PRIVATE_HOSTS === "1";
}

export type PinnedHost =
  | { ok: true; address: string; servername: string | undefined }
  | { ok: false; reason: "unresolved" | "private" };

/** Resolve a user-saved host once and return an address to connect to, so a DNS answer cannot change
 * between the check and the connection. TLS still verifies the certificate against the host name. */
export async function pinMailHost(host: string): Promise<PinnedHost> {
  const name = host.trim().replace(/^\[|\]$/g, "");
  if (!name) return { ok: false, reason: "unresolved" };
  if (privateHostsAllowed()) return { ok: true, address: name, servername: undefined };

  let addresses: string[];
  if (isIP(name)) {
    addresses = [name];
  } else {
    try {
      addresses = (await lookup(name, { all: true, verbatim: true })).map((entry) => entry.address);
    } catch {
      return { ok: false, reason: "unresolved" };
    }
  }
  if (addresses.length === 0) return { ok: false, reason: "unresolved" };
  if (!addresses.every(isPublicAddress)) return { ok: false, reason: "private" };
  return { ok: true, address: addresses[0], servername: isIP(name) ? undefined : name };
}

export type MailHostCheck = { ok: true } | { ok: false; problem: "host-port" | "host-blocked" | "reach" };

export async function checkMailHost(host: string, port: number): Promise<MailHostCheck> {
  if (!mailPortAllowed(port)) return { ok: false, problem: "host-port" };
  const pinned = await pinMailHost(host);
  if (!pinned.ok) return { ok: false, problem: pinned.reason === "private" ? "host-blocked" : "reach" };
  return { ok: true };
}
