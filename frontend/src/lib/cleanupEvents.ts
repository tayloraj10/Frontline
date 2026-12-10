import { uploadEventImage } from "@/lib/events";
import { uploadToR2 } from "@/lib/uploadToR2";
import type { RouteLineString } from "@/lib/cleanupRoutes";
import type { PayoutRule } from "@/app/earn/SponsoredSites";
import type { PlannedRoute } from "@/lib/plannedRoutes";

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api${path}`);
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

export type FlaggablePhoto = {
  url: string;
  content_type: "cleanup_log_photo" | "cleanup_event_photo";
  content_id: string;
};

export type CleanupEventRsvp = {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  is_plus?: boolean;
  status: "going" | "maybe" | "cancelled";
  checked_in_at: string | null;
  is_organizer: boolean;
  small_bags: number;
  large_bags: number;
  pounds: number;
  points: number;
  checkin_points: number;
  team_total_points: number;
  photos: FlaggablePhoto[];
  is_late: boolean;
  has_individual_contribution: boolean;
  planned_route_id?: string | null;
  /** A rebalance leaves them on their route. */
  route_locked?: boolean;
};

export type CleanupEventCohostGroup = {
  group_id: string;
  group_name: string;
  group_slug: string;
  group_logo_url: string | null;
};

export type CleanupEventDetailData = {
  id: string;
  campaign_id: string;
  campaign_slug: string;
  title: string;
  description: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  status: string;
  image_url: string | null;
  lat: number;
  lng: number;
  address_line1: string | null;
  meetup_details?: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  route: RouteLineString | null;
  route_buffer: GeoJSON.Polygon | null;
  planned_routes?: PlannedRoute[];
  route_assignment_mode?: "self" | "auto";
  group_id: string;
  group_name: string;
  group_slug: string;
  group_logo_url: string | null;
  cohost_groups: CleanupEventCohostGroup[];
  join_code: string | null;
  is_organizer: boolean;
  rsvps: CleanupEventRsvp[];
  viewer_rsvp: CleanupEventRsvp | null;
  max_attendees: number | null;
  going_count: number;
  is_full: boolean;
  total_small_bags: number;
  total_large_bags: number;
  total_pounds: number;
  team_total_base_value: number;
  volume_bonus_tiers: number;
  volume_bonus_multiplier: number;
  volume_bonus_tier_points: number;
  volume_bonus_applied: boolean;
  reports_cleared_count: number;
  report_clear_bonus_value: number;
  attendee_route_count: number;
  photos: FlaggablePhoto[];
  external_link: string | null;
  check_in_window_start: string | null;
  check_in_window_end: string | null;
  check_in_radius_meters: number;
  logging_mode: "organizer_total" | "individual";
  event_offers: CleanupEventOffer[];
  event_offer_redemption_open: boolean;
  /** Sponsored area attached to this event (payments v2); null when none. */
  sponsored: {
    area_name: string | null;
    message: string | null;
    payout_rule: PayoutRule;
    pending_cents: number;
    paid_cents: number;
    has_allocation: boolean;
  } | null;
};

export type CleanupEventOffer = {
  id: string;
  title: string;
  description: string | null;
  business_name: string;
  business_slug: string;
  max_redemptions: number | null;
  redeemed_count: number;
  location_id: string | null;
  locations: CleanupEventOfferLocation[];
};

export type CleanupEventOfferLocation = {
  id: string;
  label: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  lat: number;
  lng: number;
};

export type GroupCleanupEventListItem = {
  id: string;
  title: string;
  description: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  status: string;
  image_url: string | null;
  lat: number;
  lng: number;
  max_attendees: number | null;
  going_count: number;
  is_past: boolean;
  is_ongoing: boolean;
  is_cohosted: boolean;
};

export async function listGroupCleanupEvents(groupId: string): Promise<GroupCleanupEventListItem[]> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/group/${groupId}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<GroupCleanupEventListItem[]>;
}

export async function getCleanupEvent(cleanupId: string, viewerUserId?: string | null): Promise<CleanupEventDetailData> {
  const qs = viewerUserId ? `?viewer_user_id=${viewerUserId}` : "";
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/${cleanupId}${qs}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<CleanupEventDetailData>;
}

async function patchJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

export { uploadEventImage };

export type CreatedCleanupEvent = {
  id: string;
  join_code: string;
  geo_unit_id: string | null;
};

export async function createCleanupEvent({
  campaignId,
  groupId,
  organizerUserId,
  title,
  description,
  imageFile,
  scheduledStart,
  scheduledEnd,
  latitude,
  longitude,
  addressLine1,
  meetupDetails,
  city,
  state,
  postalCode,
  country,
  maxAttendees,
  externalLink,
  route,
  cohostGroupIds,
  loggingMode = "organizer_total",
  sponsorshipId,
}: {
  campaignId: string;
  groupId: string;
  organizerUserId: string;
  title: string;
  description: string;
  imageFile: File | null;
  scheduledStart: string;
  scheduledEnd: string | null;
  latitude: number;
  longitude: number;
  addressLine1?: string | null;
  meetupDetails?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  maxAttendees?: number | null;
  externalLink?: string | null;
  route?: RouteLineString | null;
  cohostGroupIds?: string[];
  loggingMode?: "organizer_total" | "individual";
  sponsorshipId?: string | null;
}): Promise<CreatedCleanupEvent> {
  let imageUrl: string | null = null;
  if (imageFile) imageUrl = await uploadEventImage(imageFile);

  return postJson<CreatedCleanupEvent>("/cleanup-events", {
    campaign_id: campaignId,
    group_id: groupId,
    organizer_user_id: organizerUserId,
    title: title.trim(),
    description: description.trim() || null,
    scheduled_start: scheduledStart,
    scheduled_end: scheduledEnd,
    latitude,
    longitude,
    address_line1: addressLine1?.trim() || null,
    meetup_details: meetupDetails?.trim() || null,
    city: city?.trim() || null,
    state: state?.trim() || null,
    postal_code: postalCode?.trim() || null,
    country: country?.trim() || null,
    image_url: imageUrl,
    max_attendees: maxAttendees ?? null,
    external_link: externalLink?.trim() || null,
    route: route ?? null,
    cohost_group_ids: cohostGroupIds ?? [],
    logging_mode: loggingMode,
    sponsorship_id: sponsorshipId ?? null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
}

export async function updateCleanupEvent({
  cleanupId,
  organizerUserId,
  title,
  description,
  imageFile,
  scheduledStart,
  scheduledEnd,
  latitude,
  longitude,
  addressLine1,
  meetupDetails,
  city,
  state,
  postalCode,
  country,
  status,
  maxAttendees,
  externalLink,
  route,
  clearRoute,
  cohostGroupIds,
  loggingMode,
}: {
  cleanupId: string;
  organizerUserId: string;
  title?: string;
  description?: string;
  imageFile?: File | null;
  scheduledStart?: string;
  scheduledEnd?: string | null;
  latitude?: number;
  longitude?: number;
  addressLine1?: string | null;
  meetupDetails?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  status?: string;
  maxAttendees?: number | null;
  externalLink?: string | null;
  route?: RouteLineString | null;
  clearRoute?: boolean;
  cohostGroupIds?: string[];
  loggingMode?: "organizer_total" | "individual";
}): Promise<{ id: string; updated: boolean }> {
  let imageUrl: string | undefined;
  if (imageFile) imageUrl = await uploadEventImage(imageFile);

  return patchJson(`/cleanup-events/${cleanupId}`, {
    organizer_user_id: organizerUserId,
    title: title?.trim(),
    description: description?.trim() || undefined,
    scheduled_start: scheduledStart,
    scheduled_end: scheduledEnd,
    latitude,
    longitude,
    address_line1: addressLine1 === undefined ? undefined : addressLine1?.trim() || null,
    meetup_details: meetupDetails === undefined ? undefined : meetupDetails?.trim() || null,
    city: city === undefined ? undefined : city?.trim() || null,
    state: state === undefined ? undefined : state?.trim() || null,
    postal_code: postalCode === undefined ? undefined : postalCode?.trim() || null,
    country: country === undefined ? undefined : country?.trim() || null,
    image_url: imageUrl,
    status,
    max_attendees: maxAttendees,
    external_link: externalLink,
    route: route ?? null,
    clear_route: clearRoute ?? false,
    cohost_group_ids: cohostGroupIds,
    logging_mode: loggingMode,
  });
}

export async function rsvpToCleanupEvent({
  cleanupId,
  userId,
  status = "going",
}: {
  cleanupId: string;
  userId: string;
  status?: "going" | "maybe" | "cancelled";
}): Promise<{ id: string; status: string; checked_in_at: string | null }> {
  return postJson(`/cleanup-events/${cleanupId}/rsvp`, { user_id: userId, status });
}

export async function checkInToCleanupEvent({
  cleanupId,
  userId,
  joinCode,
  latitude,
  longitude,
}: {
  cleanupId: string;
  userId: string;
  joinCode?: string;
  latitude?: number;
  longitude?: number;
}): Promise<{ id: string; checked_in_at: string; points_awarded: number; first_checkin_bonus: boolean }> {
  return postJson(`/cleanup-events/${cleanupId}/check-in`, {
    user_id: userId,
    join_code: joinCode,
    latitude,
    longitude,
  });
}

// Preview-only: whether this user would still earn the new-user first-check-in bonus
// (migration 097_first_action_bonus_points.sql), so the UI can advertise it before they
// check in. The authoritative check happens again server-side in checkInToCleanupEvent.
export async function getFirstCheckinBonusEligibility(
  userId: string,
): Promise<{ eligible: boolean; extraValue: number }> {
  const data = await getJson<{
    first_checkin_bonus_eligible: boolean;
    first_checkin_bonus_extra_value: number;
  }>(`/contributions/first-action-bonus-eligibility?user_id=${userId}`);
  return { eligible: data.first_checkin_bonus_eligible, extraValue: data.first_checkin_bonus_extra_value };
}

export async function organizerCheckInAttendee({
  cleanupId,
  organizerUserId,
  attendeeUserId,
}: {
  cleanupId: string;
  organizerUserId: string;
  attendeeUserId: string;
}): Promise<{ id: string; checked_in_at: string; points_awarded: number; first_checkin_bonus: boolean }> {
  return postJson(`/cleanup-events/${cleanupId}/organizer-check-in`, {
    organizer_user_id: organizerUserId,
    attendee_user_id: attendeeUserId,
  });
}

export async function logForAttendee({
  cleanupId,
  organizerUserId,
  attendeeUserId,
  smallBags,
  largeBags,
  pounds,
  scoringMethod = "bags",
  photoUrls,
}: {
  cleanupId: string;
  organizerUserId: string;
  attendeeUserId: string;
  smallBags?: number;
  largeBags?: number;
  pounds?: number;
  scoringMethod?: "bags" | "pounds";
  photoUrls?: string[];
}): Promise<{ contribution_id: string; value: number }> {
  return postJson(`/cleanup-events/${cleanupId}/log-for-attendee`, {
    organizer_user_id: organizerUserId,
    attendee_user_id: attendeeUserId,
    small_bags: smallBags,
    large_bags: largeBags,
    pounds,
    scoring_method: scoringMethod,
    photo_urls: photoUrls,
  });
}

export async function logTeamTotal({
  cleanupId,
  organizerUserId,
  smallBags,
  largeBags,
  pounds,
  photoUrls,
  attendeePool = "checked_in",
  scoringMethod = "bags",
  overrides,
  alsoCheckIn = false,
  clearNearbyReports = false,
}: {
  cleanupId: string;
  organizerUserId: string;
  smallBags?: number;
  largeBags?: number;
  pounds?: number;
  photoUrls?: string[];
  attendeePool?: "checked_in" | "going";
  scoringMethod?: "bags" | "pounds";
  overrides?: Record<string, number>;
  alsoCheckIn?: boolean;
  clearNearbyReports?: boolean;
}): Promise<{
  credited_count: number;
  total_value: number;
  per_attendee_value: number;
  newly_checked_in_count: number;
  volume_bonus_tiers: number;
  volume_bonus_multiplier: number;
  reports_newly_cleared_count: number;
  reports_cleared_count: number;
  report_clear_bonus_value: number;
}> {
  return postJson(`/cleanup-events/${cleanupId}/log-team-total`, {
    organizer_user_id: organizerUserId,
    small_bags: smallBags,
    large_bags: largeBags,
    pounds,
    photo_urls: photoUrls,
    attendee_pool: attendeePool,
    scoring_method: scoringMethod,
    overrides,
    also_check_in: alsoCheckIn,
    clear_nearby_reports: clearNearbyReports,
  });
}

export type TeamTotalLogEntry = {
  id: string;
  organizer_user_id: string | null;
  organizer_name: string;
  scoring_method: "bags" | "pounds";
  small_bags: number | null;
  large_bags: number | null;
  pounds: number | null;
  total_value: number;
  credited_count: number;
  created_at: string;
};

export async function getTeamTotalLogs(cleanupId: string): Promise<TeamTotalLogEntry[]> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/${cleanupId}/team-total-logs`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<TeamTotalLogEntry[]>;
}

