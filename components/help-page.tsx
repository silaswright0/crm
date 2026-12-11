import Link from "next/link";
import type { ReactNode } from "react";
import { PublicFooter } from "@/components/public-footer";
import { PublicNav } from "@/components/public-nav";
import { helpLinks } from "@/lib/help";

/** Frame for the help pages: the sign, a readable column, a way to reach us, and the footer. */
export function HelpFrame({ title, kicker, children }: { title: string; kicker?: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <section className="bg-sign text-paper">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-6 px-6 pt-6 sm:px-10">
          <Link href="/" className="font-mono text-[11px] text-sign-muted hover:text-paper">
            MusterLog
          </Link>
          <PublicNav />
        </div>
        <div className="mx-auto max-w-6xl px-6 pb-14 pt-8 sm:px-10">
          {kicker ? <p className="mb-4 font-mono text-[11px] text-sign-muted">{kicker}</p> : null}
          <h1 className="font-sign text-[clamp(3rem,8vw,5.5rem)] leading-[0.85] tracking-[-0.05em]">{title}</h1>
        </div>
      </section>
      <article className="mx-auto w-full max-w-3xl px-6 py-10 text-sm leading-7 text-ink sm:px-10">
        {children}
        <StillStuck />
      </article>
      <PublicFooter />
    </main>
  );
}

function StillStuck() {
  const { consultUrl, contact } = helpLinks();
  if (!consultUrl && !contact) return null;
  return (
    <aside className="mt-12 border-t border-line pt-6">
      <h2 className="font-sign text-2xl leading-tight tracking-[-0.03em]">Still stuck?</h2>
      <p className="mt-2 text-muted">
        {contact ? (
          <>
            Email us at{" "}
            <a href={`mailto:${contact}`} className="text-ink underline underline-offset-2">
              {contact}
            </a>
            {consultUrl ? ", or " : "."}
          </>
        ) : null}
        {consultUrl ? (
          <>
            <a href={consultUrl} target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-2">
              book a free 20-minute setup call
            </a>
            . We will set up your boards, help with an import, or connect your mailbox with you.
          </>
        ) : null}
      </p>
    </aside>
  );
}

// Small pieces the articles are written with, so every article reads the same.

export function H2({ children }: { children: ReactNode }) {
  return <h2 className="mt-10 font-sign text-2xl leading-tight tracking-[-0.03em]">{children}</h2>;
}

export function P({ children }: { children: ReactNode }) {
  return <p className="mt-3">{children}</p>;
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="mt-3 list-decimal space-y-2 pl-5">{children}</ol>;
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="mt-3 list-disc space-y-2 pl-5">{children}</ul>;
}

export function Tip({ children }: { children: ReactNode }) {
  return <p className="mt-4 border-l-4 border-line bg-paper-2 px-4 py-3">{children}</p>;
}

export function Ui({ children }: { children: ReactNode }) {
  return <strong className="font-medium">{children}</strong>;
}

export function Code({ children }: { children: ReactNode }) {
  return <code className="bg-paper-2 px-1 font-mono text-[12px]">{children}</code>;
}

export function Block({ children }: { children: string }) {
  return <pre className="mt-3 overflow-x-auto border border-line bg-paper-2 p-4 font-mono text-[12px] leading-5">{children}</pre>;
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-ink">
            {head.map((cell) => (
              <th key={cell} className="py-2 pr-4 font-mono text-[11px] font-normal text-muted">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-line align-top">
              {row.map((cell, column) => (
                <td key={column} className="py-2 pr-4">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
