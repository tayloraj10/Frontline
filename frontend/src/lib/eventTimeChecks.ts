/**
 * Sanity checks for cleanup event times. These are warnings, never blockers: unusual
 * schedules are sometimes real, so the organizer gets to decide.
 * All clock-time checks use the viewer's local time zone, matching how times are displayed.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const MAX_TYPICAL_DURATION_MS = 6 * HOUR_MS;
const MIN_TYPICAL_DURATION_MS = 30 * MINUTE_MS;
/** Starts at or after this hour, or before EARLIEST_TYPICAL_HOUR, look like an AM/PM mix-up. */
const LATEST_TYPICAL_HOUR = 22;
const EARLIEST_TYPICAL_HOUR = 5;
/** Grace period so an event created as it kicks off is not called "in the past". */
const PAST_GRACE_MS = HOUR_MS;
const FAR_FUTURE_MS = 365 * 24 * HOUR_MS;
const QUARTER_HOUR_MS = 15 * MINUTE_MS;

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatDuration(ms: number): string {
  const totalMinutes = Math.round(ms / MINUTE_MS);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  return [
    days ? `${days} day${days === 1 ? "" : "s"}` : null,
    hours ? `${hours} hr` : null,
    minutes ? `${minutes} min` : null,
  ].filter(Boolean).join(" ");
}

/**
 * `start` and `end` accept ISO strings or datetime-local values.
 * `flagPast` is for forms only; a finished event being in the past is expected.
 * `flagOddMinutes` is for event creation only.
 */
export function getEventTimeWarnings(
  start: string | null,
  end: string | null,
  {
    flagPast = false,
    flagOddMinutes = false,
    now = Date.now(),
  }: { flagPast?: boolean; flagOddMinutes?: boolean; now?: number } = {},
): string[] {
  if (!start) return [];
  const startDate = new Date(start);
  const startMs = startDate.getTime();
  if (Number.isNaN(startMs)) return [];

  const warnings: string[] = [];

  if (flagPast && startMs < now - PAST_GRACE_MS) {
    warnings.push("The start time is in the past. Check the date.");
  }
  if (startMs > now + FAR_FUTURE_MS) {
    warnings.push("The start date is more than a year away. Check the year.");
  }

  const hour = startDate.getHours();
  if (hour >= LATEST_TYPICAL_HOUR || hour < EARLIEST_TYPICAL_HOUR) {
    warnings.push(`The event starts at ${formatTime(startDate)}, in the middle of the night. Check AM/PM.`);
  }

  const endMs = end ? new Date(end).getTime() : NaN;
  if (!Number.isNaN(endMs)) {
    const duration = endMs - startMs;
    if (duration <= 0) {
      warnings.push("The end time is not after the start time.");
    } else if (duration > MAX_TYPICAL_DURATION_MS) {
      warnings.push(`The event runs for ${formatDuration(duration)}. Check the end date and AM/PM.`);
    } else if (duration < MIN_TYPICAL_DURATION_MS) {
      warnings.push(`The event only runs for ${formatDuration(duration)}. Check the end time.`);
    }
  }

  if (flagOddMinutes) {
    for (const [verb, ms] of [["starts", startMs], ["ends", endMs]] as const) {
      // Every time zone offset is a multiple of 15 minutes, so epoch math is safe here.
      if (Number.isNaN(ms) || ms % QUARTER_HOUR_MS === 0) continue;
      const nearest = new Date(Math.round(ms / QUARTER_HOUR_MS) * QUARTER_HOUR_MS);
      warnings.push(`The event ${verb} at ${formatTime(new Date(ms))}. Did you mean ${formatTime(nearest)}?`);
    }
  }

  return warnings;
}
