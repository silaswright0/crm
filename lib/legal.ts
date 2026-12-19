// Who runs this MusterLog, for the privacy policy, the terms, and the footer. Set these on the server;
// the fallbacks keep the pages readable but name nobody, which is not good enough for a public launch.

function emailFrom(value: string | undefined) {
  const match = (value ?? "").match(/<([^>]+)>/);
  return (match?.[1] ?? value ?? "").trim();
}

export function legalDetails() {
  const contact = process.env.CONTACT_EMAIL?.trim() || emailFrom(process.env.MAIL_FROM) || "";
  return {
    /** The person or company that offers the service, e.g. "Northglass Software Inc." */
    name: process.env.LEGAL_NAME?.trim() || "the operator of MusterLog",
    contact,
    /** Province (and country) whose laws govern the terms, e.g. "Ontario, Canada". */
    jurisdiction: process.env.LEGAL_JURISDICTION?.trim() || "the province of Canada where the operator is located",
    /** Missing details, so the pages can say they are a draft until these are set. */
    missing: [
      process.env.LEGAL_NAME?.trim() ? null : "LEGAL_NAME",
      contact ? null : "CONTACT_EMAIL",
      process.env.LEGAL_JURISDICTION?.trim() ? null : "LEGAL_JURISDICTION",
    ].filter((item): item is string => Boolean(item)),
  };
}

/** Change this when the policy or the terms change, and say what changed on the page. */
export const LEGAL_UPDATED = "December 19, 2026";
