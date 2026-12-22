import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";

/** A plain public page (privacy policy, support) that needs no sign-in. */
export function PublicPage({ title, updated, children }: { title: string; updated?: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Link href="/sign-in" aria-label="Drivo sign in"><Logo size={32} /></Link>
      <h1 className="mt-6 text-2xl font-semibold">{title}</h1>
      {updated && <p className="mt-1 text-sm text-muted">Last updated {updated}</p>}
      <div className="mt-6 space-y-6 leading-relaxed">{children}</div>
      <footer className="mt-10 border-t border-line pt-4 text-sm text-muted">
        Drivo is made by KAI TECH, Suva, Fiji. <Link href="/privacy" className="link">Privacy policy</Link> · <Link href="/support" className="link">Support</Link>
      </footer>
    </main>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
