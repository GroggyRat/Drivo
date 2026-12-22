import type { Metadata } from "next";
import Link from "next/link";
import { PublicPage, Section } from "@/components/PublicPage";

export const metadata: Metadata = { title: "Support", description: "Help with the Drivo driver app and website." };

const CONTACT = "bula@kaitechfj.com";

export default function SupportPage() {
  return (
    <PublicPage title="Drivo support">
      <p>
        Drivo plans delivery routes and tracks the fleet for distribution companies. Drivers use the Drivo app on their
        phone; dispatchers and managers use drivo.kaitechfj.com.
      </p>

      <Section title="Getting an account">
        <p>
          Accounts are created by your company&apos;s Drivo Owner or Admin. If you do not have one, ask them to add you.
          Businesses that want to use Drivo can email us.
        </p>
      </Section>

      <Section title="Common questions">
        <ul className="list-disc space-y-2 pl-5">
          <li><strong>I forgot my password.</strong> Use <Link href="/forgot-password" className="link">Forgot password</Link>, or ask your Owner or Admin to reset it.</li>
          <li><strong>The app says this account is not a driver.</strong> The app is for drivers. Ask your Admin to give you the Driver role, or sign in on the website instead.</li>
          <li><strong>No route today.</strong> Your dispatcher has not sent you a route yet. Pull down on the screen to check again.</li>
          <li><strong>My location is not showing on the map.</strong> Allow location for Drivo in your phone&apos;s settings, and on iPhone keep the app open while driving.</li>
          <li><strong>I cannot see Report on the road.</strong> Road alerts are an add-on your company turns on with us.</li>
        </ul>
      </Section>

      <Section title="Contact">
        <p>
          Email <a className="link" href={`mailto:${CONTACT}?subject=Drivo%20support`}>{CONTACT}</a> or call 999 1115.
          Include your company name and the email you sign in with. We reply on Fiji business days.
        </p>
        <p>To have your information deleted, see the <Link href="/privacy" className="link">privacy policy</Link>.</p>
      </Section>
    </PublicPage>
  );
}
