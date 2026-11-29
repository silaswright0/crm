import { headers } from "next/headers";

const buckets = new Map<string, number[]>();

export function allow(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const fresh = (buckets.get(key) ?? []).filter((stamp) => now - stamp < windowMs);
  if (fresh.length >= limit) {
    buckets.set(key, fresh);
    return false;
  }
  fresh.push(now);
  buckets.set(key, fresh);
  if (buckets.size > 10000) buckets.clear();
  return true;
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
