// Which host answers which page, when the marketing site (MARKETING_URL, e.g. https://musterlog.ca) is
// served apart from the app (APP_URL, e.g. https://crm.musterlog.ca). Both hosts reach the same Next
// server; this sends each request to the host that owns its page. Without MARKETING_URL nothing moves.

/** The public pages: the marketing host serves them, and the app host sends them there. */
const PUBLIC = /^\/(features(\/|$)|pricing\/?$|help(\/|$)|privacy\/?$|terms\/?$)/;

/** Served the same on both hosts: files, crawler files, link-preview images, and the health check. */
const SHARED = /^\/(_next\/|favicon\.ico$|icon|apple-icon|opengraph-image|twitter-image|robots\.txt$|sitemap\.xml$|api\/health$)/;

/** The old sign-in form's parameters on "/", which the home page passes on to /login. */
const LEGACY_HOME_PARAMS = ["mode", "error", "notice"];

export type HostRoute = { location: string; status: 307 | 308 } | null;

function origin(url: string | undefined) {
  if (!url?.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    return { href: parsed.origin, host: parsed.host.toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * Where a request should go instead, or null to serve it here.
 * `host` is the Host the visitor asked for; `signedIn` is whether a session cookie came with it.
 */
export function hostRoute(
  request: { host: string; pathname: string; search: string; signedIn: boolean },
  env: Record<string, string | undefined> = process.env,
): HostRoute {
  const app = origin(env.APP_URL);
  const marketing = origin(env.MARKETING_URL);
  if (!app || !marketing || app.host === marketing.host) return null;

  const host = request.host.toLowerCase();
  const { pathname, search } = request;
  if (SHARED.test(pathname)) return null;

  if (host === marketing.host) {
    if (pathname === "/" || PUBLIC.test(pathname)) return null;
    // Sign-in, the app, the API, and one-time links all live on the app host.
    return { location: `${app.href}${pathname}${search}`, status: 308 };
  }

  if (host === app.host) {
    if (pathname === "/") {
      // Signed in: the home page sends you to your book. Old sign-in links: the home page sends them to /login.
      const params = new URLSearchParams(search);
      if (request.signedIn || LEGACY_HOME_PARAMS.some((key) => params.has(key))) return null;
      // Temporary, so a browser does not remember it and skip the app's home after signing in.
      return { location: `${marketing.href}/`, status: 307 };
    }
    if (PUBLIC.test(pathname)) return { location: `${marketing.href}${pathname}${search}`, status: 308 };
  }

  // Any other host (the server's own health check on localhost, a bare IP) is served as it is.
  return null;
}
