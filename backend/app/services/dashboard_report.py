"""
Rendering for the campaign dashboard's PDF exports. The data comes from the
campaign_dashboard route functions; this module only turns it into HTML and charts.

Two variants:
  full   -- the admin report, every section, including top contributor names.
  funder -- a short report to send outside the team: headline numbers, growth, groups and
            trash reports. It deliberately leaves out individual people's names and
            partner-entered offer text.
"""

import base64
from datetime import datetime, timedelta, timezone
from io import BytesIO

from jinja2 import BaseLoader, Environment

_EMERALD = "#10b981"
_SKY = "#0ea5e9"

_CONTRIBUTION_LABELS = {
    "cleanup": "Cleanup entries",
    "cleanup_event_checkin": "Group event check-ins",
    "first_cleanup_bonus": "First cleanup bonuses",
    "solarpunk_hex_credit": "Solarpunk hex credits",
}

_SEVERITIES = ("low", "medium", "high")


def _label(key: str) -> str:
    return _CONTRIBUTION_LABELS.get(key) or key.replace("_", " ").capitalize()


def _fmt_date(d: datetime) -> str:
    return f"{d.strftime('%b')} {d.day}, {d.year}"


# ---------------------------------------------------------------------------
# Time series
# ---------------------------------------------------------------------------


def _truncate(d: datetime, unit: str) -> datetime:
    if unit == "hour":
        return d.replace(minute=0, second=0, microsecond=0)
    day = d.replace(hour=0, minute=0, second=0, microsecond=0)
    if unit == "week":
        return day - timedelta(days=day.weekday())
    if unit == "month":
        return day.replace(day=1)
    return day


