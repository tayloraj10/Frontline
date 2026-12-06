"use client";

import { useEffect, useMemo, useState } from "react";
import GuideTarget from "@/components/onboarding/GuideTarget";
import BodyPortal from "@/components/ui/BodyPortal";
import Link from "next/link";
import ProgressBar from "@/components/ui/ProgressBar";
import ShareButton from "@/components/ShareButton";
import RedemptionConfirmationModal, { type RedemptionProof } from "./RedemptionConfirmationModal";
import { haversineMeters } from "@/lib/nearbyPartners";
import PartnersMap from "@/components/partners/PartnersMap";
import AdultsOnlyBadge from "@/components/partners/AdultsOnlyBadge";

export type BrowseLocation = {
  id: string;
  label: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  lat: number;
  lng: number;
};

const FAR_LOCATION_WARNING_METERS = 3218; // ~2 miles further than the nearest location

function formatLocationOption(l: BrowseLocation): string {
  const address = [l.address_line1, l.city, l.state].filter(Boolean).join(", ");
  if (l.label && address) return `${l.label} · ${address}`;
  return l.label ?? address ?? "Location";
}

export type BrowseBusiness = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo_url: string | null;
  website_url: string | null;
  locations: BrowseLocation[];
  social_links: Record<string, string> | null;
  adults_only: boolean;
  campaigns?: { slug: string; title: string }[];
};

export type BrowseOffer = {
  id: string;
  business_id: string;
  title: string;
  description: string | null;
  redemption_mode: "spend" | "threshold" | "event_only";
  points_cost: number | null;
  points_threshold: number | null;
  max_redemptions_per_user: number | null;
  starts_at: string;
  ends_at: string | null;
  location_id: string | null;
  event_eligible: boolean;
};

type Redemption = { id: string; code: string; points_spent: number; redeemed_at: string | null; used_at: string | null };

