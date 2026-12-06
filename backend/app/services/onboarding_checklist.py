"""Trash War onboarding checklist: item registry plus derived completion and availability.

See dev-docs/onboarding-checklist-scoping-2026-11-28.md. Nothing here is stored:
"done" and "unavailable" are computed from existing tables on every read.
"""

from dataclasses import dataclass
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.game_settings import get_game_settings

CAMPAIGN_SLUG = "trash-war"
_MAP = f"/campaigns/{CAMPAIGN_SLUG}"
ZIP_GOAL = 3
STREAK_GOAL_WEEKS = 2
PROFILE_FIELDS = 6  # photo, display name, bio, area, reasons, causes


@dataclass(frozen=True)
class Item:
    key: str
    tier: int
    title: str
    hint: str
    href: str
    # Set when the Trash War map can perform the task in place, without navigating.
    action: str | None
    # Index into the Trash War walkthrough (frontend/src/walkthroughs/trashWar).
    walkthrough_step: int
    unavailable_reason: str | None = None


ITEMS: tuple[Item, ...] = (
    Item("log_cleanup", 1, "Log your first cleanup", "Add what you picked up on the map.",
         f"{_MAP}?action=log", "log", 1),
    Item("report_trash", 1, "Report trash", "Flag a spot that needs cleaning.",
         f"{_MAP}?action=report", "report", 2),
    Item("complete_profile", 1, "Fill out your profile", "Add a photo, display name, bio, your area, why you are here and the causes you care about.",
         "/settings/profile?guide=complete_profile", None, 11),
    Item("join_group", 2, "Join a group", "Your points count toward its total too.",
         "/groups?guide=join_group", None, 10),
    Item("group_event", 2, "Go to a group cleanup event", "Check in when you get there. An RSVP alone does not count.",
         "/groups?guide=group_event", None, 3,
         "No events coming up. Host one or check back."),
    Item("log_route", 2, "Log a route cleanup", "Draw or track the stretch you cleaned instead of one pin.",
         f"{_MAP}?action=route", "route", 8),
    Item("claim_in_time", 3, "Beat the clock on a claim", "Claim a report, clean it and log it before time runs out.",
         f"{_MAP}?action=claim", "claim", 7,
         "No open reports right now. Check back soon."),
    Item("clean_zips", 3, f"Clean in {ZIP_GOAL} zip codes",
         "Log cleanups in different zip codes. Turn on Zip codes in the Layers menu to see them.",
         f"{_MAP}?action=zips", "zips", 9),
    # href is filled in per user: it points at their own profile streak card.
    Item("week_streak", 3, f"Build a {STREAK_GOAL_WEEKS} week streak",
         "Clean up 2 weeks in a row. The longest streak is the Streak freak on the leaderboard.",
         "/leaderboard", None, 10),
    Item("redeem_reward", 3, "Redeem a reward", "Spend your points at a partner business.",
         "/partners?guide=redeem_reward", None, 4,
         "No rewards are being offered yet."),
)

ITEMS_BY_KEY = {item.key: item for item in ITEMS}

