// Plans and prices as the public pages describe them. Settings charges through Stripe; keep these in
// step with the Stripe prices (STRIPE_PRICE_MONTHLY / STRIPE_PRICE_YEARLY).

export const PRO_MONTHLY = "7.99";
export const PRO_YEARLY = "79.99";

export const PLAN_ROWS: { feature: string; free: boolean; pro: boolean }[] = [
  { feature: "Sales and Onboarding boards", free: true, pro: true },
  { feature: "People and organizations, unlimited", free: true, pro: true },
  { feature: "Import from spreadsheets, other CRMs, and phones", free: true, pro: true },
  { feature: "Quiet-deal alerts and next actions", free: true, pro: true },
  { feature: "Daily quiet-deal email and a calendar feed of next steps", free: true, pro: true },
  { feature: "Digests to Slack, Teams, and webhooks; Calendly and Cal.com bookings", free: false, pro: true },
  { feature: "Mail from your own inbox", free: false, pro: true },
  { feature: "Follow-up automations and website webhooks", free: false, pro: true },
  { feature: "MCP server for your AI assistant, and a REST API", free: false, pro: true },
];

/** Questions both the home page and the pricing page answer; also sent as FAQ structured data. */
export const COMMON_QUESTIONS: { q: string; a: string }[] = [
  { q: "Is there a free plan?", a: "Yes. The boards, people, organizations, and import are free for as long as you like. Pro adds mail, automations, MCP access for your own AI assistant, and the API." },
  { q: "Can I bring my contacts from another CRM or a spreadsheet?", a: "Yes. Import reads CSV, Excel, vCard, and JSON, recognizes the columns most tools export, and shows you a preview before anything is saved." },
  { q: "Which email providers work?", a: "Gmail and Google Workspace, iCloud, Fastmail, Yahoo, Zoho, and most others, with an app password. Outlook.com and Microsoft 365 use Sign in with Microsoft on the Mail page, once the server has a Microsoft app." },
  { q: "Will you help me move over?", a: "Yes, free. Book a setup call and we'll bring your contacts and deals across with you, set up your stages, and connect your mailbox." },
  { q: "Can I cancel any time?", a: "Yes. Cancel from Settings and Pro stays on until the end of the period you paid for. Your data stays, and you can download all of it as one file." },
  { q: "Do I need to install anything?", a: "No. MusterLog runs in your browser. It does not include an AI of its own: if you use Claude or another assistant that supports MCP, you can connect it to your book." },
];
