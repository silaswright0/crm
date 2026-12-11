import assert from "node:assert/strict";
import { test } from "node:test";
import robots from "@/app/robots";
import { indexable } from "@/lib/site";

function withEnv(env: Record<string, string | undefined>, run: () => void) {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("only a production https site asks to be indexed", () => {
  withEnv({ NODE_ENV: "production", APP_URL: "https://crm.example.com/" }, () => assert.equal(indexable(), true));
  withEnv({ NODE_ENV: "production", APP_URL: "http://localhost:3000" }, () => assert.equal(indexable(), false));
  withEnv({ NODE_ENV: "development", APP_URL: "https://crm.example.com" }, () => assert.equal(indexable(), false));
});

test("robots.txt opens the public pages, closes the app, and names the sitemap", () => {
  withEnv({ NODE_ENV: "production", APP_URL: "https://crm.example.com" }, () => {
    const rules = robots();
    assert.equal(rules.sitemap, "https://crm.example.com/sitemap.xml");
    const rule = Array.isArray(rules.rules) ? rules.rules[0] : rules.rules;
    assert.ok([rule.allow].flat().includes("/help"));
    for (const path of ["/api/", "/settings", "/counter", "/reset"]) assert.ok([rule.disallow].flat().includes(path), path);
  });
  withEnv({ NODE_ENV: "development", APP_URL: "http://localhost:3000" }, () => {
    const rule = robots().rules;
    assert.equal(Array.isArray(rule) ? rule[0].disallow : rule.disallow, "/");
  });
});