export function OfferCard({
  offer,
  businessName,
  businessSlug,
  locations,
  userId,
  userPoints,
  userLocation,
  onRedeemed,
  onLocate,
}: {
  offer: BrowseOffer;
  businessName: string;
  businessSlug: string;
  locations: BrowseLocation[];
  userId: string | null;
  userPoints: number | null;
  userLocation: { lat: number; lng: number } | null;
  onRedeemed: (offerId: string, spent: number) => void;
  /** Only passed on the browse page's map view; shows a button that jumps to this business's pin. */
  onLocate?: (locationId: string | null) => void;
}) {
  const [redemptions, setRedemptions] = useState<Redemption[] | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proof, setProof] = useState<RedemptionProof | null>(null);
  const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL;

  // Location resolution: offer.location_id pins it to one location; otherwise, if the
  // business has more than one, the redeemer must pick which one they're at.
  const needsLocationPicker = offer.location_id === null && locations.length > 1;
  const [pickedLocationId, setPickedLocationId] = useState<string>("");
  const [autoPicked, setAutoPicked] = useState(false);

  const nearestLocation = userLocation
    ? locations.reduce<{ location: BrowseLocation; distance: number } | null>((closest, l) => {
        const distance = haversineMeters(userLocation.lat, userLocation.lng, l.lat, l.lng);
        return !closest || distance < closest.distance ? { location: l, distance } : closest;
      }, null)
    : null;

  useEffect(() => {
    if (needsLocationPicker && !pickedLocationId && nearestLocation) {
      setPickedLocationId(nearestLocation.location.id);
      setAutoPicked(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsLocationPicker, nearestLocation?.location.id]);

  const pickedLocation = locations.find((l) => l.id === pickedLocationId) ?? null;
  const farFromPicked =
    !autoPicked && userLocation && pickedLocation && nearestLocation && pickedLocation.id !== nearestLocation.location.id
      ? haversineMeters(userLocation.lat, userLocation.lng, pickedLocation.lat, pickedLocation.lng) - nearestLocation.distance >
        FAR_LOCATION_WARNING_METERS
      : false;

  useEffect(() => {
    if (!userId) {
      setRedemptions([]);
      return;
    }
    let cancelled = false;
    fetch(`${fastapiUrl}/api/partners/offers/${offer.id}/redemptions/me?user_id=${userId}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!cancelled) setRedemptions(data);
      })
      .catch(() => {
        if (!cancelled) setRedemptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, offer.id, fastapiUrl]);

  const requirement = offer.redemption_mode === "spend" ? offer.points_cost ?? 0 : offer.points_threshold ?? 0;
  const eligible = offer.redemption_mode !== "event_only" && userPoints !== null && userPoints >= requirement;
  const redeemedCount = redemptions?.length ?? 0;
  const hasUnused = (redemptions ?? []).some((r) => !r.used_at);
  const maxedOut = hasUnused || (offer.max_redemptions_per_user != null && redeemedCount >= offer.max_redemptions_per_user);

  const handleMarkedUsed = (redemptionId: string, usedAt: string) => {
    setRedemptions((prev) => (prev ?? []).map((r) => (r.id === redemptionId ? { ...r, used_at: usedAt } : r)));
    setProof((prev) => (prev && prev.redemptionId === redemptionId ? { ...prev, usedAt } : prev));
  };

  const handleRedeem = async () => {
    if (!userId) return;
    if (needsLocationPicker && !pickedLocationId) {
      setError("Choose a location first");
      return;
    }
    setConfirming(false);
    setRedeeming(true);
    setError(null);
    try {
      const locationId = offer.location_id ?? (needsLocationPicker ? pickedLocationId : locations[0]?.id ?? null);
      const res = await fetch(`${fastapiUrl}/api/partners/offers/${offer.id}/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, location_id: locationId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? "Failed to redeem offer");
      const redeemedAt = new Date().toISOString();
      setRedemptions((prev) => [
        { id: data.id, code: data.code, points_spent: data.points_spent, redeemed_at: redeemedAt, used_at: null },
        ...(prev ?? []),
      ]);
      setProof({
        redemptionId: data.id,
        businessName,
        offerTitle: offer.title,
        code: data.code ?? null,
        pointsSpent: data.points_spent ?? 0,
        redeemedAt,
        usedAt: null,
      });
      onRedeemed(offer.id, data.points_spent ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to redeem offer");
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div
      id={offer.id}
      className={`rounded-2xl p-4 scroll-mt-20 ${
        offer.event_eligible ? "bg-amber-950/20 ring-1 ring-inset ring-amber-800/40" : "bg-zinc-800/50"
      }`}
    >
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-zinc-100">{offer.title}</h3>
            {offer.event_eligible && (
              <span
                title="Event offers are free to redeem for anyone who checks in to a cleanup event this offer is attached to -- no points required, redeemable within 4 hours after the event ends."
                className="px-1.5 py-0.5 rounded bg-amber-950/50 border border-amber-800/60 text-amber-400 text-[10px] font-semibold shrink-0 cursor-help"
              >
                Event offer
              </span>
            )}
          </div>
          {offer.description && <p className="text-sm text-zinc-500 mt-0.5">{offer.description}</p>}
          {offer.event_eligible && (
            <p className="text-[11px] text-amber-600/80 mt-0.5">
              Free for anyone who checks in to a cleanup event this offer is attached to, no points needed.
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {offer.redemption_mode !== "event_only" && (
            <span className="text-xs font-semibold text-emerald-400">
              {offer.redemption_mode === "spend" ? `${offer.points_cost} pts` : `${offer.points_threshold}+ pts`}
            </span>
          )}
          <ShareButton
            variant="icon"
            size="sm"
            content={{ title: `${offer.title} at ${businessName}`, text: offer.description ?? undefined, url: `/partners/${businessSlug}#${offer.id}` }}
          />
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3 flex-wrap">
        {!userId ? (
          <Link href="/login" className="text-xs text-emerald-400 hover:text-emerald-300 active:text-emerald-300 transition-colors duration-150">
            Log in to redeem
          </Link>
        ) : redemptions === null ? (
          <span className="text-xs text-zinc-600">Loading…</span>
        ) : maxedOut ? (
          <button
            onClick={() =>
              setProof({
                redemptionId: redemptions[0].id,
                businessName,
                offerTitle: offer.title,
                code: redemptions[0]?.code ?? null,
                pointsSpent: redemptions[0]?.points_spent ?? 0,
                redeemedAt: redemptions[0]?.redeemed_at ?? null,
                usedAt: redemptions[0]?.used_at ?? null,
              })
            }
            className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
          >
            View my code
          </button>
        ) : offer.redemption_mode === "event_only" ? (
          <span className="text-xs text-amber-600/80">Redeemable only by checking in to a cleanup event this offer is attached to</span>
        ) : (
          <>
            {needsLocationPicker && eligible && (
              <div className="flex flex-col gap-1 w-full min-w-0">
                <select
                  value={pickedLocationId}
                  onChange={(e) => {
                    setPickedLocationId(e.target.value);
                    setAutoPicked(false);
                  }}
                  className="text-xs bg-zinc-900 border border-zinc-700 rounded-xl px-2 py-1.5 text-zinc-100 focus:outline-none focus:border-zinc-500 w-full max-w-full min-w-0"
                >
                  <option value="">Choose a location…</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>{formatLocationOption(l)}</option>
                  ))}
                </select>
                {autoPicked && (
                  <span className="text-[11px] text-zinc-600">Picked the closest one to you, change it if that&apos;s wrong.</span>
                )}
                {farFromPicked && (
                  <span className="text-[11px] text-amber-500">This location looks far from where you are, double check you picked the right one.</span>
                )}
              </div>
            )}
            <button
              onClick={() => setConfirming(true)}
              disabled={!eligible || redeeming || (needsLocationPicker && !pickedLocationId)}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white shadow-elevation-1 hover:bg-emerald-600 disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed disabled:shadow-none disabled:active:scale-100 transition-[background-color,transform] duration-150 active:scale-[0.95] touch-manipulation"
            >
              {redeeming ? "Redeeming…" : eligible ? "Redeem" : `${Math.max(0, requirement - (userPoints ?? 0))} pts to go`}
            </button>
          </>
        )}
        {redemptions && redemptions.length > 0 && !maxedOut && (
          <button
            onClick={() =>
              setProof({
                redemptionId: redemptions[0].id,
                businessName,
                offerTitle: offer.title,
                code: redemptions[0]?.code ?? null,
                pointsSpent: redemptions[0]?.points_spent ?? 0,
                redeemedAt: redemptions[0]?.redeemed_at ?? null,
                usedAt: redemptions[0]?.used_at ?? null,
              })
            }
            className="inline-flex items-center justify-center min-h-11 px-4 rounded-full bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] duration-150"
          >
            View my code
          </button>
        )}
        {onLocate && (
          <button
            type="button"
            // Offer pinned to one location, else the one picked in the dropdown (auto-picked as nearest);
            // null falls back to the whole business.
            onClick={() => onLocate(offer.location_id ?? (pickedLocationId || null))}
            className="ml-auto inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-300 hover:text-emerald-300 active:scale-[0.97] transition-[background-color,color,transform] duration-150 touch-manipulation"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a2 2 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            Show on map
          </button>
        )}
      </div>

      {confirming && (
        <BodyPortal>
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setConfirming(false)}>
            <div
              role="dialog"
              aria-label={`Redeem ${offer.title}`}
              className="w-full max-w-sm space-y-4 rounded-t-3xl bg-zinc-900 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] ring-1 ring-inset ring-zinc-800 sm:rounded-3xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div>
                <h3 className="text-lg font-extrabold text-zinc-100">Redeem {offer.title}?</h3>
                <p className="text-sm text-zinc-500">{businessName}</p>
              </div>
              {offer.redemption_mode === "spend" ? (
                <dl className="space-y-2 rounded-2xl bg-zinc-950 p-4 text-sm">
                  <div className="flex justify-between"><dt className="text-zinc-400">Cost</dt><dd className="font-semibold text-zinc-100">{requirement} pts</dd></div>
                  <div className="flex justify-between"><dt className="text-zinc-400">Balance now</dt><dd className="font-semibold text-zinc-100">{userPoints ?? 0} pts</dd></div>
                  <div className="flex justify-between"><dt className="text-zinc-400">Balance after</dt><dd className="font-bold text-emerald-300">{(userPoints ?? 0) - requirement} pts</dd></div>
                </dl>
              ) : (
                <p className="rounded-2xl bg-zinc-950 p-4 text-sm text-zinc-300">This one is free for you. No points are spent.</p>
              )}
              <p className="text-xs text-zinc-500">You will get a code to show the cashier.</p>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleRedeem}
                  className="min-h-12 w-full rounded-2xl bg-emerald-400 text-[15px] font-bold text-emerald-950 active:scale-[0.97] transition-[background-color,transform] touch-manipulation"
                >
                  Redeem now
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="min-h-12 w-full rounded-2xl bg-zinc-800 text-[15px] font-semibold text-zinc-200 active:scale-[0.97] transition-[background-color,transform] touch-manipulation"
                >
                  Not yet
                </button>
              </div>
            </div>
          </div>
        </BodyPortal>
      )}
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
      {proof && (
        <RedemptionConfirmationModal proof={proof} onClose={() => setProof(null)} onMarkedUsed={handleMarkedUsed} />
      )}
    </div>
  );
}

