import { headers } from "next/headers";

// In-memory, per process. Each bucket name ("login", "login-email", "hook-ip", ...) gets its own map,
// so a flood of keys in one bucket (made-up emails, say) cannot push another bucket's entries out.
// When a map is full, expired entries go first, then the least recently touched ones. Nothing is
// ever cleared wholesale, so filling the table does not reset anyone's limit.
const MAX_KEYS_PER_BUCKET = 20000;

type Entry = { stamps: number[]; windowMs: number };
const buckets = new Map<string, Map<string, Entry>>();

function bucketOf(key: string) {
  const at = key.indexOf(":");
  return at === -1 ? key : key.slice(0, at);
}

function evict(map: Map<string, Entry>, now: number) {
  // Map keeps insertion order and touched keys are re-inserted, so the first keys are the stalest.
  // Drop expired ones from the front, then, if still full, the least recently touched one.
  for (const [key, entry] of map) {
    const newest = entry.stamps[entry.stamps.length - 1] ?? 0;
    if (now - newest < entry.windowMs) break;
    map.delete(key);
  }
  while (map.size >= MAX_KEYS_PER_BUCKET) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

export function allow(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const name = bucketOf(key);
  let map = buckets.get(name);
  if (!map) {
    map = new Map();
    buckets.set(name, map);
  }

  const previous = map.get(key);
  const fresh = (previous?.stamps ?? []).filter((stamp) => now - stamp < windowMs);
  const allowed = fresh.length < limit;
  if (allowed) fresh.push(now);

  map.delete(key);
  if (!previous) evict(map, now);
  map.set(key, { stamps: fresh, windowMs });
  return allowed;
}

export async function clientAddress() {
  const headerList = await headers();
  return addressFrom(headerList.get("x-forwarded-for"), headerList.get("x-real-ip"));
}

export function addressFrom(forwarded: string | null, realIp: string | null) {
  const parts = (forwarded ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[parts.length - 1] || realIp || "unknown";
}

export async function allowClient(bucket: string, limit: number, windowMs: number) {
  const address = await clientAddress();
  return allow(`${bucket}:${address}`, limit, windowMs);
}
