"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePhotoViewer } from "@/components/marketplace/usePhotoViewer";
import Badge from "@/components/ui/Badge";
import HouseTag from "@/components/ui/HouseTag";
import Button from "@/components/ui/Button";
import LoginPrompt from "@/components/ui/LoginPrompt";
import { Card } from "@/components/ui/Card";
import { Field, TextArea, TextInput } from "@/components/ui/fields";
import { Section } from "@/components/ui/PageShell";
import { CategoryChip, CategoryInfoButton, SizeBadge } from "./CategoryBits";
import { jobSize } from "@/lib/jobSizes";
import { STATUS_LABELS, durationLabel, TIME_MODE_LABELS, mk, usd, whenLabel, type Job } from "@/lib/marketplace";
import BackOutButton from "./BackOutButton";
import RetakeNotice, { isFrozen } from "./RetakeNotice";
import { backOutIsStrike } from "@/lib/marketplace";
import CleanerFlow, { type FlowPhoto } from "./CleanerFlow";
import PhotoGallery from "./PhotoGallery";
import ServiceFeeInfo from "@/components/billing/ServiceFeeInfo";
import { uploadToR2 } from "@/lib/uploadToR2";
import { scrollToTop } from "@/lib/scrollToTop";
import JobRouteCard from "./JobRouteCard";
import DailyLimitNote from "@/components/billing/DailyLimitNote";
import JobSiteCard from "./JobSiteCard";
import LocalTime from "./LocalTime";
import ReportBlock from "./ReportBlock";

type Message = { id: string; sender_id: string; username: string | null; body: string; created_at: string };
type Photo = FlowPhoto;

const HOLD_LABEL: Record<string, string> = {
  none: "No payment held yet",
  held: "Payment held until the job is confirmed",
  released: "Payment released to the cleaner",
  refunded: "Payment refunded",
};

const arriveLabel = (m: number) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);

