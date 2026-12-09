// The free setup call. CONSULT_URL is a booking page (Calendly, Cal.com); without it every offer hides itself.
import { legalDetails } from "@/lib/legal";

export const CONSULT_HIDDEN_COOKIE = "ml_consult_hidden";
/** The Home line shows only while a book is this new and this small. */
export const CONSULT_NEW_DAYS = 14;
export const CONSULT_NEW_RECORDS = 5;

function bookingUrl(value: string | undefined) {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function helpLinks() {
  return { consultUrl: bookingUrl(process.env.CONSULT_URL), contact: legalDetails().contact || null };
}

/** `added` counts the cards and people someone added themselves, not the sample book. */
export function bookIsNew(createdAt: Date, added: number, now = new Date()) {
  return added < CONSULT_NEW_RECORDS && now.getTime() - createdAt.getTime() < CONSULT_NEW_DAYS * 24 * 60 * 60 * 1000;
}
