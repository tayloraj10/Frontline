"""Admin CRM: app users with their activity, outside contacts, notes, tasks, pipeline and email exports.

The whole router requires a site admin. Sending email is deliberately not part of it.
"""

import json
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import CurrentUser, require_admin
from app.db.database import get_db

router = APIRouter(prefix="/crm", tags=["crm"], dependencies=[Depends(require_admin)])

ContactType = Literal["funder", "sponsor", "partner", "press", "government", "volunteer", "other"]
Pipeline = Literal["funding", "sponsor", "partner"]
Stage = Literal["lead", "contacted", "meeting", "committed", "declined"]

# One row per person: every app user, plus contacts who have no account.
# :person_id narrows it to a single person (NULL means everyone).
PEOPLE_SQL = """
WITH contrib AS (
    SELECT user_id, COUNT(*) AS n, COALESCE(SUM(value), 0) AS total, MAX(submitted_at) AS last_at,
           array_agg(DISTINCT campaign_id) FILTER (WHERE campaign_id IS NOT NULL) AS campaign_ids
    FROM contributions GROUP BY user_id
),
rsvp AS (
    SELECT r.user_id, MAX(r.checked_in_at) AS last_at,
           array_agg(DISTINCT c.campaign_id) FILTER (WHERE c.campaign_id IS NOT NULL) AS campaign_ids
    FROM cleanup_rsvps r JOIN cleanups c ON c.id = r.cleanup_id
    WHERE r.status <> 'cancelled' GROUP BY r.user_id
),
report AS (
    SELECT submitted_by_user_id AS user_id, MAX(reported_at) AS last_at
    FROM problem_reports GROUP BY submitted_by_user_id
),
membership AS (
    SELECT user_id, array_agg(group_id) AS group_ids FROM group_members GROUP BY user_id
),
picked AS (
    SELECT user_id, array_agg(market_id) AS market_ids FROM user_markets GROUP BY user_id
)
SELECT p.id AS id, p.id AS user_id, cc.id AS contact_id,
       COALESCE(NULLIF(p.display_name, ''), p.username) AS name, p.username, u.email, p.avatar_url,
       p.points, p.spendable_points, COALESCE(contrib.n, 0) AS contribution_count,
       COALESCE(contrib.total, 0) AS contribution_value, p.created_at AS joined_at,
       GREATEST(u.last_sign_in_at, contrib.last_at, rsvp.last_at, report.last_at) AS last_active_at,
       p.home_area, p.interests, p.usage_reasons,
       COALESCE(membership.group_ids, '{}') AS group_ids,
       contrib.campaign_ids AS contribution_campaign_ids, rsvp.campaign_ids AS rsvp_campaign_ids,
       cc.organization, cc.contact_type, COALESCE(cc.tags, '{}') AS tags,
       COALESCE(prefs.marketing_emails AND u.email_confirmed_at IS NOT NULL, false) AS marketing_opt_in,
       prefs.phone, COALESCE(picked.market_ids, '{}') AS market_ids
FROM profiles p
JOIN auth.users u ON u.id = p.id
LEFT JOIN crm_contacts cc ON cc.user_id = p.id
LEFT JOIN contrib ON contrib.user_id = p.id
LEFT JOIN rsvp ON rsvp.user_id = p.id
LEFT JOIN report ON report.user_id = p.id
LEFT JOIN membership ON membership.user_id = p.id
LEFT JOIN user_contact_prefs prefs ON prefs.user_id = p.id
LEFT JOIN picked ON picked.user_id = p.id
WHERE CAST(:person_id AS uuid) IS NULL OR p.id = CAST(:person_id AS uuid)
UNION ALL
SELECT cc.id, NULL, cc.id, COALESCE(cc.name, cc.email), NULL, cc.email, NULL,
       0, 0, 0, 0, cc.created_at, NULL,
       NULL, '{}', '{}', '{}', NULL, NULL,
       cc.organization, cc.contact_type, cc.tags, false, NULL, '{}'
FROM crm_contacts cc
WHERE cc.user_id IS NULL AND (CAST(:person_id AS uuid) IS NULL OR cc.id = CAST(:person_id AS uuid))
"""


