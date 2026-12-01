"use client";

import { useState, type ReactNode } from "react";
import { ClipboardList, HandCoins, MapPin, Plus, Users } from "lucide-react";
import FitScreen from "@/components/ui/FitScreen";
import DoChooser, { type DoChip } from "@/components/ui/DoChooser";
import SponsoredMap, { type MapView } from "@/app/earn/SponsoredMap";

/**
 * Fund first screen: filterable map plus the "What do you want to do?" cards. Same pattern as Earn:
 * every card opens its own page.
 */
export default function FundMapPanel({ extras }: { extras?: ReactNode }) {
  const [view, setView] = useState<MapView>("all");
  // The two main paths on top; everything else underneath.
  const chips: DoChip[] = [
    { id: "post", label: "Post a job", color: "sky", icon: Plus, href: "/fund/post" },
    { id: "sponsor", label: "Sponsor a cleanup", color: "emerald", icon: MapPin, href: "/fund/sponsor" },
    { id: "crowdfund", label: "Crowdfund", color: "violet", icon: HandCoins, href: "/fund/pools/new" },
    { id: "cleaners", label: "Browse cleaners", color: "rose", icon: Users, href: "/fund/cleaners" },
    { id: "bookings", label: "My activity", color: "amber", icon: ClipboardList, href: "/fund/jobs" },
  ];
  return (
    <>
      <FitScreen>
        <SponsoredMap compact fill withJobs view={view} onViewChange={setView} />
        <DoChooser chips={chips} active={null} topCount={2} />
      </FitScreen>
      {extras}
    </>
  );
}
