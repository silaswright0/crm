import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { hostRoute } from "@/lib/hosts";

const env = { APP_URL: "https://crm.musterlog.ca", MARKETING_URL: "https://musterlog.ca" };

function route(host: string, path: string, signedIn = false, over: Record<string, string | undefined> = env) {
  const [pathname, query] = path.split("?");
  return hostRoute({ host, pathname, search: query ? `?${query}` : "", signedIn }, over);
}

describe("which host answers which page", () => {
  test("without a separate marketing site, nothing moves", () => {
    assert.equal(route("crm.musterlog.ca", "/", false, { APP_URL: env.APP_URL }), null);
    assert.equal(route("crm.musterlog.ca", "/pricing", false, { APP_URL: env.APP_URL }), null);
    assert.equal(route("crm.musterlog.ca", "/", false, { APP_URL: env.APP_URL, MARKETING_URL: env.APP_URL }), null);
    assert.equal(route("crm.musterlog.ca", "/", false, { APP_URL: env.APP_URL, MARKETING_URL: "not a url" }), null);
  });

  test("the marketing host serves the public pages and sends the rest to the app", () => {
    for (const path of ["/", "/features/crm", "/pricing", "/help", "/help/import", "/privacy", "/terms"]) {
      assert.equal(route("musterlog.ca", path), null, path);
    }
    assert.deepEqual(route("musterlog.ca", "/login?mode=signup"), { location: "https://crm.musterlog.ca/login?mode=signup", status: 308 });
    assert.deepEqual(route("musterlog.ca", "/sales"), { location: "https://crm.musterlog.ca/sales", status: 308 });
    assert.deepEqual(route("musterlog.ca", "/api/v1/people"), { location: "https://crm.musterlog.ca/api/v1/people", status: 308 });
    assert.deepEqual(route("MusterLog.ca", "/reset/abc"), { location: "https://crm.musterlog.ca/reset/abc", status: 308 });
    // Look-alike paths are not public pages.
    assert.equal(route("musterlog.ca", "/pricingx")?.status, 308);
    assert.equal(route("musterlog.ca", "/helpers")?.status, 308);
  });

  test("the app host sends public pages to the marketing host, but keeps its own home for signed-in people", () => {
    assert.deepEqual(route("crm.musterlog.ca", "/pricing"), { location: "https://musterlog.ca/pricing", status: 308 });
    assert.deepEqual(route("crm.musterlog.ca", "/help/import"), { location: "https://musterlog.ca/help/import", status: 308 });
    assert.deepEqual(route("crm.musterlog.ca", "/"), { location: "https://musterlog.ca/", status: 307 });
    assert.equal(route("crm.musterlog.ca", "/", true), null);
    // Old sign-in links with the form's parameters on "/" still reach /login through the home page.
    assert.equal(route("crm.musterlog.ca", "/?mode=signup"), null);
    for (const path of ["/login", "/counter", "/sales", "/api/v1/people", "/api/hooks"]) {
      assert.equal(route("crm.musterlog.ca", path), null, path);
    }
  });

  test("files, crawler files, previews, and the health check answer on either host", () => {
    for (const host of ["musterlog.ca", "crm.musterlog.ca"]) {
      for (const path of ["/robots.txt", "/sitemap.xml", "/favicon.ico", "/opengraph-image", "/apple-icon", "/api/health", "/_next/static/x.js"]) {
        assert.equal(route(host, path), null, `${host}${path}`);
      }
    }
  });

  test("other hosts, like the server's own health check, are served as they are", () => {
    assert.equal(route("localhost:3000", "/"), null);
    assert.equal(route("155.138.130.117", "/login"), null);
  });
});
