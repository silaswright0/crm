import { legalDetails } from "@/lib/legal";
import { LegalPage, Section } from "@/components/legal-page";

export const metadata = {
  title: "Privacy policy",
  description: "What MusterLog collects, why, who else handles it, and your choices under PIPEDA.",
  alternates: { canonical: "/privacy" },
  openGraph: { title: "Privacy policy · MusterLog", description: "What MusterLog collects, why, who else handles it, and your choices under PIPEDA.", url: "/privacy" },
};
export const dynamic = "force-dynamic";

// A plain-language policy that matches what the app stores and who it shares data with.
// It is a starting draft, not legal advice: have it reviewed before launch, and update it
// (and LEGAL_UPDATED in lib/legal.ts) whenever what is collected or who processes it changes.
export default function PrivacyPage() {
  const legal = legalDetails();
  const contact = legal.contact ? <a href={`mailto:${legal.contact}`} className="underline underline-offset-2">{legal.contact}</a> : "the contact address on this site";

  return (
    <LegalPage title="Privacy policy">
      <p className="mt-6">
        MusterLog is a customer relationship manager offered by {legal.name} (&quot;we&quot;). This policy explains what we collect when you
        use it, why, who else handles it, and the choices you have. We handle personal information in line with Canada&apos;s Personal
        Information Protection and Electronic Documents Act (PIPEDA).
      </p>

      <Section title="What we collect">
        <p>
          <strong>Your account.</strong> Your name, email address, and workspace name. Your password is stored only as a one-way hash; we
          cannot read it.
        </p>
        <p>
          <strong>What you put in your workspace.</strong> People, organizations, deals, notes, next steps, checklists, automation rules,
          and the email messages you send or that MusterLog reads from your connected mailbox. This often includes personal information
          about your own contacts. For that information you decide what is collected and why; we store and process it to run the service
          for you.
        </p>
        <p>
          <strong>Your mailbox settings.</strong> If you connect a mailbox, its server, username, and app password, or the Microsoft
          sign-in for an Outlook mailbox. The password and the Microsoft sign-in are encrypted at rest (AES-256-GCM) and used only to send
          and read mail for your workspace.
        </p>
        <p>
          <strong>Billing.</strong> If you subscribe to Pro, Stripe handles your payment details. We keep only Stripe&apos;s customer and
          subscription identifiers and the subscription status; we never see or store your card number.
        </p>
        <p>
          <strong>Technical data.</strong> Our server keeps short-lived logs (such as request paths and errors) to keep the service running
          and secure, and holds IP addresses briefly in memory to limit repeated sign-in attempts.
        </p>
      </Section>

      <Section title="Cookies">
        <p>
          We use only the cookies the service needs: one to keep you signed in, and short-lived ones that hold a newly made access token
          for a moment so it can be shown to you once. By default the sign-in cookie stays on this browser. Secure mode in Settings
          makes that cookie last only until the browser is closed, so you sign in again the next time you open MusterLog. We do not use
          advertising or analytics cookies.
        </p>
      </Section>

      <Section title="How we use it">
        <p>
          To provide and secure the service, send account emails (such as password reset links), process payments, answer your questions,
          and meet legal obligations. We do not sell personal information and do not use your workspace contents for advertising.
        </p>
      </Section>

      <Section title="Who else handles it">
        <p>We rely on a small number of service providers, who may process data outside Canada, including in the United States:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Our hosting provider, which runs the servers and stores the database.</li>
          <li>Stripe, for subscription payments.</li>
          <li>Our email delivery provider, for account emails such as password resets.</li>
          <li>The mail provider you connect (for example Gmail, iCloud, or Microsoft), when MusterLog sends or reads mail for you.</li>
          <li>
            Services you choose to connect: the Slack, Microsoft Teams, or webhook address a quiet-deal digest goes to (deal, organization, and
            stage names), the calendar app that reads your next-steps link, and the booking page (Calendly or Cal.com) that sends us new
            bookings. When you import from another CRM such as Pipedrive or HubSpot, we read your data with the token you give us and do not
            keep the token.
          </li>
        </ul>
        <p>Data processed outside Canada may be accessible to authorities there under local law.</p>
      </Section>

      <Section title="How long we keep it">
        <p>
          We keep your account and workspace while your account is open. When you delete your account in Settings, your workspace and
          everything in it are deleted from the live database right away and drop out of our backups as they rotate. We may keep billing
          records as long as tax law requires.
        </p>
      </Section>

      <Section title="Your choices and rights">
        <p>
          You can see and change your information in the app, download a copy of your workspace (Settings › Download my data), change your
          password, and delete your account (Settings). You may also ask us for access to, or correction of, the personal information we
          hold about you, and withdraw consent by closing your account. Contact {contact}.
        </p>
        <p>
          If you are unhappy with how we handle your information, you can contact the Office of the Privacy Commissioner of Canada.
        </p>
      </Section>

      <Section title="Security">
        <p>
          Connections are encrypted with HTTPS, passwords are hashed, mailbox passwords are encrypted, and access tokens are stored only as
          hashes. No system is perfectly secure; if a breach puts your information at real risk of significant harm, we will tell you and
          the Privacy Commissioner as the law requires.
        </p>
      </Section>

      <Section title="Children">
        <p>MusterLog is a business tool and is not meant for anyone under 18.</p>
      </Section>

      <Section title="Changes and contact">
        <p>
          If we change this policy we will update the date above, and tell you by email or in the app when the change is significant.
          Questions: {contact}.
        </p>
      </Section>
    </LegalPage>
  );
}