export default function PartnersBrowseClient({
  businesses,
  offersByBusiness,
  userId,
  userPoints,
}: {
  businesses: BrowseBusiness[];
  offersByBusiness: Record<string, BrowseOffer[]>;
  userId: string | null;
  userPoints: number | null;
}) {
  const [points, setPoints] = useState(userPoints);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "map">("list");
  const [filter, setFilter] = useState<"all" | "afford" | "event">("all");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);

  const handleLocate = (slug: string, locationId: string | null) => {
    setSelectedSlug(slug);
    setSelectedLocationId(locationId);
    document.getElementById("partners-map")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleMapSelect = (slug: string | null, locationId: string | null) => {
    setSelectedSlug(slug);
    setSelectedLocationId(locationId);
    if (slug) {
      document.getElementById(`business-${slug}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { maximumAge: 5 * 60 * 1000, timeout: 8000 }
    );
  }, []);

  const filteredBusinesses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return businesses.filter((business) => {
      const businessOffers = offersByBusiness[business.id] ?? [];
      if (filter === "event" && !businessOffers.some((o) => o.event_eligible)) return false;
      if (
        filter === "afford" &&
        !businessOffers.some((o) => o.redemption_mode !== "event_only" && (points ?? 0) >= (o.redemption_mode === "spend" ? o.points_cost ?? 0 : o.points_threshold ?? 0))
      )
        return false;
      if (!q) return true;
      return (
        business.name.toLowerCase().includes(q) ||
        (business.description ?? "").toLowerCase().includes(q) ||
        businessOffers.some(
          (o) => o.title.toLowerCase().includes(q) || (o.description ?? "").toLowerCase().includes(q)
        )
      );
    });
  }, [businesses, offersByBusiness, query, filter, points]);

  const mapPoints = useMemo(
    () =>
      filteredBusinesses.flatMap((business) => {
        const hasEventOffer = (offersByBusiness[business.id] ?? []).some((o) => o.event_eligible);
        return business.locations.map((l) => ({
          businessId: business.id,
          businessSlug: business.slug,
          locationId: l.id,
          businessName: business.name,
          hasEventOffer,
          adultsOnly: business.adults_only,
          lat: l.lat,
          lng: l.lng,
        }));
      }),
    [filteredBusinesses, offersByBusiness]
  );

  const nextReward = useMemo(() => {
    let best: { cost: number; title: string; business: string } | null = null;
    for (const b of businesses) {
      for (const o of offersByBusiness[b.id] ?? []) {
        if (o.redemption_mode !== "spend" || o.points_cost == null || o.points_cost <= (points ?? 0)) continue;
        if (!best || o.points_cost < best.cost) best = { cost: o.points_cost, title: o.title, business: b.name };
      }
    }
    return best;
  }, [businesses, offersByBusiness, points]);

  if (businesses.length === 0) {
    return <p className="text-sm text-zinc-500">No active partner offers right now -- check back soon.</p>;
  }

  return (
    <div className="space-y-6">
      {userId && (
        <div className="rounded-[20px] bg-zinc-900 p-4 sm:p-5">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">Your points</p>
              <p className="font-display text-3xl font-extrabold tracking-tight text-amber-400">{points ?? 0}</p>
            </div>
            {nextReward && (
              <p className="text-right text-xs text-zinc-400">
                {nextReward.cost - (points ?? 0)} pts to <span className="font-semibold text-zinc-200">{nextReward.title}</span>
                <span className="block text-zinc-500">{nextReward.business}</span>
              </p>
            )}
            {!nextReward && (points ?? 0) > 0 && <p className="text-xs text-zinc-400">You can afford every offer here.</p>}
          </div>
          {nextReward && (
            <ProgressBar className="mt-3" tone="points" label="Progress to next reward" value={Math.min(100, ((points ?? 0) / nextReward.cost) * 100)} />
          )}
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search businesses or offers…"
          className="flex-1 min-w-[180px] text-sm bg-zinc-900 rounded-xl px-4 py-2.5 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
        />
        <div className="flex shrink-0 rounded-xl bg-zinc-900 p-1 gap-1">
          <button
            onClick={() => setView("list")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 ${
              view === "list" ? "bg-emerald-400 text-emerald-950" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            List
          </button>
          <button
            onClick={() => setView("map")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 ${
              view === "map" ? "bg-emerald-400 text-emerald-950" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Map
          </button>
        </div>
        <div className="flex w-full gap-2 overflow-x-auto">
          {(
            [
              ["all", "All"],
              ...(userId ? ([["afford", "You can afford"]] as const) : []),
              ["event", "Event perks"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`h-8 shrink-0 rounded-full px-3 text-xs font-semibold touch-manipulation transition-colors ${
                filter === id ? "bg-emerald-400/15 text-emerald-200 ring-1 ring-inset ring-emerald-400/30" : "bg-zinc-900 text-zinc-400 ring-1 ring-inset ring-zinc-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === "map" && (
        mapPoints.length > 0 ? (
          <div id="partners-map">
            <PartnersMap points={mapPoints} userLocation={userLocation} selectedSlug={selectedSlug} selectedLocationId={selectedLocationId} onSelect={handleMapSelect} />
          </div>
        ) : (
          <p className="text-sm text-zinc-500">No matching businesses have a location to show on the map.</p>
        )
      )}

      {filteredBusinesses.length === 0 && (
        <p className="text-sm text-zinc-500">Nothing matches{query ? <> &quot;{query}&quot;</> : " that filter"}. <button type="button" className="font-semibold text-emerald-400" onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</button></p>
      )}

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
      {filteredBusinesses.map((business) => {
        const businessOffers = offersByBusiness[business.id] ?? [];
        const hasEventOffer = businessOffers.some((o) => o.event_eligible);
        const card = (
        <div
          key={business.id}
          id={`business-${business.slug}`}
          className={`rounded-[20px] overflow-hidden bg-zinc-900 transition-shadow duration-200 ${
            selectedSlug === business.slug
              ? "ring-2 ring-inset ring-emerald-400"
              : hasEventOffer
                ? "ring-1 ring-inset ring-amber-700/50"
                : ""
          }`}
        >
          <div className={`w-full px-4 py-3 flex items-center gap-3 ${hasEventOffer ? "bg-amber-950/20" : ""}`}>
            {business.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={business.logo_url} alt={business.name} className="w-10 h-10 rounded-xl object-cover shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-zinc-100 break-words">{business.name}</h2>
                {business.adults_only && <AdultsOnlyBadge />}
                {hasEventOffer && (
                  <span
                    title="This business has at least one offer that's free to redeem for anyone who checks in to a cleanup event it's attached to -- no points required."
                    className="px-1.5 py-0.5 rounded bg-amber-950/50 border border-amber-800/60 text-amber-400 text-[10px] font-semibold shrink-0 cursor-help"
                  >
                    Event offers
                  </span>
                )}
              </div>
              {business.locations.length === 1 && (business.locations[0].city || business.locations[0].state) && (
                <p className="text-xs text-zinc-500 truncate">
                  {[business.locations[0].city, business.locations[0].state].filter(Boolean).join(", ")}
                </p>
              )}
              {business.locations.length > 1 && (
                <p className="text-xs text-zinc-500 truncate">{business.locations.length} locations</p>
              )}
            </div>
            <ShareButton
              variant="icon"
              size="sm"
              content={{ title: business.name, text: business.description ?? undefined, url: `/partners/${business.slug}` }}
            />
            <Link
              href={`/partners/${business.slug}`}
              className="flex items-center gap-1 text-xs font-semibold text-emerald-950 shrink-0 px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 active:bg-emerald-500 active:scale-[0.95] transition-[background-color,transform] duration-150 touch-manipulation"
            >
              Details
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </Link>
          </div>
          <div className="p-4 space-y-3">
            {(offersByBusiness[business.id] ?? []).map((offer) => (
              <OfferCard
                key={offer.id}
                offer={offer}
                businessName={business.name}
                businessSlug={business.slug}
                locations={business.locations}
                userId={userId}
                userPoints={points}
                userLocation={userLocation}
                onRedeemed={(_offerId, spent) => setPoints((p) => (p !== null ? p - spent : p))}
                onLocate={view === "map" && business.locations.length > 0 ? (locationId) => handleLocate(business.slug, locationId) : undefined}
              />
            ))}
          </div>
        </div>
        );
        if (business.id !== filteredBusinesses[0].id) return card;
        return (
          <GuideTarget key={business.id} guide="redeem_reward" note="Spend your points here: pick an offer and redeem it.">
            {card}
          </GuideTarget>
        );
      })}
      </div>
    </div>
  );
}
