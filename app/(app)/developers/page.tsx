import { cookies } from "next/headers";
import { createApiKey, deleteApiKey } from "@/lib/actions";
import { listApiKeys, MAX_KEYS } from "@/lib/api/keys";
import { API_BASE, MAIL_PER_HOUR, REQUESTS_PER_MINUTE, routes } from "@/lib/api/rest";
import { formatWhen } from "@/lib/format";
import { requireWorkspace } from "@/lib/session";
import { ForgetIssuedToken } from "@/components/forget-issued-token";
import { DeskGate } from "@/components/desk";
import { CopyButton } from "@/components/copy-button";
import { PageHeader, buttonClass, fieldClass, kickerClass } from "@/components/ui";

export const dynamic = "force-dynamic";

const METHOD_TONE: Record<string, string> = {
  GET: "text-steady",
  POST: "text-lacquer",
  PATCH: "text-ink",
  DELETE: "text-lacquer-deep",
};

function apiBase() {
  return `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}${API_BASE}`;
}

export default async function DevelopersPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { workspace } = await requireWorkspace();
  const paid = workspace.plan === "pro";
  const params = await searchParams;
  const error = params.error === "slow" ? "Too many new keys in the last hour. Wait a while, then try again." : params.error?.slice(0, 200);
  const issuedCookie = (await cookies()).get("ml_api_issued")?.value ?? "";
  const issued = /^[0-9a-f-]{36}\.mlk_[0-9a-f]{64}$/i.test(issuedCookie) ? issuedCookie.split(".")[1] : null;
  const keys = paid ? await listApiKeys(workspace.id) : [];
  const base = apiBase();
  const bearer = issued ?? "mlk_your_key";
  const groups = [...new Set(routes.map((route) => route.group))];

  return (
    <div>
      <PageHeader
        title="API"
        lede="Connect your own code, a website form, or a tool like Zapier to this book over plain HTTP and JSON. A key opens this book only."
      />
      <DeskGate locked={!paid}>
        <section className="border border-line bg-paper-2 p-5">
          <p className={kickerClass}>Keys</p>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-lacquer">
              {error}
            </p>
          ) : null}
          {paid && issued ? (
            <div className="mt-3 border-l-4 border-steady pl-4">
              <p className="text-sm leading-6">Copy this key now. It is shown once; we only keep a fingerprint of it.</p>
              <div className="mt-2 flex items-start justify-between gap-3">
                <p className="break-all font-mono text-sm leading-6">{issued}</p>
                <CopyButton value={issued} label="Copy key" />
              </div>
              <ForgetIssuedToken kind="api" />
            </div>
          ) : null}
          {keys.length ? (
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {keys.map((key) => (
                <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <span className="font-medium">{key.name}</span>
                    <span className="ml-2 font-mono text-[11px] text-muted">mlk_…{key.hint}</span>
                    <span className="mt-0.5 block text-xs text-muted">
                      Made {formatWhen(key.createdAt)} · {key.lastUsedAt ? `last used ${formatWhen(key.lastUsedAt)}` : "never used"}
                    </span>
                  </div>
                  <form action={deleteApiKey}>
                    <input type="hidden" name="id" value={key.id} />
                    <button type="submit" className="text-sm text-muted underline underline-offset-4 hover:text-lacquer">
                      Revoke
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">{paid ? "No keys yet." : "Keys open on Pro."}</p>
          )}
          {paid && keys.length < MAX_KEYS ? (
            <form action={createApiKey} className="mt-4 flex flex-wrap items-end gap-2">
              <input name="name" required maxLength={60} placeholder="What will use it, e.g. Website form" aria-label="Key name" className={`${fieldClass} max-w-72`} />
              <button type="submit" className={buttonClass}>
                Make a key
              </button>
            </form>
          ) : null}
          <p className="mt-4 max-w-2xl text-xs leading-5 text-muted">
            Give each tool its own key, so you can revoke one without breaking the rest. Keep keys on a server, never in a web page or an app
            people download: anyone with a key can read and change this book.
          </p>
        </section>

        <section className="mt-8 grid gap-6 lg:grid-cols-2">
          <div>
            <h2 className="font-sign text-2xl tracking-[-0.03em]">Start here</h2>
            <dl className="mt-3 space-y-3 text-sm">
              <div>
                <dt className={kickerClass}>Base URL</dt>
                <dd className="mt-1 break-all font-mono">{base}</dd>
              </div>
              <div>
                <dt className={kickerClass}>Authentication</dt>
                <dd className="mt-1 leading-6 text-muted">
                  Send the key on every request: <span className="font-mono text-ink">Authorization: Bearer mlk_…</span>
                </dd>
              </div>
              <div>
                <dt className={kickerClass}>Bodies and replies</dt>
                <dd className="mt-1 leading-6 text-muted">
                  JSON both ways (<span className="font-mono text-ink">Content-Type: application/json</span>). A reply is{" "}
                  <span className="font-mono text-ink">{"{ \"data\": … }"}</span>; lists add{" "}
                  <span className="font-mono text-ink">pagination</span> (<span className="font-mono">limit</span> up to 500,{" "}
                  <span className="font-mono">offset</span>, <span className="font-mono">nextOffset</span>). Money is in dollars when you send it and
                  in cents (<span className="font-mono">valueCents</span>) when you read it.
                </dd>
              </div>
              <div>
                <dt className={kickerClass}>Limits</dt>
                <dd className="mt-1 leading-6 text-muted">
                  {REQUESTS_PER_MINUTE} requests a minute per key, {MAIL_PER_HOUR} letters an hour per book, bodies up to 100 KB. Past a limit you get
                  429 with <span className="font-mono">Retry-After</span>.
                </dd>
              </div>
            </dl>
          </div>
          <div>
            <h2 className="font-sign text-2xl tracking-[-0.03em]">Try it</h2>
            <pre className="mt-3 overflow-x-auto bg-sign p-4 font-mono text-xs leading-6 text-paper">{`curl ${base}/me \\
  -H "Authorization: Bearer ${bearer}"

curl ${base}/people \\
  -H "Authorization: Bearer ${bearer}" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Jane Doe","email":"jane@acmebakery.ca"}'`}</pre>
          </div>
        </section>

        <section className="mt-8">
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Errors</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">
            Errors come back as <span className="font-mono text-ink">{"{ \"error\": { \"code\", \"message\", \"requestId\" } }"}</span> with the status
            that fits: 400 <span className="font-mono">invalid_request</span> or <span className="font-mono">invalid_json</span>, 401{" "}
            <span className="font-mono">unauthorized</span>, 403 <span className="font-mono">plan_required</span>, 404{" "}
            <span className="font-mono">not_found</span>, 405, 413, 415, 429 <span className="font-mono">rate_limited</span>, and 500. The message is
            written for people, so it is fine to show it.
          </p>
        </section>

        {groups.map((group) => (
          <section key={group} className="mt-8">
            <h2 className="font-sign text-2xl tracking-[-0.03em]">{group}</h2>
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {routes
                .filter((route) => route.group === group)
                .map((route) => (
                  <li key={`${route.method} ${route.path}`} className="grid gap-2 py-3 md:grid-cols-[22rem_1fr]">
                    <span className="font-mono text-sm">
                      <span className={`inline-block w-16 ${METHOD_TONE[route.method]}`}>{route.method}</span>
                      {route.path}
                    </span>
                    <div className="text-sm text-muted">
                      <p>{route.summary}</p>
                      {route.query ? <p className="mt-1 text-xs">Query: {route.query}</p> : null}
                      {route.example ? (
                        <pre className="mt-2 overflow-x-auto bg-paper-2 p-2 font-mono text-xs text-ink">{JSON.stringify(route.example, null, 2)}</pre>
                      ) : null}
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </DeskGate>
    </div>
  );
}
