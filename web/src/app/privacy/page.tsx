import type { Metadata } from "next";
import { PublicPage, Section } from "@/components/PublicPage";

export const metadata: Metadata = { title: "Privacy policy", description: "What the Drivo apps and website collect, why, who sees it and how to have it deleted." };

const CONTACT = "bula@kaitechfj.com";

export default function PrivacyPage() {
  return (
    <PublicPage title="Privacy policy" updated="22/12/2026">
      <p>
        Drivo is delivery planning and fleet tracking software for distribution companies. It is made by KAI TECH
        (Kartikesh Nand, sole trader), Suva, Fiji. This policy covers the Drivo driver apps for iPhone and Android and
        the website at drivo.kaitechfj.com.
      </p>
      <p>
        Drivo is used by companies for their own staff. Your employer creates your account, decides what Drivo is used
        for, and can see the information described below. KAI TECH runs Drivo for them. There is no public sign-up.
      </p>

      <Section title="What Drivo collects">
        <ul className="list-disc space-y-2 pl-5">
          <li><strong>Account details:</strong> your name, work email address and role (for example Driver or Dispatcher), set by your employer.</li>
          <li>
            <strong>Location:</strong> your precise location while the driver app is open and you are on shift or on a route.
            It is used for turn-by-turn directions, the speed limit where you are, to show your truck on your company&apos;s
            live map, and to keep a record of each day&apos;s trips. The iPhone app only uses location while it is open on
            screen. The Android app keeps sharing during a shift and shows a notification while it does.
          </li>
          <li><strong>Speed:</strong> your speed from the phone&apos;s GPS. When it is over the limit set by your company, a speeding event is recorded for your managers.</li>
          <li><strong>Proof of delivery:</strong> the delivery outcome, the name of the person who received the goods, notes, a photo you take and the customer&apos;s signature, with the time and place.</li>
          <li><strong>Road alerts</strong> (if your company uses them): hazards, police checkpoints and speed cameras you report. Other drivers in your company see the alert but not who reported it.</li>
          <li><strong>Delivery information</strong> from your company, such as customers, addresses, orders and invoices, including invoices brought in from your company&apos;s Xero or BillZilla account.</li>
          <li><strong>Technical information</strong> needed to run the service, such as sign-in times and error logs.</li>
        </ul>
        <p>
          Drivo does not show advertising, does not sell personal information, does not track you across other apps or
          websites, and does not use your information for anything other than running Drivo for your employer.
        </p>
      </Section>

      <Section title="Camera and phone permissions">
        <p>
          The apps ask for the camera only when you take a delivery photo, and for location when you open the driver
          screen. Calling a shop from the Android app uses your phone&apos;s dialler. You can turn any permission off in
          your phone&apos;s settings; directions, tracking or photos will then not work.
        </p>
      </Section>

      <Section title="Who can see it">
        <ul className="list-disc space-y-2 pl-5">
          <li>People at your company with access to Drivo, according to their role.</li>
          <li>KAI TECH, only to run, support and secure the service. Platform staff see counts about each company, not its deliveries or locations.</li>
          <li>
            Service providers that host Drivo for us: Supabase (database, sign-in and file storage, Sydney, Australia),
            Vercel (website hosting), Cloudflare (storage of archived GPS records) and an email provider for sign-in
            emails. Map images come from OpenFreeMap, which receives your internet address and the area of the map shown.
          </li>
        </ul>
        <p>Information from one company is never shown to another company.</p>
      </Section>

      <Section title="How long it is kept">
        <p>
          Information is kept while your company uses Drivo. Each night, raw GPS points are turned into one trip record
          per driver per day and the raw points are moved to an archive. When a company stops using Drivo, its account
          and its information are deleted. If you leave your company, ask them to remove you from Drivo.
        </p>
      </Section>

      <Section title="Your choices and deleting your account">
        <p>
          You can ask to see, correct or delete your personal information. Ask your company&apos;s Drivo Owner or Admin
          first, as they manage your account. You can also email {" "}
          <a className="link" href={`mailto:${CONTACT}?subject=Drivo%20privacy%20request`}>{CONTACT}</a> with the name of
          your company and the email address you sign in with, and we will reply within 30 days. Some records, such as
          proof that a delivery was made, may need to be kept by your company for its own accounts.
        </p>
      </Section>

      <Section title="Security">
        <p>
          Information is sent over encrypted connections. Each company&apos;s information is kept separate by
          database rules, and access depends on each person&apos;s role.
        </p>
      </Section>

      <Section title="Children">
        <p>Drivo is for working adults. It is not meant for anyone under 18.</p>
      </Section>

      <Section title="Changes and contact">
        <p>
          If this policy changes, the new version is posted here with a new date. Questions:{" "}
          <a className="link" href={`mailto:${CONTACT}`}>{CONTACT}</a>, KAI TECH, Suva, Fiji.
        </p>
      </Section>
    </PublicPage>
  );
}