def _person(row) -> dict:
    data = dict(row)
    campaign_ids = set(data.pop("contribution_campaign_ids") or [])
    campaign_ids.update(data.pop("rsvp_campaign_ids") or [])
    data["campaign_ids"] = sorted(str(c) for c in campaign_ids)
    for key in ("points", "spendable_points", "contribution_value"):
        data[key] = float(data[key] or 0)
    for key in ("group_ids", "interests", "usage_reasons", "tags", "market_ids"):
        data[key] = list(data[key] or [])
    return data


async def _rows(db: AsyncSession, sql: str, params: dict | None = None) -> list[dict]:
    result = await db.execute(text(sql), params or {})
    return [dict(r) for r in result.mappings().fetchall()]


async def link_signed_up_contacts(db: AsyncSession) -> None:
    """Attach outside contacts to the account that now has their email. Done on read rather than
    with a trigger on auth.users, so a CRM problem can never block a signup. Confirmed emails only."""
    await db.execute(
        text("""
            UPDATE crm_contacts c
            SET user_id = u.id, email = NULL, name = NULL, updated_at = now()
            FROM auth.users u
            JOIN profiles p ON p.id = u.id
            WHERE c.user_id IS NULL AND c.email IS NOT NULL
              AND lower(u.email) = lower(c.email) AND u.email_confirmed_at IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM crm_contacts x WHERE x.user_id = u.id)
        """)
    )
    await db.commit()


async def _find_person(db: AsyncSession, person_id: UUID) -> dict:
    rows = await _rows(db, PEOPLE_SQL, {"person_id": str(person_id)})
    if not rows:
        raise HTTPException(404, "Contact not found.")
    return _person(rows[0])


async def _ensure_contact(db: AsyncSession, person_id: UUID) -> str:
    """The crm_contacts id for a person, creating the row for an app user on first use."""
    person = await _find_person(db, person_id)
    if person["contact_id"]:
        return str(person["contact_id"])
    result = await db.execute(
        text("""
            INSERT INTO crm_contacts (user_id) VALUES (:uid)
            ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
            RETURNING id
        """),
        {"uid": str(person_id)},
    )
    return str(result.scalar())


def _clean(value: str | None) -> str | None:
    value = (value or "").strip()
    return value or None


class ContactFields(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=254)
    organization: str | None = Field(default=None, max_length=120)
    contact_type: ContactType | None = None
    tags: list[str] = Field(default_factory=list, max_length=30)

    @field_validator("name", "organization")
    @classmethod
    def strip(cls, v: str | None) -> str | None:
        return _clean(v)

    @field_validator("email")
    @classmethod
    def email_shape(cls, v: str | None) -> str | None:
        v = _clean(v)
        if v and ("@" not in v or any(ch.isspace() for ch in v)):
            raise ValueError("Enter a valid email address.")
        return v.lower() if v else None

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, v: list[str]) -> list[str]:
        return sorted({t.strip().lower()[:40] for t in v if t.strip()})


class NoteBody(BaseModel):
    body: str = Field(max_length=5000)

    @field_validator("body")
    @classmethod
    def required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Note is empty.")
        return v.strip()