def _next(d: datetime, unit: str) -> datetime:
    if unit == "hour":
        return d + timedelta(hours=1)
    if unit == "day":
        return d + timedelta(days=1)
    if unit == "week":
        return d + timedelta(weeks=1)
    return d.replace(year=d.year + d.month // 12, month=d.month % 12 + 1)


def _series(rows: list[dict], keys: list[str], start: datetime | None, end: datetime | None):
    """
    Re-buckets trend rows into a continuous timeline (empty periods show as zero) with a
    granularity that keeps the axis readable. Returns (unit, tick labels, {key: values}).
    """
    parsed = [(datetime.fromisoformat(r["bucket"]).astimezone(timezone.utc), r) for r in rows]
    first = start or min(d for d, _ in parsed)
    last = end - timedelta(seconds=1) if end else datetime.now(timezone.utc)
    span = last - first

    if span <= timedelta(days=2):
        unit = "hour"
    elif span <= timedelta(days=31):
        unit = "day"
    elif span <= timedelta(days=274):
        unit = "week"
    else:
        unit = "month"

    totals: dict[datetime, dict[str, float]] = {}
    cursor = _truncate(first, unit)
    while cursor <= last:
        totals[cursor] = dict.fromkeys(keys, 0)
        cursor = _next(cursor, unit)

    for d, r in parsed:
        bucket = totals.setdefault(_truncate(d, unit), dict.fromkeys(keys, 0))
        for k in keys:
            bucket[k] += r[k]

    ordered = sorted(totals)
    fmt = {"hour": "%H:00", "day": "%b %d", "week": "%b %d", "month": "%b %Y"}[unit]
    return unit, [d.strftime(fmt) for d in ordered], {k: [totals[d][k] for d in ordered] for k in keys}


# ---------------------------------------------------------------------------
# Charts
# ---------------------------------------------------------------------------


def _pyplot():
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    return plt


def _finish(plt, fig, ax, labels: list[str]) -> str:
    from matplotlib.ticker import MaxNLocator

    step = max(1, -(-len(labels) // 8))
    ticks = list(range(0, len(labels), step))
    ax.set_xticks(ticks, [labels[i] for i in ticks])
    ax.yaxis.set_major_locator(MaxNLocator(nbins=5, integer=True))
    ax.tick_params(labelsize=8, length=0, colors="#52525b")
    ax.tick_params(axis="x", pad=7)
    ax.set_ylim(bottom=0)
    ax.grid(axis="y", color="#e4e4e7", linewidth=0.6)
    ax.set_axisbelow(True)
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.spines["bottom"].set_color("#d4d4d8")

    buf = BytesIO()
    fig.savefig(buf, format="png", dpi=180, bbox_inches="tight")
    plt.close(fig)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _cleanups_chart(labels: list[str], group: list[float], individual: list[float]) -> str:
    plt = _pyplot()
    fig, ax = plt.subplots(figsize=(7, 2.3))
    x = range(len(labels))
    ax.bar(x, group, width=0.7, label="Group events", color=_EMERALD)
    ax.bar(x, individual, width=0.7, bottom=group, label="Individual cleanups", color=_SKY)
    ax.legend(fontsize=8, frameon=False, ncols=2, loc="lower right", bbox_to_anchor=(1, 1))
    return _finish(plt, fig, ax, labels)


def _area_chart(labels: list[str], values: list[float], color: str, size=(7, 2.1)) -> str:
    plt = _pyplot()
    fig, ax = plt.subplots(figsize=size)
    x = range(len(labels))
    ax.plot(x, values, color=color, linewidth=2)
    ax.fill_between(x, values, color=color, alpha=0.12)
    ax.margins(x=0.01)
    return _finish(plt, fig, ax, labels)


def _running_total(values: list[float]) -> list[float]:
    total = 0
    out = []
    for v in values:
        total += v
        out.append(total)
    return out


# ---------------------------------------------------------------------------
# Template context
# ---------------------------------------------------------------------------


def _trash_table(rows: list[dict]) -> dict:
    """Pivots (status, severity, count) rows into one row per status, severities as columns."""
    groups = [
        ("Still open", ("open", "scheduled", "in_progress")),
        ("Cleaned up", ("addressed", "verified")),
        ("Flagged", ("flagged",)),
    ]
    out = []
    for label, statuses in groups:
        counts = {s: sum(r["count"] for r in rows if r["status"] in statuses and r["severity"] == s) for s in _SEVERITIES}
        total = sum(r["count"] for r in rows if r["status"] in statuses)
        if total:
            out.append({"label": label, "total": total, **counts})
    return {"rows": out, "severities": _SEVERITIES}


_STYLE = """
  @page { size: letter; margin: 1.6cm 1.6cm 1.8cm;
          @bottom-left { content: "frontlinemaps.com"; font-size: 8px; color: #a1a1aa; }
          @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8px; color: #a1a1aa; } }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; color: #18181b; font-size: 10.5px; line-height: 1.45; margin: 0; }
  header { border-bottom: 3px solid #10b981; padding-bottom: 10px; margin-bottom: 14px; }
  h1 { font-size: 26px; margin: 0; line-height: 1.15; }
  .subtitle { color: #52525b; font-size: 11px; margin-top: 3px; }
  .intro { font-size: 12px; margin: 0 0 14px; }
  section { margin-top: 18px; }
  .keep { break-inside: avoid; }
  h2 { font-size: 13px; margin: 0 0 8px; break-after: avoid; }
  h3 { font-size: 10px; margin: 8px 0 4px; color: #52525b; break-after: avoid; }
  .kpis { display: flex; gap: 8px; margin-bottom: 8px; break-inside: avoid; }
  .kpi { flex: 1 1 0; background: #f4f4f5; border-radius: 6px; padding: 8px 10px; }
  .kpi .value { font-size: 19px; font-weight: 700; line-height: 1.2; }
  .kpi .label { font-size: 9px; color: #52525b; }
  .kpi .sub { font-size: 8.5px; color: #71717a; }
  .hero .kpi { background: #ecfdf5; padding: 12px; }
  .hero .value { font-size: 27px; color: #047857; }
  .chart { width: 100%; display: block; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { text-align: right; padding: 4px 6px; font-size: 10px; border-bottom: 1px solid #e4e4e7; }
  th:first-child, td:first-child { text-align: left; }
  th { color: #71717a; font-weight: 600; font-size: 9px; }
  .note { font-size: 9px; color: #71717a; margin-top: 4px; }
"""

_MACROS = """
{% macro num(v) %}{{ "{:,.0f}".format(v) }}{% endmacro %}
{% macro kpi(label, value, sub=None) %}
<div class="kpi"><div class="value">{{ value }}</div><div class="label">{{ label }}</div>{% if sub %}<div class="sub">{{ sub }}</div>{% endif %}</div>
{% endmacro %}
{% macro trash_table(trash) %}
<table>
  <thead><tr><th>Status</th>{% for s in trash.severities %}<th>{{ s|capitalize }}</th>{% endfor %}<th>Total</th></tr></thead>
  {% for r in trash.rows %}
  <tr><td>{{ r.label }}</td>{% for s in trash.severities %}<td>{{ r[s] }}</td>{% endfor %}<td>{{ r.total }}</td></tr>
  {% endfor %}
</table>
{% endmacro %}
"""

_FULL_BODY = """
<header>
  <h1>{{ campaign_name }}</h1>
  <div class="subtitle">Campaign activity report &middot; {{ period_label }} &middot; Generated {{ generated_at }}</div>
</header>

<div class="kpis">
  {{ kpi("Cleanups", num(cleanup_total), num(o.group_cleanup_count) ~ " group / " ~ num(o.individual_cleanup_count) ~ " individual") }}
  {{ kpi("Pounds collected", num(o.total_pounds)) }}
  {{ kpi("Bags collected", num(o.total_small_bags + o.total_large_bags), num(o.total_small_bags) ~ " small / " ~ num(o.total_large_bags) ~ " large") }}
  {{ kpi("Trash reports", num(o.trash_reports_total), num(o.trash_reports_open) ~ " open / " ~ num(o.trash_reports_resolved) ~ " cleaned up") }}
</div>
<div class="kpis">
  {{ kpi("Participants", num(o.unique_participants)) }}
  {{ kpi("Contributions", num(o.contribution_count)) }}
  {{ kpi("Points", num(o.total_points)) }}
  {{ kpi("Partner redemptions", num(o.redemption_count), num(o.active_partner_count) ~ " active partners") }}
</div>

<section>
  <h2>Cleanups</h2>
  {% if charts.cleanups %}
  <div class="keep"><h3>Cleanups per {{ unit }}</h3><img class="chart" src="{{ charts.cleanups }}"></div>
  {% endif %}
  <div class="kpis" style="margin-top: 8px;">
    {{ kpi("RSVPs", num(cleanups.rsvp_count)) }}
    {{ kpi("Going", num(cleanups.going_count)) }}
    {{ kpi("Checked in", num(cleanups.checked_in_count)) }}
    {{ kpi("Cleanups with a route", num(routes.routed_cleanup_count)) }}
    {{ kpi("Miles mapped", "{:,.1f}".format(routes.total_distance_miles)) }}
  </div>
  {% if cleanups.top_groups %}
  <div class="keep">
  <h3>Groups</h3>
  <table>
    <thead><tr><th>Group</th><th>Cleanups</th><th>Bags</th><th>Pounds</th></tr></thead>
    {% for g in cleanups.top_groups %}
    <tr><td>{{ g.name }}</td><td>{{ g.cleanup_count }}</td><td>{{ num(g.small_bags + g.large_bags) }}</td><td>{{ num(g.pounds) }}</td></tr>
    {% endfor %}
  </table>
  </div>
  {% endif %}
</section>

{% if charts.points or by_type %}
<section>
  <h2>Points and contributions</h2>
  {% if charts.points %}
  <div class="keep"><h3>Points per {{ unit }}</h3><img class="chart" src="{{ charts.points }}"></div>
  {% endif %}
  {% if by_type %}
  <div class="keep">
  <h3>By type</h3>
  <table>
    <thead><tr><th>Type</th><th>Count</th><th>Points</th></tr></thead>
    {% for t in by_type %}
    <tr><td>{{ t.label }}</td><td>{{ num(t.count) }}</td><td>{{ num(t.total_value) }}</td></tr>
    {% endfor %}
  </table>
  </div>
  {% endif %}
  {% if contributors %}
  <div class="keep">
  <h3>Top contributors</h3>
  <table>
    <thead><tr><th>Name</th><th>Points</th></tr></thead>
    {% for c in contributors %}
    <tr><td>{{ c.display_name or c.username or "Unknown" }}</td><td>{{ num(c.total_value) }}</td></tr>
    {% endfor %}
  </table>
  </div>
  {% endif %}
</section>
{% endif %}

{% if trash.rows %}
<section class="keep">
  <h2>Trash reports by severity</h2>
  {{ trash_table(trash) }}
  {% if resolution_days is not none %}
  <div class="note">Average time from report to cleanup: {{ "{:,.0f}".format(resolution_days) }} days.</div>
  {% endif %}
</section>
{% endif %}

{% if businesses or offers %}
<section>
  <h2>Partners and redemptions</h2>
  {% if businesses %}
  <div class="keep">
  <table>
    <thead><tr><th>Business</th><th>Redemptions</th><th>Points redeemed</th></tr></thead>
    {% for b in businesses %}
    <tr><td>{{ b.name }}</td><td>{{ b.redemption_count }}</td><td>{{ num(b.points_redeemed) }}</td></tr>
    {% endfor %}
  </table>
  </div>
  {% endif %}
  {% if offers %}
  <div class="keep">
  <h3>Offers redeemed</h3>
  <table>
    <thead><tr><th>Offer</th><th>Business</th><th>Redemptions</th></tr></thead>
    {% for o in offers %}
    <tr><td>{{ o.title }}</td><td style="text-align: left;">{{ o.business_name }}</td><td>{{ o.redemption_count }}</td></tr>
    {% endfor %}
  </table>
  </div>
  {% endif %}
</section>
{% endif %}
"""

_FUNDER_BODY = """
<header>
  <h1>{{ campaign_name }}</h1>
  <div class="subtitle">Impact report &middot; {{ period_label }} &middot; Generated {{ generated_at }}</div>
</header>

<p class="intro">{{ campaign_name }} is a cleanup campaign on Frontline, a live map for organizing and recording cleanups, available on the web, iPhone and Android. Neighbors and local groups use it to report trash, plan cleanups and keep a record of what they collect.</p>

<div class="kpis hero">
  {{ kpi("pounds of trash collected", num(o.total_pounds)) }}
  {{ kpi("cleanups recorded", num(cleanup_total)) }}
  {{ kpi("people taking part", num(o.unique_participants)) }}
  {{ kpi("trash spots reported", num(trash_reported)) }}
</div>

{% if charts.pounds_total or charts.cleanups_total %}
<section class="keep">
  <h2>Growth over time</h2>
  {% if charts.cleanups_total %}<h3>Total cleanups recorded</h3><img class="chart" src="{{ charts.cleanups_total }}">{% endif %}
  {% if charts.pounds_total %}<h3>Total pounds collected</h3><img class="chart" src="{{ charts.pounds_total }}">{% endif %}
</section>
{% endif %}

<section class="keep">
  <h2>People coming back</h2>
  <div class="kpis">
    {{ kpi("check-ins at group cleanups", num(cleanups.checked_in_count)) }}
    {{ kpi("different people checked in", num(attendance.people)) }}
    {{ kpi("came to two or more", num(attendance.repeat)) }}
    {{ kpi("came to five or more", num(attendance.regular)) }}
  </div>
</section>

{% if cleanups.top_groups %}
<section class="keep">
  <h2>Neighborhood groups</h2>
  <table>
    <thead><tr><th>Group</th><th>Cleanups</th><th>Pounds recorded</th></tr></thead>
    {% for g in cleanups.top_groups %}
    <tr><td>{{ g.name }}</td><td>{{ g.cleanup_count }}</td><td>{{ num(g.pounds) if g.pounds else "not recorded" }}</td></tr>
    {% endfor %}
  </table>
</section>
{% endif %}

{% if trash.rows %}
<section class="keep">
  <h2>Trash reports</h2>
  <div class="kpis">
    {{ kpi("reported", num(trash_reported)) }}
    {{ kpi("cleaned up", num(o.trash_reports_resolved)) }}
    {{ kpi("open for someone to take on", num(o.trash_reports_open)) }}
  </div>
</section>
{% endif %}

<section class="keep">
  <h2>Also on the map</h2>
  <div class="kpis">
    {{ kpi("miles of cleanup routes", "{:,.1f}".format(routes.total_distance_miles)) }}
    {{ kpi("local rewards partners", num(o.active_partner_count)) }}
    {{ kpi("rewards redeemed", num(o.redemption_count)) }}
  </div>
</section>
"""


def render_report_html(
    *,
    variant: str,
    campaign_name: str,
    start: datetime | None,
    end: datetime | None,
    overview: dict,
    cleanups: dict,
    routes: dict,
    breakdown: dict,
    contrib_trend: dict,
    trash_reports: dict,
    partners: dict,
    pounds_trend: list[dict],
    attendance: dict,
) -> str:
    funder = variant == "funder"
    charts: dict[str, str] = {}
    unit = "day"

    if cleanups["trend"]:
        unit, labels, values = _series(cleanups["trend"], ["group_count", "individual_count"], start, end)
        if funder:
            combined = [g + i for g, i in zip(values["group_count"], values["individual_count"])]
            charts["cleanups_total"] = _area_chart(labels, _running_total(combined), _EMERALD)
        else:
            charts["cleanups"] = _cleanups_chart(labels, values["group_count"], values["individual_count"])

    if funder and any(r["pounds"] for r in pounds_trend):
        _, labels, values = _series(pounds_trend, ["pounds"], start, end)
        charts["pounds_total"] = _area_chart(labels, _running_total(values["pounds"]), _SKY)

    if not funder and contrib_trend["trend"]:
        unit, labels, values = _series(contrib_trend["trend"], ["total_value"], start, end)
        charts["points"] = _area_chart(labels, values["total_value"], _EMERALD)

    if start and end:
        period_label = f"{_fmt_date(start)} to {_fmt_date(end - timedelta(days=1))}"
    elif start:
        period_label = f"Since {_fmt_date(start)}"
    else:
        period_label = "All time"

    avg_hours = trash_reports["avg_resolution_hours"]
    body = _FUNDER_BODY if funder else _FULL_BODY
    env = Environment(loader=BaseLoader(), autoescape=True)
    template = env.from_string(
        _MACROS + '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + _STYLE + "</style></head><body>" + body + "</body></html>"
    )
    return template.render(
        campaign_name=campaign_name,
        period_label=period_label,
        generated_at=_fmt_date(datetime.now(timezone.utc)),
        unit=unit,
        o=overview,
        cleanup_total=overview["group_cleanup_count"] + overview["individual_cleanup_count"],
        trash_reported=overview["trash_reports_open"] + overview["trash_reports_resolved"],
        cleanups=cleanups,
        routes=routes,
        by_type=[{**t, "label": _label(t["contribution_type"])} for t in breakdown["by_type"]],
        contributors=[] if funder else breakdown["top_contributors"][:10],
        trash=_trash_table(trash_reports["by_status_severity"]),
        resolution_days=avg_hours / 24 if avg_hours is not None else None,
        businesses=[b for b in partners["businesses"] if b["redemption_count"] > 0],
        offers=[] if funder else [o for o in partners["offers"] if o["redemption_count"] > 0][:10],
        attendance=attendance,
        charts=charts,
    )
