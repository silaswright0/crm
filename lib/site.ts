// The public face of the site for search engines and link previews. APP_URL is read at request time
// (it is not set while the Docker image builds), so everything that needs it is dynamic.

export const SITE_NAME = "MusterLog";
export const SITE_TITLE = "MusterLog: a simple CRM for small businesses";
export const SITE_DESCRIPTION =
  "Sales and onboarding boards that flag stalled deals, mail from your own inbox, follow-up automations, and an AI assistant. Free to start; Pro is CA$7.99 a month. Hosted in Canada.";
/** Brand colours, for generated images (they cannot read the CSS variables). */
export const SIGN = "#102033";
export const SIGN_MUTED = "#8ea0b5";
export const PAPER = "#f2f6f8";

export function siteUrl() {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

/** Only a production site on https asks to be indexed; local runs and previews stay out of search. */
export function indexable() {
  return process.env.NODE_ENV === "production" && siteUrl().startsWith("https://");
}

/** Pages that search engines should not list: behind login, one-time links, and form variants. */
export const PRIVATE_ROBOTS = { index: false, follow: false } as const;
