import type { Metadata } from "next";
import BackButton from "@/components/ui/BackButton";
import WhatsNewList from "@/components/WhatsNewList";

export const metadata: Metadata = {
  title: "What's new",
  description: "New features and improvements to Frontline, newest first.",
};

export default function WhatsNewPage() {
  return (
    <main className="max-w-2xl mx-auto px-4 sm:px-6 py-8 sm:py-12 w-full flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <BackButton href="/campaigns" label="Campaigns" />
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-zinc-100">
          What&apos;s new
        </h1>
        <p className="text-zinc-400 max-w-md leading-relaxed">
          Everything we have added to Frontline since launch, newest first.
        </p>
      </div>
      <WhatsNewList />
    </main>
  );
}
