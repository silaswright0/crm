import { legalDetails } from "@/lib/legal";
import { LegalPage, Section } from "@/components/legal-page";

export const metadata = {
  title: "Terms of service",
  description: "The terms for using MusterLog, including plans, billing, your data, and acceptable use.",
  alternates: { canonical: "/terms" },
  openGraph: { title: "Terms of service · MusterLog", description: "The terms for using MusterLog, including plans, billing, your data, and acceptable use.", url: "/terms" },
};
export const dynamic = "force-dynamic";

// A starting draft that matches how the service and its billing work, not legal advice.
// Have it reviewed before launch, and update LEGAL_UPDATED in lib/legal.ts when it changes.
export default function TermsPage() {
  const legal = legalDetails();
  const contact = legal.contact ? <a href={`mailto:${legal.contact}`} className="underline underline-offset-2">{legal.contact}</a> : "the contact address on this site";

  return (
    <LegalPage title="Terms of service">
      <p className="mt-6">
        These terms are an agreement between you and {legal.name} (&quot;we&quot;) for the use of MusterLog. By opening a workspace you
        accept them. If you use MusterLog for a business, you accept them on its behalf.
      </p>

      <Section title="The service">
        <p>
          MusterLog lets you keep people, organizations, and deals on boards, and on the Pro plan send and read email, run email
          automations, and connect an AI assistant through MCP. We may improve or change features over time.
        </p>
      </Section>

      <Section title="Your account">
        <p>
          You must be at least 18, give a real email address, and keep your password safe. You are responsible for what happens in your
          workspace. Tell us at {contact} if you think someone else has access to it.
        </p>
      </Section>

      <Section title="Plans, billing, and renewal">
        <p>
          The Free plan costs nothing. Pro costs <strong>$7.99 CAD per month</strong> or <strong>$79.99 CAD per year</strong>, plus any
          sales tax that applies. Payment is handled by Stripe. Pro renews automatically at the end of each period until you cancel. We will
          give at least 30 days&apos; notice before changing the price of a plan you are on.
        </p>
      </Section>

      <Section title="Cancellation and refunds">
        <p>
          You can cancel Pro at any time from Settings › Manage billing. Pro stays open until the end of the period you already paid for,
          and you are not charged again. Payments are not refunded for unused time, except where the law requires it or for a billing error
          we made: tell us within 30 days at {contact} and we will make it right. You can delete your account at any time from Settings.
        </p>
      </Section>

      <Section title="Your content">
        <p>
          What you put in MusterLog stays yours. You give us permission to store and process it only to run the service for you. You can
          download a copy at any time from Settings. You are responsible for having the right to store the contact information you add.
        </p>
      </Section>

      <Section title="Email and acceptable use">
        <p>
          When you send email or run automations through MusterLog, you are the sender. You must follow anti-spam law, including Canada&apos;s
          Anti-Spam Legislation (CASL): have consent to email the people you contact, identify yourself, and honour unsubscribe requests.
          Do not use MusterLog to send spam, break the law, infringe others&apos; rights, attack or overload the service, or get around its
          limits. We may suspend a workspace that does.
        </p>
      </Section>

      <Section title="Connected services">
        <p>
          MusterLog works with services we do not control, such as your mail provider and Stripe. Their terms apply to your use of them, and
          we are not responsible for their availability or actions.
        </p>
      </Section>

      <Section title="Availability and changes">
        <p>
          We work to keep MusterLog running and your data backed up, but the service is provided &quot;as is&quot;, without warranties of
          any kind, to the extent the law allows. We may stop offering MusterLog; if we do, we will give you at least 30 days to download
          your data.
        </p>
      </Section>

      <Section title="Liability">
        <p>
          To the extent the law allows, we are not liable for indirect or consequential losses, lost profits, or lost data, and our total
          liability for any claim is limited to the amount you paid us in the 12 months before it.
        </p>
      </Section>

      <Section title="Ending this agreement">
        <p>
          You can stop at any time by deleting your account. We may suspend or close a workspace that breaks these terms, and will tell you
          why unless the law or safety prevents it.
        </p>
      </Section>

      <Section title="Law, changes, and contact">
        <p>
          These terms are governed by the laws of {legal.jurisdiction} and the federal laws of Canada that apply there. If we change them we
          will update the date above and tell you by email or in the app before significant changes take effect. Questions: {contact}.
        </p>
      </Section>
    </LegalPage>
  );
}