class TaskBody(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    due_date: date | None = None


class TaskPatch(BaseModel):
    done: bool


class DealBody(BaseModel):
    pipeline: Pipeline
    stage: Stage = "lead"
    title: str = Field(min_length=1, max_length=200)
    amount_cents: int | None = Field(default=None, ge=0, le=10**12)
    next_step: str | None = Field(default=None, max_length=500)


class SavedFilterBody(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    filters: dict


class ExportBody(BaseModel):
    kind: Literal["copy", "csv"]
    filters: dict
    row_count: int = Field(ge=0)


# ── People ────────────────────────────────────────────────────────────────


@router.get("/people")
async def list_people(db: AsyncSession = Depends(get_db)):
    """Everyone at once: the user base is small enough to filter and sort in the browser."""
    await link_signed_up_contacts(db)
    people = [_person(r) for r in await _rows(db, PEOPLE_SQL, {"person_id": None})]
    return {
        "people": people,
        "groups": await _rows(db, "SELECT id, name FROM groups ORDER BY name"),
        "campaigns": await _rows(db, "SELECT id, title AS name FROM campaigns ORDER BY title"),
        "markets": await _rows(db, "SELECT id, name FROM markets ORDER BY name"),
    }


@router.post("/contacts")
async def create_contact(body: ContactFields, db: AsyncSession = Depends(get_db)):
    """Add someone outside the app. If their email already has an account or contact, return that one."""
    if not body.name and not body.email:
        raise HTTPException(422, "Add a name or an email.")
    await link_signed_up_contacts(db)
    if body.email:
        existing = await db.execute(
            text("""
                SELECT p.id FROM auth.users u JOIN profiles p ON p.id = u.id WHERE lower(u.email) = :email
                UNION ALL
                SELECT id FROM crm_contacts WHERE user_id IS NULL AND lower(email) = :email
                LIMIT 1
            """),
            {"email": body.email},
        )
        found = existing.scalar()
        if found:
            return {"id": str(found), "existing": True}
    result = await db.execute(
        text("""
            INSERT INTO crm_contacts (name, email, organization, contact_type, tags)
            VALUES (:name, :email, :organization, :contact_type, :tags)
            RETURNING id
        """),
        body.model_dump(),
    )
    new_id = str(result.scalar())
    await db.commit()
    return {"id": new_id, "existing": False}


@router.get("/people/{person_id}")
async def get_person(person_id: UUID, db: AsyncSession = Depends(get_db)):
    await link_signed_up_contacts(db)
    person = await _find_person(db, person_id)
    params = {"uid": str(person["user_id"]) if person["user_id"] else None,
              "cid": str(person["contact_id"]) if person["contact_id"] else None,
              "email": (person["email"] or "").lower()}

    groups = await _rows(db, """
        SELECT g.id, g.name, g.slug, gm.role, gm.joined_at
        FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.user_id = CAST(:uid AS uuid) ORDER BY gm.joined_at
    """, params)
    by_campaign = await _rows(db, """
        SELECT COALESCE(c.title, 'No campaign') AS campaign, x.contribution_type AS type,
               COUNT(*) AS count, COALESCE(SUM(x.value), 0)::float AS total
        FROM contributions x LEFT JOIN campaigns c ON c.id = x.campaign_id
        WHERE x.user_id = CAST(:uid AS uuid)
        GROUP BY 1, 2 ORDER BY 1, 2
    """, params)
    plus = await _rows(db, """
        SELECT status, current_period_end FROM subscriptions
        WHERE owner_type = 'user' AND owner_id = CAST(:uid AS uuid)
        ORDER BY created_at DESC LIMIT 1
    """, params)
    timeline = await _rows(db, """
        SELECT * FROM (
            SELECT x.submitted_at AS at, 'contribution' AS kind,
                   'Logged ' || trim_scale(x.value)::text || ' ' || x.contribution_type
                   || COALESCE(' for ' || c.title, '') AS label
            FROM contributions x LEFT JOIN campaigns c ON c.id = x.campaign_id
            WHERE x.user_id = CAST(:uid AS uuid)
          UNION ALL
            SELECT COALESCE(r.checked_in_at, r.created_at), 'event',
                   CASE WHEN r.checked_in_at IS NOT NULL THEN 'Checked in to ' ELSE 'RSVP ' || r.status || ' to ' END || c.title
            FROM cleanup_rsvps r JOIN cleanups c ON c.id = r.cleanup_id
            WHERE r.user_id = CAST(:uid AS uuid)
          UNION ALL
            SELECT reported_at, 'report', 'Reported a ' || COALESCE(severity, 'medium') || ' severity trash spot'
            FROM problem_reports WHERE submitted_by_user_id = CAST(:uid AS uuid)
          UNION ALL
            SELECT gm.joined_at, 'group', 'Joined ' || g.name
            FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = CAST(:uid AS uuid)
          UNION ALL
            SELECT created_at, 'money', 'Chipped in $' || to_char(amount_cents / 100.0, 'FM999999990.00') || ' to a sponsorship pool'
            FROM sponsorship_pool_contributions WHERE user_id = CAST(:uid AS uuid) AND status = 'paid'
          UNION ALL
            SELECT created_at, 'money', 'Sponsorship of $' || to_char(amount_cents / 100.0, 'FM999999990.00') || ' (' || status || ')'
            FROM sponsorships WHERE sponsor_user_id = CAST(:uid AS uuid)
          UNION ALL
            SELECT created_at, 'email',
                   CASE WHEN status = 'sent' THEN 'Emailed: ' ELSE 'Email failed: ' END || subject
            FROM emails_sent
            WHERE :email <> '' AND EXISTS (SELECT 1 FROM unnest(to_emails) t WHERE lower(t) = :email)
        ) events
        WHERE at IS NOT NULL ORDER BY at DESC LIMIT 100
    """, params)
    notes = await _rows(db, """
        SELECT id, body, created_at FROM crm_notes WHERE contact_id = CAST(:cid AS uuid) ORDER BY created_at DESC
    """, params)
    tasks = await _rows(db, """
        SELECT id, title, due_date, done_at FROM crm_tasks WHERE contact_id = CAST(:cid AS uuid)
        ORDER BY done_at IS NOT NULL, due_date NULLS LAST, created_at
    """, params)
    deals = await _rows(db, """
        SELECT id, pipeline, stage, title, amount_cents, next_step FROM crm_deals
        WHERE contact_id = CAST(:cid AS uuid) ORDER BY created_at
    """, params)
    return {"person": person, "groups": groups, "contributions": by_campaign, "plus": plus[0] if plus else None,
            "timeline": timeline, "notes": notes, "tasks": tasks, "deals": deals,
            "markets": await _rows(db, "SELECT id, name FROM markets ORDER BY name")}


@router.patch("/people/{person_id}")
async def update_person(person_id: UUID, body: ContactFields, db: AsyncSession = Depends(get_db)):
    """Replaces the CRM fields. Name and email of an app user belong to their account and are ignored."""
    person = await _find_person(db, person_id)
    outside = person["user_id"] is None
    if outside and not body.name and not body.email:
        raise HTTPException(422, "Add a name or an email.")
    if outside and body.email:
        clash = await db.execute(
            text("SELECT 1 FROM crm_contacts WHERE user_id IS NULL AND lower(email) = :email AND id <> :id"),
            {"email": body.email, "id": str(person_id)},
        )
        if clash.fetchone():
            raise HTTPException(409, "Another contact already has that email.")
    contact_id = await _ensure_contact(db, person_id)
    await db.execute(
        text("""
            UPDATE crm_contacts SET
                name = CASE WHEN user_id IS NULL THEN :name ELSE name END,
                email = CASE WHEN user_id IS NULL THEN :email ELSE email END,
                organization = :organization, contact_type = :contact_type, tags = :tags, updated_at = now()
            WHERE id = :id
        """),
        {**body.model_dump(), "id": contact_id},
    )
    await db.commit()
    return {"ok": True}


@router.delete("/people/{person_id}")
async def delete_crm_data(person_id: UUID, db: AsyncSession = Depends(get_db)):
    """Removes CRM data only (notes, tasks and deals cascade). An app account is never touched."""
    await db.execute(
        text("DELETE FROM crm_contacts WHERE user_id = :id OR (user_id IS NULL AND id = :id)"),
        {"id": str(person_id)},
    )
    await db.commit()
    return {"ok": True}


# ── Notes, tasks, deals ───────────────────────────────────────────────────


@router.post("/people/{person_id}/notes")
async def add_note(person_id: UUID, body: NoteBody, user: CurrentUser = Depends(require_admin),
                   db: AsyncSession = Depends(get_db)):
    contact_id = await _ensure_contact(db, person_id)
    await db.execute(
        text("INSERT INTO crm_notes (contact_id, author_id, body) VALUES (:cid, :author, :body)"),
        {"cid": contact_id, "author": str(user.id), "body": body.body},
    )
    await db.commit()
    return {"ok": True}


async def _delete(db: AsyncSession, table: str, row_id: UUID) -> dict:
    # `table` is always a literal from the routes below, never caller input.
    await db.execute(text(f"DELETE FROM {table} WHERE id = :id"), {"id": str(row_id)})
    await db.commit()
    return {"ok": True}


@router.delete("/notes/{note_id}")
async def delete_note(note_id: UUID, db: AsyncSession = Depends(get_db)):
    return await _delete(db, "crm_notes", note_id)


@router.get("/tasks")
async def list_tasks(db: AsyncSession = Depends(get_db)):
    """Open tasks across everyone, soonest due first."""
    await link_signed_up_contacts(db)
    return await _rows(db, """
        SELECT t.id, t.title, t.due_date, t.done_at, COALESCE(c.user_id, c.id) AS person_id,
               COALESCE(NULLIF(p.display_name, ''), p.username, c.name, c.email) AS person_name
        FROM crm_tasks t
        JOIN crm_contacts c ON c.id = t.contact_id
        LEFT JOIN profiles p ON p.id = c.user_id
        WHERE t.done_at IS NULL
        ORDER BY t.due_date NULLS LAST, t.created_at
    """)


@router.post("/people/{person_id}/tasks")
async def add_task(person_id: UUID, body: TaskBody, db: AsyncSession = Depends(get_db)):
    contact_id = await _ensure_contact(db, person_id)
    await db.execute(
        text("INSERT INTO crm_tasks (contact_id, title, due_date) VALUES (:cid, :title, :due_date)"),
        {"cid": contact_id, "title": body.title.strip(), "due_date": body.due_date},
    )
    await db.commit()
    return {"ok": True}


@router.patch("/tasks/{task_id}")
async def update_task(task_id: UUID, body: TaskPatch, db: AsyncSession = Depends(get_db)):
    await db.execute(
        text("UPDATE crm_tasks SET done_at = CASE WHEN :done THEN now() END WHERE id = :id"),
        {"done": body.done, "id": str(task_id)},
    )
    await db.commit()
    return {"ok": True}


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: UUID, db: AsyncSession = Depends(get_db)):
    return await _delete(db, "crm_tasks", task_id)


@router.get("/deals")
async def list_deals(db: AsyncSession = Depends(get_db)):
    await link_signed_up_contacts(db)
    return await _rows(db, """
        SELECT d.id, d.pipeline, d.stage, d.title, d.amount_cents, d.next_step,
               COALESCE(c.user_id, c.id) AS person_id,
               COALESCE(NULLIF(p.display_name, ''), p.username, c.name, c.email) AS person_name,
               c.organization
        FROM crm_deals d
        JOIN crm_contacts c ON c.id = d.contact_id
        LEFT JOIN profiles p ON p.id = c.user_id
        ORDER BY d.updated_at DESC
    """)


@router.post("/people/{person_id}/deals")
async def add_deal(person_id: UUID, body: DealBody, db: AsyncSession = Depends(get_db)):
    contact_id = await _ensure_contact(db, person_id)
    await db.execute(
        text("""
            INSERT INTO crm_deals (contact_id, pipeline, stage, title, amount_cents, next_step)
            VALUES (:cid, :pipeline, :stage, :title, :amount_cents, :next_step)
        """),
        {**body.model_dump(), "cid": contact_id},
    )
    await db.commit()
    return {"ok": True}


@router.patch("/deals/{deal_id}")
async def update_deal(deal_id: UUID, body: DealBody, db: AsyncSession = Depends(get_db)):
    await db.execute(
        text("""
            UPDATE crm_deals SET pipeline = :pipeline, stage = :stage, title = :title,
                amount_cents = :amount_cents, next_step = :next_step, updated_at = now()
            WHERE id = :id
        """),
        {**body.model_dump(), "id": str(deal_id)},
    )
    await db.commit()
    return {"ok": True}


@router.delete("/deals/{deal_id}")
async def delete_deal(deal_id: UUID, db: AsyncSession = Depends(get_db)):
    return await _delete(db, "crm_deals", deal_id)


# ── Saved filters and exports ─────────────────────────────────────────────


@router.get("/filters")
async def list_filters(db: AsyncSession = Depends(get_db)):
    return await _rows(db, "SELECT id, name, filters FROM crm_saved_filters ORDER BY name")


@router.post("/filters")
async def save_filter(body: SavedFilterBody, db: AsyncSession = Depends(get_db)):
    await db.execute(
        text("INSERT INTO crm_saved_filters (name, filters) VALUES (:name, CAST(:filters AS jsonb))"),
        {"name": body.name.strip(), "filters": json.dumps(body.filters)},
    )
    await db.commit()
    return {"ok": True}


@router.delete("/filters/{filter_id}")
async def delete_filter(filter_id: UUID, db: AsyncSession = Depends(get_db)):
    return await _delete(db, "crm_saved_filters", filter_id)


@router.post("/exports")
async def log_export(body: ExportBody, user: CurrentUser = Depends(require_admin),
                     db: AsyncSession = Depends(get_db)):
    await db.execute(
        text("""
            INSERT INTO crm_exports (admin_id, kind, filters, row_count)
            VALUES (:admin, :kind, CAST(:filters AS jsonb), :count)
        """),
        {"admin": str(user.id), "kind": body.kind, "filters": json.dumps(body.filters), "count": body.row_count},
    )
    await db.commit()
    return {"ok": True}