# One round trip for every derived flag.
_FLAGS_SQL = text("""
WITH tw AS (SELECT id FROM campaigns WHERE slug = :slug)
SELECT
  EXISTS(
    SELECT 1 FROM contributions c, tw
    WHERE c.campaign_id = tw.id AND c.user_id = :uid AND c.review_status IS DISTINCT FROM 'flagged'
  ) AS done_log_cleanup,
  EXISTS(
    SELECT 1 FROM problem_reports p, tw
    WHERE p.campaign_id = tw.id AND p.submitted_by_user_id = :uid AND p.status <> 'flagged'
  ) AS done_report_trash,
  EXISTS(SELECT 1 FROM group_members WHERE user_id = :uid) AS done_join_group,
  EXISTS(
    SELECT 1 FROM contributions c JOIN cleanups cl ON cl.id = c.cleanup_id, tw
    WHERE c.campaign_id = tw.id AND c.user_id = :uid AND cl.route IS NOT NULL
      AND c.review_status IS DISTINCT FROM 'flagged'
  ) AS done_log_route,
  -- Event check-ins store no zip, and a route counts only for the one zip picked.
  (
    SELECT COUNT(DISTINCT c.geo_unit_id)
    FROM contributions c JOIN geo_units g ON g.id = c.geo_unit_id, tw
    WHERE c.campaign_id = tw.id AND c.user_id = :uid AND c.contribution_type = 'cleanup'
      AND c.review_status IS DISTINCT FROM 'flagged' AND g.unit_type IN ('zip', 'uk_postcode_district')
  ) AS zip_count,
  -- Wording only: all of this user's located activity is in the UK.
  (
    SELECT COALESCE(bool_and(g.unit_type = 'uk_postcode_district'), false)
    FROM (
      SELECT geo_unit_id FROM contributions WHERE user_id = :uid
      UNION ALL
      SELECT geo_unit_id FROM problem_reports WHERE submitted_by_user_id = :uid
    ) a
    JOIN geo_units g ON g.id = a.geo_unit_id
    WHERE g.unit_type IN ('zip', 'uk_postcode_district')
  ) AS is_uk,
  -- Best run ever, so it stays done. Same week buckets as the profile and Streak freak
  -- (Monday-start UTC weeks, any campaign).
  EXISTS(
    SELECT 1 FROM (
      SELECT w - ROW_NUMBER() OVER (ORDER BY w) AS grp
      FROM (
        SELECT DISTINCT FLOOR((FLOOR(EXTRACT(EPOCH FROM submitted_at) / 86400) + 3) / 7)::int AS w
        FROM contributions
        WHERE user_id = :uid AND contribution_type IN ('cleanup', 'cleanup_event_checkin')
          AND submitted_at IS NOT NULL
      ) wk
    ) runs
    GROUP BY grp
    HAVING COUNT(*) >= :streak_goal
  ) AS done_week_streak,
  (SELECT username FROM profiles WHERE id = :uid) AS username,
  -- Same six fields as the edit profile page status bar.
  (
    SELECT (NULLIF(BTRIM(avatar_url), '') IS NOT NULL)::int
         + (NULLIF(BTRIM(display_name), '') IS NOT NULL)::int
         + (NULLIF(BTRIM(bio), '') IS NOT NULL)::int
         + (NULLIF(BTRIM(home_area), '') IS NOT NULL)::int
         + (cardinality(usage_reasons) > 0)::int
         + (cardinality(interests) > 0)::int
    FROM profiles WHERE id = :uid
  ) AS profile_filled,
  EXISTS(
    SELECT 1 FROM cleanup_rsvps r JOIN cleanups c ON c.id = r.cleanup_id, tw
    WHERE r.user_id = :uid AND r.checked_in_at IS NOT NULL AND c.campaign_id = tw.id AND c.is_group_event
  ) AS done_group_event,
  EXISTS(
    SELECT 1 FROM problem_reports p, tw
    WHERE p.campaign_id = tw.id AND p.claimed_by_user_id = :uid AND p.resolved_by_user_id = :uid
      AND p.status IN ('addressed', 'verified') AND p.resolved_by_cleanup_id IS NOT NULL
      AND p.claim_after_deadline_at IS NOT NULL AND p.resolved_at <= p.claim_after_deadline_at
  ) AS done_claim_in_time,
  EXISTS(
    SELECT 1 FROM partner_redemptions r
    JOIN campaign_partner_businesses cpb ON cpb.business_id = r.business_id, tw
    WHERE r.user_id = :uid AND cpb.campaign_id = tw.id
  ) AS done_redeem_reward,
  EXISTS(
    SELECT 1 FROM cleanups c, tw
    WHERE c.campaign_id = tw.id AND c.is_group_event AND c.status IN ('scheduled', 'in_progress')
      AND (
        COALESCE(c.scheduled_end, c.scheduled_start) IS NULL
        OR COALESCE(c.scheduled_end, c.scheduled_start) + (:grace_after * INTERVAL '1 minute') > NOW()
      )
  ) AS available_group_event,
  EXISTS(
    SELECT 1 FROM problem_reports p, tw
    WHERE p.campaign_id = tw.id
      AND (p.status = 'open' OR (p.status = 'scheduled' AND p.claim_before_deadline_at < NOW()))
  ) AS available_claim_in_time,
  EXISTS(
    SELECT 1 FROM partner_offers o
    JOIN partner_businesses b ON b.id = o.business_id
    JOIN campaign_partner_businesses cpb ON cpb.business_id = b.id, tw
    WHERE cpb.campaign_id = tw.id AND b.status = 'active' AND o.status = 'active'
      AND (o.starts_at IS NULL OR o.starts_at <= NOW())
      AND (o.ends_at IS NULL OR o.ends_at > NOW())
  ) AS available_redeem_reward
""")


def build_checklist(flags: dict) -> dict:
    """Pure status rules. Done beats unavailable beats todo."""
    zip_count = flags.get("zip_count") or 0
    username = flags.get("username")
    profile_filled = flags.get("profile_filled") or 0
    flags = {
        **flags,
        "done_clean_zips": zip_count >= ZIP_GOAL,
        "done_complete_profile": profile_filled >= PROFILE_FIELDS,
    }
    items = []
    for item in ITEMS:
        reason = None
        if flags.get(f"done_{item.key}"):
            status = "done"
        elif not flags.get(f"available_{item.key}", True):
            status, reason = "unavailable", item.unavailable_reason
        else:
            status = "todo"
        title, hint, href, progress = item.title, item.hint, item.href, None
        if item.key == "clean_zips":
            if flags.get("is_uk"):
                title = f"Clean in {ZIP_GOAL} postcode areas"
                hint = "Log cleanups in different postcode areas. Turn on Postcodes in the Layers menu to see them."
            if status == "todo":
                progress = f"{zip_count} of {ZIP_GOAL}"
        elif item.key == "complete_profile":
            if status == "todo":
                progress = f"{profile_filled} of {PROFILE_FIELDS}"
        elif item.key == "week_streak" and username:
            href = f"/users/{quote(username)}?guide=week_streak#streak"
        items.append({
            "key": item.key,
            "tier": item.tier,
            "title": title,
            "hint": hint,
            "href": href,
            "progress": progress,
            "action": item.action,
            "walkthrough_step": item.walkthrough_step,
            "status": status,
            "unavailable_reason": reason,
        })

    # Unavailable items leave the denominator.
    counted = [i for i in items if i["status"] != "unavailable"]
    done = [i for i in counted if i["status"] == "done"]
    next_item = next((i for i in items if i["status"] == "todo"), None)
    return {
        "items": items,
        "done_count": len(done),
        "total_count": len(counted),
        "complete": next_item is None,
        "next_key": next_item["key"] if next_item else None,
    }


async def get_checklist(db: AsyncSession, user_id: UUID, grace_fallback: float) -> dict:
    game_settings = await get_game_settings(db)
    grace = float(game_settings.get("cleanup_event_grace_minutes_after", grace_fallback))
    row = (await db.execute(
        _FLAGS_SQL,
        {"slug": CAMPAIGN_SLUG, "uid": user_id, "grace_after": grace, "streak_goal": STREAK_GOAL_WEEKS},
    )).mappings().one()
    return build_checklist(dict(row))