export default function JobDetail({
  initial,
  userId,
  payoutsBlocked,
  needsSetup,
  suspended = false,
  anon = false,
}: {
  initial: Job;
  userId: string;
  payoutsBlocked: boolean;
  needsSetup: boolean;
  suspended?: boolean;
  anon?: boolean;
}) {
  const [job, setJob] = useState(initial);
  const [messages, setMessages] = useState<Message[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);

  const role = job.viewer_role ?? "viewer";
  const participant = role === "customer" || role === "cleaner";

  const load = useCallback(async () => {
    const j = await mk<Job>(`/jobs/${initial.id}`);
    const isPart = j.viewer_role === "customer" || j.viewer_role === "cleaner";
    const [m, p] = await Promise.all([
      isPart ? mk<Message[]>(`/jobs/${initial.id}/messages`) : Promise.resolve([] as Message[]),
      isPart ? mk<Photo[]>(`/jobs/${initial.id}/photos`) : Promise.resolve([] as Photo[]),
    ]);
    return { j, m, p };
  }, [initial.id]);

  const refresh = useCallback(async () => {
    try {
      const { j, m, p } = await load();
      setJob(j);
      setMessages(m);
      setPhotos(p);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [load]);

  useEffect(() => {
    let live = true;
    load()
      .then(({ j, m, p }) => {
        if (!live) return;
        setJob(j);
        setMessages(m);
        setPhotos(p);
        })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [load]);

  async function act(key: string, path: string, body: unknown = {}) {
    setBusy(key);
    setError(null);
    try {
      await mk(path, { method: "POST", body });
      await refresh();
      // Taking or accepting a job swaps the page to the active job view, so start at the top of it.
      if (key === "take" || key === "accept") scrollToTop(document.querySelector("h1"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const s = STATUS_LABELS[job.status] ?? { label: job.status, tone: "neutral" as const };
  const other = role === "customer" ? job.cleaner_username : job.customer_username;
  const otherId = role === "customer" ? job.cleaner_id : job.customer_id;

  // A cleaner mid-job sees the next steps first, before the job details.
  const actionsFirst = role === "cleaner" && (job.status === "accepted" || job.status === "in_progress");
  // Errors from taking a job show right under the Take button, not at the bottom of the page.
  const takeError = role === "viewer" && job.status === "open";
  const actions = anon ? <LoginPrompt action="take or follow this job" /> : <Actions job={job} role={role} busy={busy} act={act} photos={photos} refresh={refresh} payoutsBlocked={payoutsBlocked} needsSetup={needsSetup} suspended={suspended} error={takeError ? error : null} />;
  return (
    <div className="space-y-6">
      {(role === "viewer" || role === "cleaner") && <DailyLimitNote compact />}
      {role === "viewer" && job.status === "open" && isFrozen(job.retake_at) && <RetakeNotice what="job" until={job.retake_at!} />}
      {actionsFirst && error && <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}
      {actionsFirst && actions}
      <Card className={`space-y-3 ${role === "customer" ? "!ring-2 !ring-amber-300/70" : ""}`}>
        {role === "customer" && (
          <p className="rounded-xl bg-amber-300/15 px-3 py-2 text-sm font-bold text-amber-200 ring-1 ring-inset ring-amber-300/40">
            This is your job.
          </p>
        )}
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-display text-2xl font-extrabold text-zinc-50">{job.title}</h1>
          <Badge variant={s.tone} className="shrink-0 whitespace-nowrap px-3 py-1 text-sm font-semibold ring-1 ring-inset ring-current/30">
            {s.tone === "pending" && <span aria-hidden className="size-2 animate-pulse rounded-full bg-current" />}
            {s.label}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <CategoryChip type={job.job_type} />
          <CategoryInfoButton type={job.job_type} className="-ml-1.5" />
          <Badge variant="info">{TIME_MODE_LABELS[job.time_mode]}</Badge>
          <SizeBadge size={job.size} />
          <HouseTag show={job.house_funded} />
        </div>
        {jobSize(job.size) && (
          <p className="text-xs text-zinc-400">
            <span className="font-semibold text-zinc-300">{jobSize(job.size)!.label} job.</span> {jobSize(job.size)!.description}
          </p>
        )}
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Info label="When" value={whenLabel(job) || "To be agreed"} />
          <Info
            label={role === "customer" ? "You pay" : role === "cleaner" ? "You receive" : "Pays"}
            value={usd(role === "customer" && job.total_cents ? job.total_cents : job.price_cents)}
            hint={role === "customer" && job.total_cents && job.total_cents !== job.price_cents ? `${usd(job.price_cents)} to the cleaner + ${usd(job.total_cents - job.price_cents)} service fee` : undefined}
          />
          <Info label="Location" value={job.address_label ?? "Shared once a cleaner is assigned"} />
          <Info label={role === "customer" ? "Cleaner" : "Customer"} value={other ?? "Not assigned yet"} />
          {job.duration_seconds != null && <Info label="Time on the job" value={durationLabel(job.duration_seconds)} />}
          {job.bags_ack_at && (
            <Info
              label="Bags"
              value={job.bags_count != null ? `${job.bags_count} bagged` : "All in the photo"}
              hint={job.bags_count != null ? "Cleaner confirmed all are in the photo" : undefined}
            />
          )}
          {job.bag_dropoff_ok && (
            <Info
              label="Bag drop-off"
              value={job.bag_dropoff_address ?? "Allowed"}
              hint={job.bag_dropoff_address ? job.bag_dropoff_note ?? undefined : "Address shared once a cleaner is assigned"}
            />
          )}
        </dl>
        {role === "customer" && job.total_cents != null && job.total_cents !== job.price_cents && <ServiceFeeInfo className="mt-2" />}
        {(participant || job.status === "open") && !["cancelled", "declined", "expired"].includes(job.status) && (
          <JobSiteCard job={job} navigate={participant} />
        )}
        {job.description && <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">{job.description}</p>}
        {job.listing_photos && job.listing_photos.length > 0 && (
          <ListingPhotos urls={job.listing_photos} />
        )}
        {participant && job.location_flagged && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            The cleaner&apos;s location did not match the job site, so our team will review this job.
          </p>
        )}
        {job.track_flagged && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            This job was finished without a recorded route, so our team will review it.
          </p>
        )}
        <p className="text-xs text-zinc-500">{HOLD_LABEL[job.hold_status] ?? job.hold_status}</p>
      </Card>

      {!actionsFirst && !takeError && error && <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}

      {(role === "cleaner" || role === "viewer" || role === "customer") &&
        ["completed", "confirmed", "released", "disputed"].includes(job.status) && (
          <JobRouteCard jobId={job.id} durationSeconds={job.duration_seconds} />
        )}

      {!actionsFirst && actions}

      {role === "customer" && job.status === "open" && (job.price_flag_count ?? 0) > 0 && (
        <PriceFlags job={job} busy={busy} act={act} />
      )}

      {participant && ["confirmed", "released"].includes(job.status) && !reviewed && (
        <ReviewForm
          jobId={job.id}
          who={other ?? "them"}
          onDone={() => {
            setReviewed(true);
          }}
        />
      )}

      {participant && (
        <Section title="Photos">
          <Photos photos={photos} job={job} role={role} refresh={refresh} />
        </Section>
      )}

      {participant && (
        <div id="messages" className="scroll-mt-20">
        <Section title="Messages" description="For this job only. Admins can read these messages.">
          <MessageRules role={role} />
          <Messages jobId={job.id} messages={messages} userId={userId} onSent={refresh} canSend={job.status !== "cancelled" && job.status !== "declined"} />
        </Section>
        </div>
      )}

      {participant && otherId && <ReportBlock userId={otherId} jobId={job.id} name={other} role={role === "customer" ? "cleaner" : "customer"} />}
    </div>
  );
}

function PriceFlags({ job, busy, act }: { job: Job; busy: string | null; act: (key: string, path: string, body?: unknown) => Promise<void> }) {
  const [price, setPrice] = useState(job.price_suggested_cents ? String(job.price_suggested_cents / 100) : "");
  const n = job.price_flag_count ?? 0;
  return (
    <Card className="space-y-3 border border-amber-500/30">
      <p className="text-sm font-bold text-amber-200">
        {n} {n === 1 ? "cleaner says" : "cleaners say"} this price is too low
      </p>
      {job.price_suggested_cents && <p className="text-sm text-zinc-300">Highest suggestion: {usd(job.price_suggested_cents)}</p>}
      {job.price_flag_notes && job.price_flag_notes.length > 0 && (
        <ul className="space-y-1 text-sm text-zinc-400">
          {job.price_flag_notes.map((t, i) => (
            <li key={i}>&ldquo;{t}&rdquo;</li>
          ))}
        </ul>
      )}
      <Field label="New price ($)" hint="Changing the price clears these flags.">
        <TextInput inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
      </Field>
      <Button className="w-full" disabled={!(Number(price) > 0)} loading={busy === "price"} onClick={() => act("price", `/jobs/${job.id}/price`, { price_cents: Math.round(Number(price) * 100) })}>
        Update price
      </Button>
    </Card>
  );
}

function SuspendedNotice() {
  return (
    <div role="alert" className="space-y-2 rounded-2xl bg-red-500/10 p-3 ring-2 ring-inset ring-red-400/60">
      <p className="text-sm font-bold text-red-200">Your cleaner profile is suspended</p>
      <p className="text-xs text-red-100/80">You cannot take jobs while it is suspended. See your profile for the strikes behind it and how to appeal.</p>
      <Link
        href="/earn/profile"
        className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-red-400 px-5 text-sm font-bold text-red-950 touch-manipulation active:scale-[0.97]"
      >
        View my profile
      </Link>
    </div>
  );
}

function PayoutsNeeded() {
  return (
    <div className="space-y-2 rounded-2xl bg-amber-400/10 p-3 ring-1 ring-inset ring-amber-400/40">
      <p className="text-sm font-bold text-amber-100">Set up payouts first</p>
      <p className="text-xs text-amber-100/70">We need your bank details through Stripe before you can take a job, so we can pay you.</p>
      <Link
        href="/earn/profile"
        className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-amber-400 px-5 text-sm font-bold text-amber-950 touch-manipulation active:scale-[0.97]"
      >
        Set up payouts
      </Link>
    </div>
  );
}

function Info({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{label}</dt>
      <dd className="break-words text-zinc-200">{value}</dd>
      {hint && <p className="text-[11px] text-zinc-500">{hint}</p>}
    </div>
  );
}

function Actions({
  job,
  role,
  busy,
  act,
  photos,
  refresh,
  payoutsBlocked,
  needsSetup,
  suspended,
  error,
}: {
  job: Job;
  role: "customer" | "cleaner" | "viewer";
  error?: string | null;
  busy: string | null;
  act: (key: string, path: string, body?: unknown) => Promise<void>;
  photos: Photo[];
  refresh: () => Promise<void>;
  payoutsBlocked: boolean;
  needsSetup: boolean;
  suspended: boolean;
}) {
  const [ack, setAck] = useState(false);
  const [price, setPrice] = useState("");
  const [msg, setMsg] = useState("");
  const [showFlag, setShowFlag] = useState(false);
  const [details, setDetails] = useState("");
  const [showDispute, setShowDispute] = useState(false);
  const [reason, setReason] = useState("");
  const base = `/jobs/${job.id}`;

  const safety = (
    <label className="flex items-start gap-3 text-sm text-zinc-200">
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-emerald-400" checked={ack} onChange={(e) => setAck(e.target.checked)} />
      <span>I understand the job and will check the site for hazards when I arrive. I will skip it if it is not safe.</span>
    </label>
  );

  // Cleaner receiving a direct request
  if (role === "cleaner" && job.status === "requested") {
    return (
      <Card className="space-y-3">
        <EarnLine job={job} />
        {suspended && <SuspendedNotice />}
        {payoutsBlocked && <PayoutsNeeded />}
        {safety}
        <div className="grid grid-cols-2 gap-2">
          <Button disabled={!ack || payoutsBlocked || suspended} loading={busy === "accept"} onClick={() => act("accept", `${base}/accept`, { safety_ack: ack })}>
            Accept
          </Button>
          <Button variant="secondary" loading={busy === "decline"} onClick={() => act("decline", `${base}/decline`)}>
            Decline
          </Button>
        </div>
      </Card>
    );
  }

  // Anyone else viewing an open board job can take it at the posted price, or flag the price as too low
  if (role === "viewer" && job.status === "open") {
    const frozen = isFrozen(job.retake_at);
    return (
      <Card className="space-y-3">
        <p className="text-sm font-bold text-zinc-100">Take this job for {usd(job.price_cents)}</p>
        <EarnLine job={job} />
        {suspended && <SuspendedNotice />}
        {payoutsBlocked && <PayoutsNeeded />}
        {safety}
        {job.arrive_deadline && (
          <div className="rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-100 ring-1 ring-inset ring-amber-400/30">
            <p className="font-bold text-amber-200">
              You must start by <LocalTime iso={job.arrive_deadline} />
            </p>
            <p className="mt-1">
              {job.starts_at || job.window_start
                ? `This job is scheduled, so your ${arriveLabel(job.arrive_minutes ?? 60)} to get there runs from its start time (${whenLabel(job)}), not from when you take it. You can arrive early. `
                : `You get ${arriveLabel(job.arrive_minutes ?? 60)} from taking it. `}If you have not started
              by then, the job goes back on the board, the customer is refunded and you get a strike.
            </p>
          </div>
        )}
        {needsSetup && !suspended && (
          <div className="rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-100 ring-1 ring-inset ring-amber-400/30">
            <p className="font-bold text-amber-200">Set up as a cleaner first</p>
            <p className="mt-1">You need a cleaner profile and a signed agreement before you can take jobs.</p>
            <Link href="/earn/profile" className="mt-2 inline-flex min-h-11 items-center font-bold text-amber-300 underline underline-offset-2">
              Set up now
            </Link>
          </div>
        )}
        <div className="rounded-2xl bg-sky-400/10 p-3 text-sm text-zinc-100 ring-1 ring-inset ring-sky-400/30">
          <p className="font-bold text-sky-300">Before you take it</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            <li>The exact address unlocks once you take it.</li>
            <li>You can only hold one job at a time.</li>
          </ul>
        </div>
        {frozen && <RetakeNotice what="job" until={job.retake_at!} />}
        <Button className="w-full" disabled={!ack || payoutsBlocked || needsSetup || suspended || frozen} loading={busy === "take"} onClick={() => act("take", `${base}/take`, { safety_ack: ack })}>
          Take this job
        </Button>
        {error && <p role="alert" className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}
        {job.price_flagged_by_me ? (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">You flagged this price as too low. The poster has been told.</p>
        ) : (
          <div className="border-t border-zinc-800 pt-3">
            <button
              type="button"
              onClick={() => setShowFlag((v) => !v)}
              className="min-h-11 text-sm font-semibold text-amber-300 touch-manipulation"
            >
              {showFlag ? "Cancel" : "Price too low?"}
            </button>
            {showFlag && (
              <div className="space-y-3 pt-1">
                <Field label="What would be fair? ($)" optional>
                  <TextInput inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
                </Field>
                <Field label="Note" optional>
                  <TextArea rows={2} value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={300} />
                </Field>
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={busy === "flag"}
                  onClick={() => act("flag", `${base}/price-flag`, { suggested_price_cents: Number(price) > 0 ? Math.round(Number(price) * 100) : null, note: msg || null })}
                >
                  Flag price as too low
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    );
  }

  if (role === "cleaner" && ["accepted", "in_progress", "completed", "confirmed", "released"].includes(job.status)) {
    return (
      <div className="space-y-3">
        <CleanerFlow job={job} photos={photos} refresh={refresh} />
        {(job.status === "accepted" || job.status === "in_progress") && <BackOutButton jobId={job.id} direct={job.origin === "direct"} strike={backOutIsStrike(job)} />}
      </div>
    );
  }

  if (role === "customer" && ["requested", "open"].includes(job.status)) {
    return (
      <Card className="space-y-3">
        <CancelRow busy={busy} act={act} base={base} reason={reason} setReason={setReason} />
      </Card>
    );
  }

  if (role === "customer" && job.status === "accepted") {
    return (
      <Card className="space-y-3">
        <p className="text-sm text-zinc-300">Your cleaner is booked. Payment is held until you confirm the finished work.</p>
        <CancelRow busy={busy} act={act} base={base} reason={reason} setReason={setReason} />
      </Card>
    );
  }

  if (role === "customer" && job.status === "completed") {
    return (
      <Card className="space-y-3">
        <p className="text-sm text-zinc-300">
          The cleaner marked this done. Check the photos, then confirm to release payment.
          {job.release_after ? ` It releases automatically on ${new Date(job.release_after).toLocaleDateString()} if there is no dispute.` : ""}
        </p>
        <Button className="w-full" loading={busy === "confirm"} onClick={() => act("confirm", `${base}/confirm`)}>
          Confirm and release payment
        </Button>
        {!showDispute ? (
          <Button variant="destructive" className="w-full" onClick={() => setShowDispute(true)}>
            Report a problem
          </Button>
        ) : (
          <div className="space-y-2">
            <TextArea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What went wrong?" />
            <Button
              variant="destructive"
              className="w-full"
              disabled={details.trim().length < 3}
              loading={busy === "dispute"}
              onClick={() => act("dispute", `${base}/dispute`, { details })}
            >
              Open a dispute (payment stays held)
            </Button>
          </div>
        )}
      </Card>
    );
  }

  if (job.status === "disputed") {
    return <Card className="text-sm text-zinc-300">This job is in dispute. Our team is reviewing the photos and messages. Payment stays held until it is resolved.</Card>;
  }

  return null;
}

/** What the cleaner takes home, so nobody accepts a job without knowing the number. */
function EarnLine({ job }: { job: Job }) {
  const net = job.cleaner_payout_cents ?? job.price_cents - job.platform_fee_cents;
  return (
    <p className="text-sm text-zinc-300">
      {job.fee_on_top
        ? `You receive the full ${usd(job.price_cents)}. The customer pays the service fee on top.`
        : `You receive ${usd(net)}.`}{" "}
      Paid to your bank through Stripe after the customer confirms.
    </p>
  );
}

function CancelRow({
  cleaner = false,
  busy,
  act,
  base,
  reason,
  setReason,
}: {
  cleaner?: boolean;
  busy: string | null;
  act: (key: string, path: string, body?: unknown) => Promise<void>;
  base: string;
  reason: string;
  setReason: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline">
        {cleaner ? "Back out of this job" : "Cancel this job"}
      </button>
    );
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-400">
        {cleaner && "The job goes back on the board for someone else. "}You can cancel until the work starts. If the customer&apos;s card was charged, it is refunded in full, and the other
        person is told right away. Once work has started, open a dispute instead.
      </p>
      <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
      <Button variant="destructive" className="w-full" loading={busy === "cancel"} onClick={() => act("cancel", `${base}/cancel`, { reason: reason || null })}>
        {cleaner ? "Confirm: back out" : "Confirm cancel"}
      </Button>
    </div>
  );
}

function ListingPhotos({ urls }: { urls: string[] }) {
  const { open, viewer } = usePhotoViewer(urls);
  return (
    <>
      <ul className="grid grid-cols-4 gap-2">
        {urls.map((u, i) => (
          <li key={u} className="overflow-hidden rounded-lg bg-zinc-900">
            <button type="button" onClick={() => open(i)} aria-label="Enlarge photo" className="block w-full touch-manipulation">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="The site, from the customer" className="aspect-square w-full object-cover" />
            </button>
          </li>
        ))}
      </ul>
      {viewer}
    </>
  );
}

function Photos({ photos, job, role, refresh }: { photos: Photo[]; job: Job; role: "customer" | "cleaner" | "viewer"; refresh: () => Promise<void> }) {
  const others = photos.filter((p) => p.kind !== "before" && p.kind !== "after");
  const { open, viewer } = usePhotoViewer(others.map((p) => p.url));
  const canEdit = role === "cleaner" && ["in_progress", "completed", "disputed"].includes(job.status);
  if (photos.length === 0) return <p className="text-sm text-zinc-500">No photos yet.</p>;
  return (
    <div className="space-y-4">
      <PhotoGallery
        photos={photos}
        canEdit={canEdit}
        addHint={job.status === "in_progress" ? undefined : "If the poster or an admin asks for more photos, add them here. They are marked as added later."}
        onAdd={async (kind, file) => {
          const url = await uploadToR2(file, "marketplace");
          await mk(`/jobs/${job.id}/photos`, { method: "POST", body: { kind, url } });
          await refresh();
        }}
        onRemove={async (id) => {
          await mk(`/jobs/${job.id}/photos/${id}`, { method: "DELETE" });
          await refresh();
        }}
      />
      {others.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {others.map((p, i) => (
            <li key={p.id} className="relative overflow-hidden rounded-xl bg-zinc-900">
              <button type="button" onClick={() => open(i)} aria-label="Enlarge photo" className="block w-full touch-manipulation">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={`${p.kind} photo`} className="aspect-square w-full object-cover" />
              </button>
              <span className="pointer-events-none absolute bottom-1 left-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold capitalize text-zinc-100">{p.kind}</span>
            </li>
          ))}
        </ul>
      )}
      {viewer}
    </div>
  );
}

function MessageRules({ role }: { role: "customer" | "cleaner" | "viewer" }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-sky-300 touch-manipulation"
      >
        {open ? "Hide what this is for" : "What is this for?"}
      </button>
      {open && (
        <div className="rounded-2xl bg-sky-400/10 p-3 text-sm text-zinc-100 ring-1 ring-inset ring-sky-400/30">
          <p>Sorting out the details of this job with the {role === "customer" ? "cleaner" : "customer"}:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>Where to go, access, parking, where the bags or tools are</li>
            <li>Timing, running late, or what you found on site</li>
            <li>Questions about the work or the photos</li>
          </ul>
          <p className="mt-2 text-zinc-300">
            Not allowed: phone numbers, emails, links, taking payment outside the app, or anything abusive. Those messages are blocked or
            flagged for review, and repeated problems can get an account suspended. For an emergency, call local emergency services.
          </p>
        </div>
      )}
    </div>
  );
}

function Messages({ jobId, messages, userId, onSent, canSend }: { jobId: string; messages: Message[]; userId: string; onSent: () => Promise<void>; canSend: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function send() {
    setBusy(true);
    setErr(null);
    try {
      await mk(`/jobs/${jobId}/messages`, { method: "POST", body: { body: text } });
      setText("");
      await onSent();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {messages.length === 0 ? (
        <p className="text-sm text-zinc-500">No messages yet.</p>
      ) : (
        <ul className="space-y-2">
          {messages.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${m.sender_id === userId ? "ml-auto bg-emerald-500/15 text-emerald-100" : "bg-zinc-800 text-zinc-200"}`}>
              {m.sender_id !== userId && <p className="text-[11px] font-semibold text-zinc-500">{m.username}</p>}
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ul>
      )}
      {canSend && (
        <div className="flex gap-2">
          <TextInput value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" maxLength={2000} />
          <Button disabled={!text.trim()} loading={busy} onClick={send}>
            Send
          </Button>
        </div>
      )}
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

function ReviewForm({ jobId, who, onDone }: { jobId: string; who: string; onDone: () => void }) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      await mk(`/jobs/${jobId}/review`, { method: "POST", body: { rating, comment: comment || null } });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Card className="space-y-3">
      <p className="font-bold text-zinc-100">How was it with {who}?</p>
      <div className="flex gap-1" role="radiogroup" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            onClick={() => setRating(n)}
            className={`h-11 w-11 text-3xl leading-none touch-manipulation ${n <= rating ? "text-amber-400" : "text-zinc-700"}`}
          >
            ★
          </button>
        ))}
      </div>
      <p className="text-xs text-zinc-400">{["Poor", "Fair", "Good", "Very good", "Excellent"][rating - 1]}</p>
      <TextArea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional comment" maxLength={1000} />
      {err && <p className="text-xs text-red-400">{err}</p>}
      <Button className="w-full" loading={busy} onClick={submit}>
        Submit review
      </Button>
    </Card>
  );
}
