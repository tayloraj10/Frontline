from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    database_url: str
    supabase_url: str
    supabase_service_role_key: str

    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket_name: str = "frontline-uploads"
    r2_public_url: str = ""

    environment: str = "development"
    sentry_dsn: str = ""
    admin_api_secret: str = ""
    resend_api_key: str = ""
    # Newsletters (app/services/resend_marketing.py). A blank key turns sync and sending off, so local and
    # test data never reach Resend. Sending also needs the from address and the mailing address.
    resend_marketing_api_key: str = ""
    newsletter_from: str = ""
    newsletter_postal_address: str = ""
    resend_webhook_secret: str = ""
    # Photo auto-fill (app/services/vision.py). Blank locally falls back to `ant auth login` credentials.
    anthropic_api_key: str = ""
    vision_model: str = "claude-sonnet-5-5"
    frontend_url: str = "http://localhost:3000"

    # Stripe test/live switch, resolved in app/services/stripe_mode.py. STRIPE_LIVE=true uses the
    # STRIPE_LIVE_* key set; anything else (or unset) uses STRIPE_TEST_*. Both sets can sit in the env at
    # once so a flip is one variable. The unprefixed STRIPE_* vars are the older single-set config and still
    # fill in for whichever mode their secret key belongs to.
    stripe_live: bool = False
    stripe_test_secret_key: str = ""
    stripe_test_webhook_secret: str = ""
    stripe_test_connect_webhook_secret: str = ""
    stripe_test_price_id_individual: str = ""
    stripe_test_price_id_group: str = ""
    stripe_live_secret_key: str = ""
    stripe_live_webhook_secret: str = ""
    stripe_live_connect_webhook_secret: str = ""
    stripe_live_price_id_individual: str = ""
    stripe_live_price_id_group: str = ""
    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""
    stripe_connect_webhook_secret: str = ""
    stripe_price_id_individual: str = ""
    stripe_price_id_group: str = ""

    cors_origins: str = (
        "http://localhost:3000,"
        "https://frontlinemaps.vercel.app,"
        "https://frontlinemaps.com,"
        "https://www.frontlinemaps.com"
    )

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def cors_allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def cors_origin_regex(self) -> str | None:
        # Vercel preview deployments for this team only (branch and per-commit URLs),
        # so the ui-rework style previews can reach the API without a new env var each time.
        preview = r"https://frontline(-git-[a-z0-9-]+|-[a-z0-9]+)?-tayloraj10-6788s-projects\.vercel\.app"
        if self.is_production:
            return preview
        # Dev-only: lets the Android emulator/a physical device hit the API at the
        # host's LAN IP (which changes per network) without hardcoding it. Never
        # enabled in production, see is_production gate above.
        lan = r"http://(192\.168|10\.\d{1,3}|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}:3000"
        return f"{preview}|{lan}"


settings = Settings()
