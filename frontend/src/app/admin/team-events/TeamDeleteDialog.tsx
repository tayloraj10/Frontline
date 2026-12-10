"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import BodyPortal from "@/components/ui/BodyPortal";
import { deleteTeamEventTeam, getTeamUsage, type TeamUsage } from "@/lib/teamEvents";
import { extractErrorMessage } from "./teamDrafts";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const cancelCls =
  "min-h-11 flex-1 touch-manipulation rounded-xl border border-zinc-700 text-sm font-medium text-zinc-300 hover:bg-zinc-800 active:scale-[0.97] disabled:opacity-40";
const dangerCls =
  "min-h-11 flex-1 touch-manipulation rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-500 active:scale-[0.97] disabled:opacity-40";
const keepCls =
  "min-h-11 w-full touch-manipulation rounded-xl bg-emerald-400 text-sm font-semibold text-emerald-950 hover:bg-emerald-300 active:scale-[0.97]";

/**
 * Deletes a saved team. An unused team takes one confirm. A team with members or submissions is
 * protected, and overriding that takes three deliberate steps.
 */
export default function TeamDeleteDialog({
  teamEventId,
  teamId,
  teamName,
  requestingUserId,
  canOverride,
  onClose,
  onDeleted,
}: {
  teamEventId: string;
  teamId: string;
  /** The name as saved, which is what the override asks to be typed. */
  teamName: string;
  requestingUserId: string;
  canOverride: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [usage, setUsage] = useState<TeamUsage | null>(null);
  const [step, setStep] = useState<"protected" | "consequences" | "confirm">("protected");
  const [understood, setUnderstood] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getTeamUsage(teamEventId, teamId, requestingUserId)
      .then(setUsage)
      .catch((err) => setError(extractErrorMessage(err, "Could not check this team")));
  }, [teamEventId, teamId, requestingUserId]);

  const inUse = !!usage && usage.participants + usage.groups + usage.submissions > 0;

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteTeamEventTeam({
        teamEventId,
        teamId,
        requestingUserId,
        confirmName: inUse ? typed : undefined,
      });
      onDeleted();
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to delete team"));
      setDeleting(false);
    }
  };

  return (
    <BodyPortal>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4 py-8 backdrop-blur-sm"
        onClick={deleting ? undefined : onClose}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 400, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full w-full max-w-sm overflow-y-auto rounded-[20px] bg-zinc-900 p-5 shadow-elevation-4 ring-1 ring-inset ring-white/5"
        >
          {!usage ? (
            <>
              <h2 className="text-base font-bold text-zinc-100">Delete {teamName}?</h2>
              <p className={`mt-2 text-sm ${error ? "text-red-400" : "text-zinc-400"}`}>
                {error ?? "Checking what this team has..."}
              </p>
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={onClose} className={cancelCls}>
                  Cancel
                </button>
              </div>
            </>
          ) : !inUse ? (
            <>
              <h2 className="text-base font-bold text-zinc-100">Delete {teamName}?</h2>
              <p className="mt-2 text-sm text-zinc-400">
                Nobody has joined it and it has no submissions. This happens right away.
              </p>
              {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={onClose} disabled={deleting} className={cancelCls}>
                  Cancel
                </button>
                <button type="button" onClick={remove} disabled={deleting} className={dangerCls}>
                  {deleting ? "Deleting..." : "Delete team"}
                </button>
              </div>
            </>
          ) : step === "protected" ? (
            <>
              <h2 className="text-base font-bold text-zinc-100">{teamName} is in use</h2>
              <p className="mt-2 text-sm text-zinc-400">
                It has {count(usage.participants, "participant")}, {count(usage.groups, "group")} and{" "}
                {count(usage.submissions, "submission")}, so it is protected from deletion. Renaming it keeps all of
                that in place.
              </p>
              <button type="button" onClick={onClose} className={`${keepCls} mt-4`}>
                Keep team
              </button>
              {canOverride && (
                <button
                  type="button"
                  onClick={() => setStep("consequences")}
                  className="mt-2 min-h-9 w-full touch-manipulation text-xs text-zinc-500 underline hover:text-zinc-300"
                >
                  Delete anyway
                </button>
              )}
            </>
          ) : step === "consequences" ? (
            <>
              <h2 className="text-base font-bold text-zinc-100">What deleting {teamName} does</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-400">
                <li>
                  {count(usage.participants, "participant")} and {count(usage.groups, "group")} are removed from the
                  event and would have to join another team.
                </li>
                <li>
                  {count(usage.submissions, "submission")} stay logged but no longer belong to any team, so those points
                  drop out of the standings.
                </li>
                <li>This cannot be undone.</li>
              </ul>
              <label className="mt-3 flex items-start gap-2.5 text-sm text-zinc-300">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-red-600"
                  checked={understood}
                  onChange={(e) => setUnderstood(e.target.checked)}
                />
                I understand
              </label>
              <button type="button" onClick={onClose} className={`${keepCls} mt-4`}>
                Keep team
              </button>
              <button
                type="button"
                onClick={() => setStep("confirm")}
                disabled={!understood}
                className="mt-2 min-h-9 w-full touch-manipulation text-xs text-zinc-500 underline hover:text-zinc-300 disabled:opacity-40"
              >
                Continue to delete
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (typed === teamName && !deleting) remove();
              }}
            >
              <h2 className="text-base font-bold text-zinc-100">Type the team name to delete it</h2>
              <p className="mt-2 text-sm text-zinc-400">
                Enter <span className="font-semibold text-zinc-200">{teamName}</span> exactly.
              </p>
              <input
                className="mt-3 min-h-11 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 focus:border-red-600 focus:outline-none"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                aria-label="Team name"
                autoComplete="off"
              />
              {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={onClose} disabled={deleting} className={cancelCls}>
                  Keep team
                </button>
                <button type="submit" disabled={typed !== teamName || deleting} className={dangerCls}>
                  {deleting ? "Deleting..." : "Delete team"}
                </button>
              </div>
            </form>
          )}
        </motion.div>
      </div>
    </BodyPortal>
  );
}
