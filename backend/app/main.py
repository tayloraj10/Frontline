import sentry_sdk
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import account, admin, admin_prod, admin_roles, beta_agreement, campaign_dashboard, team_events, cleanup_events, contact_prefs, content_flags, contributions, crm, decay, device_tokens, events, geo_units, groups, health, leaderboard, marketplace, newsletters, onboarding, partners, payments, planned_routes, problem_reports, sponsorship_pools, sponsorships, tiles, upload, users, vision
from app.core.config import settings

if settings.sentry_dsn:
    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        environment=settings.environment,
        traces_sample_rate=0.1 if settings.is_production else 1.0,
        enable_tracing=True,
    )

app = FastAPI(title="Frontline API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    # Browsers only send these; the shared-secret header is server-to-server and never needs CORS.
    allow_headers=["Authorization", "Content-Type", "sentry-trace", "baggage"],
)

app.include_router(health.router)
app.include_router(contributions.router, prefix="/api")
app.include_router(events.router, prefix="/api")
app.include_router(decay.router, prefix="/api")
app.include_router(upload.router, prefix="/api")
app.include_router(problem_reports.router, prefix="/api")
app.include_router(content_flags.router, prefix="/api")
app.include_router(tiles.router, prefix="/api")
app.include_router(leaderboard.router, prefix="/api")
app.include_router(leaderboard.global_router, prefix="/api")
app.include_router(geo_units.router, prefix="/api")
app.include_router(partners.router, prefix="/api")
app.include_router(cleanup_events.router, prefix="/api")
app.include_router(cleanup_events.routes_router, prefix="/api")
app.include_router(planned_routes.router, prefix="/api")
app.include_router(groups.router, prefix="/api")
app.include_router(campaign_dashboard.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(device_tokens.router, prefix="/api")
app.include_router(account.router, prefix="/api")
app.include_router(admin_prod.router, prefix="/api")
app.include_router(admin_roles.router, prefix="/api")
app.include_router(team_events.router, prefix="/api")
# Money routers: a payments beta tester must sign the beta agreement before any write.
beta_gate = [Depends(beta_agreement.require_beta_signature)]
app.include_router(payments.router, prefix="/api", dependencies=beta_gate)
app.include_router(sponsorships.router, prefix="/api", dependencies=beta_gate)
app.include_router(sponsorship_pools.router, prefix="/api", dependencies=beta_gate)
app.include_router(marketplace.router, prefix="/api", dependencies=beta_gate)
app.include_router(beta_agreement.router, prefix="/api")
app.include_router(onboarding.router, prefix="/api")
app.include_router(vision.router, prefix="/api")
app.include_router(crm.router, prefix="/api")
app.include_router(contact_prefs.router, prefix="/api")
app.include_router(newsletters.router, prefix="/api")
if not settings.is_production:
    app.include_router(admin.router, prefix="/api")
