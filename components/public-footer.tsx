import Link from "next/link";
import { legalDetails } from "@/lib/legal";

/** Privacy, terms, and how to reach the operator, on every public page. */
export function PublicFooter() {
  const legal = legalDetails();
  return (
    <footer className="mt-auto border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-6 py-5 font-mono text-[11px] text-muted sm:px-10">
        <span>MusterLog</span>
        <Link href="/help" className="hover:text-ink">
          Help
        </Link>
        <Link href="/privacy" className="hover:text-ink">
          Privacy
        </Link>
        <Link href="/terms" className="hover:text-ink">
          Terms
        </Link>
        {legal.contact ? (
          <a href={`mailto:${legal.contact}`} className="hover:text-ink">
            {legal.contact}
          </a>
        ) : null}
      </div>
    </footer>
  );
}
