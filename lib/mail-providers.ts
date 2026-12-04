// Mail providers people connect most, with where each one makes app passwords. Shared by the Mail
// setup form (the settings table) and the error messages (which say where to go for this provider).

export type MailProvider = {
  key: string;
  name: string;
  /** SMTP host to suggest. The inbox is read from the matching imap.* host (see lib/mail.ts). */
  // Every provider here accepts 587 (STARTTLS), so that is the port suggested: some hosts, such as
  // Hetzner, open 587 but block 465.
  host: string;
  port: number;
  /** Where in the provider's account settings an app password is made, or null if it has none. */
  appPassword: string | null;
  /** Host names that belong to this provider. */
  matches: RegExp;
};

export const MAIL_PROVIDERS: MailProvider[] = [
  {
    key: "gmail",
    name: "Gmail / Google Workspace",
    host: "smtp.gmail.com",
    port: 587,
    appPassword: "myaccount.google.com › Security › 2-Step Verification › App passwords",
    matches: /(^|\.)(gmail|googlemail)\.com$/i,
  },
  {
    key: "icloud",
    name: "iCloud Mail",
    host: "smtp.mail.me.com",
    port: 587,
    appPassword: "account.apple.com › Sign-In and Security › App-Specific Passwords",
    matches: /(^|\.)(mail\.me|me|icloud)\.com$/i,
  },
  {
    key: "fastmail",
    name: "Fastmail",
    host: "smtp.fastmail.com",
    port: 587,
    appPassword: "Settings › Privacy & Security › Manage app passwords",
    matches: /(^|\.)fastmail\.com$/i,
  },
  {
    key: "yahoo",
    name: "Yahoo Mail",
    host: "smtp.mail.yahoo.com",
    port: 587,
    appPassword: "Account info › Account security › Generate app password",
    matches: /(^|\.)yahoo\.com$/i,
  },
  {
    key: "zoho",
    name: "Zoho Mail",
    host: "smtp.zoho.com",
    port: 587,
    appPassword: "accounts.zoho.com › Security › App passwords",
    matches: /(^|\.)zoho\.(com|eu|in)$/i,
  },
  {
    key: "outlook",
    name: "Outlook.com / Microsoft 365",
    host: "smtp-mail.outlook.com",
    port: 587,
    appPassword: null,
    matches: /(^|\.)(outlook|office365|hotmail|live)\.com$/i,
  },
];

export function providerForHost(host: string | null | undefined) {
  const name = (host ?? "").trim().toLowerCase();
  if (!name) return null;
  return MAIL_PROVIDERS.find((provider) => provider.matches.test(name)) ?? null;
}

export function providerByKey(key: string | null | undefined) {
  return MAIL_PROVIDERS.find((provider) => provider.key === key) ?? null;
}
