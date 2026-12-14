// The public face of the site for search engines and link previews. APP_URL and MARKETING_URL are read
// at request time (they are not set while the Docker image builds), so everything that needs them is dynamic.

export const SITE_NAME = "MusterLog";
export const SITE_TITLE = "MusterLog: a simple CRM for small businesses";
export const SITE_DESCRIPTION =
  "Sales and onboarding boards that flag stalled deals, mail from your own inbox, follow-up automations, and an AI assistant. Free to start; Pro is CA$7.99 a month. Hosted in Canada.";
/** Brand colours, for generated images (they cannot read the CSS variables). */
export const SIGN = "#102033";
export const SIGN_MUTED = "#8ea0b5";
export const PAPER = "#f2f6f8";

/** Where the app itself runs: sign-in, the boards, the API. */
export function appUrl() {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

/** The marketing site's own origin, e.g. https://musterlog.ca, when it is served apart from the app. */
export function marketingUrl() {
  const url = process.env.MARKETING_URL?.trim().replace(/\/$/, "");
  return url && url !== appUrl() ? url : null;
}

/** The address search engines and link previews should use: the marketing site if there is one. */
export function siteUrl() {
  return marketingUrl() ?? appUrl();
}

/** A link from a public page into the app. Relative when both live on one host, absolute when they are split. */
export function appHref(path: string) {
  return marketingUrl() ? `${appUrl()}${path}` : path;
}

/** Only a production site on https asks to be indexed; local runs and previews stay out of search. */
export function indexable() {
  if (process.env.STAGING === "1" || process.env.STAGING === "true") return false;
  return process.env.NODE_ENV === "production" && siteUrl().startsWith("https://");
}

/** Pages that search engines should not list: behind login, one-time links, and form variants. */
export const PRIVATE_ROBOTS = { index: false, follow: false } as const;