export async function promoteOrganizer({
  cleanupId,
  organizerUserId,
  targetUserId,
}: {
  cleanupId: string;
  organizerUserId: string;
  targetUserId: string;
}): Promise<{ user_id: string; is_organizer: boolean }> {
  return postJson(`/cleanup-events/${cleanupId}/organizers`, {
    organizer_user_id: organizerUserId,
    target_user_id: targetUserId,
  });
}

export async function uploadEventPhoto(file: File): Promise<string> {
  return uploadToR2(file);
}

export async function addEventPhotos({
  cleanupId,
  userId,
  photoUrls,
}: {
  cleanupId: string;
  userId: string;
  photoUrls: string[];
}): Promise<{ added: number }> {
  return postJson(`/cleanup-events/${cleanupId}/photos`, {
    user_id: userId,
    photo_urls: photoUrls,
  });
}

export async function demoteOrganizer({
  cleanupId,
  organizerUserId,
  targetUserId,
}: {
  cleanupId: string;
  organizerUserId: string;
  targetUserId: string;
}): Promise<{ user_id: string; is_organizer: boolean }> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/${cleanupId}/organizers/${targetUserId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ organizer_user_id: organizerUserId, target_user_id: targetUserId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export type AttendeeReminderPreview = {
  subject: string;
  html: string;
  recipient_count: number;
};

export async function previewAttendeeReminder({
  cleanupId,
  organizerUserId,
  message,
}: {
  cleanupId: string;
  organizerUserId: string;
  message?: string;
}): Promise<AttendeeReminderPreview> {
  return postJson(`/cleanup-events/${cleanupId}/attendee-reminder/preview`, {
    organizer_user_id: organizerUserId,
    message: message || null,
  });
}

export async function sendAttendeeReminder({
  cleanupId,
  organizerUserId,
  message,
}: {
  cleanupId: string;
  organizerUserId: string;
  message?: string;
}): Promise<{ sent: boolean; recipient_count: number; reason?: string }> {
  return postJson(`/cleanup-events/${cleanupId}/attendee-reminder/send`, {
    organizer_user_id: organizerUserId,
    message: message || null,
  });
}

export type NearbyReport = {
  id: string;
  severity: "low" | "medium" | "high";
  reported_at: string;
  photo_url: string | null;
  latitude: number;
  longitude: number;
  distance_m: number;
};

export type EventAttendeeRoute = {
  id: string;
  route: RouteLineString;
  route_photos: { url: string; lat: number; lng: number; taken_at?: string | null }[];
  route_distance_meters: number | null;
  metrics_small_bags: number | null;
  metrics_large_bags: number | null;
  metrics_pounds: number | null;
  image_urls: string[];
  created_at: string | null;
  submitted_by: {
    user_id: string | null;
    username: string | null;
    display_name: string | null;
    avatar_url: string | null;
  };
};

export async function getEventAttendeeRoutes(cleanupId: string): Promise<EventAttendeeRoute[]> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/${cleanupId}/routes`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<EventAttendeeRoute[]>;
}

export async function getNearbyReports({
  cleanupId,
  organizerUserId,
}: {
  cleanupId: string;
  organizerUserId: string;
}): Promise<{ reports: NearbyReport[] }> {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/cleanup-events/${cleanupId}/nearby-reports?organizer_user_id=${encodeURIComponent(organizerUserId)}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
