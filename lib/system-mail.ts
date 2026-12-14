import nodemailer from "nodemailer";
import { isStaging } from "@/lib/runtime";

// Mail this server sends about accounts (password resets), through the operator's own SMTP_* account.
// Separate from lib/mail.ts, which sends a book's letters through that book's own mailbox.

export function systemMailConfigured() {
  return Boolean(process.env.SMTP_HOST?.trim() && process.env.MAIL_FROM?.trim());
}

/** Whether the "Forgot password?" link is offered. Local runs without SMTP print the link to the
 * server log instead, so the flow can still be walked through. */
export function passwordResetAvailable() {
  return systemMailConfigured() || process.env.NODE_ENV !== "production";
}

/** "sent": the mail server took it. "logged": local run without SMTP, printed to the server log.
 * "failed": not configured in production, or the mail server refused it. */
export async function sendSystemMail(to: string, subject: string, text: string): Promise<"sent" | "logged" | "failed"> {
  if (isStaging()) {
    console.log(`[staging, system mail not sent] to=${to} subject=${subject}\n${text}`);
    return "logged";
  }
  if (!systemMailConfigured()) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[system mail, not sent: no SMTP_HOST] to=${to} subject=${subject}\n${text}`);
      return "logged";
    }
    return "failed";
  }
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = port === 465;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    requireTLS: !secure && process.env.SMTP_REQUIRE_TLS !== "0",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
  });
  try {
    await transport.sendMail({ from: process.env.MAIL_FROM, to, subject, text });
    return "sent";
  } catch (error) {
    console.error("system mail failed", error instanceof Error ? error.message : "unknown");
    return "failed";
  }
}
