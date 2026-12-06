#!/usr/bin/env bash
# Applies pending numbered migrations from supabase/migrations to the database in
# $DATABASE_URL, tracking what has run in public.applied_migrations.
#
#   apply-migrations.sh plan            list pending migrations, change nothing
#   apply-migrations.sh baseline N      record every migration numbered <= N as already
#                                       applied WITHOUT running it (one-time setup)
#   apply-migrations.sh run             apply pending migrations in order, then verify
#
# Files listed in supabase/migrations-hold.txt (one filename per line) are never applied.
set -euo pipefail

DIR="supabase/migrations"
HOLD="supabase/migrations-hold.txt"
mode="${1:-plan}"
: "${DATABASE_URL:?DATABASE_URL is not set}"
psqlq() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q -At "$@"; }

ensure_table() {
  psqlq -c "CREATE TABLE IF NOT EXISTS public.applied_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
            ALTER TABLE public.applied_migrations ENABLE ROW LEVEL SECURITY;"
}
is_held() { [ -f "$HOLD" ] && grep -qxF "$1" <(tr -d '\r' < "$HOLD"); }
all_files() { (cd "$DIR" && ls | grep -E '^[0-9]{3}_.*\.sql$' | sort); }

if [ "$mode" = "baseline" ]; then
  n="${2:?usage: baseline N}"
  ensure_table
  for f in $(all_files); do
    num=$((10#${f%%_*}))
    if [ "$num" -le "$((10#$n))" ]; then
      psqlq -c "INSERT INTO public.applied_migrations (filename) VALUES ('$f') ON CONFLICT DO NOTHING;"
    fi
  done
  echo "Baseline recorded through $n. Nothing was executed."
  exit 0
fi

# plan and run need an existing tracking table, so a first run can never replay history.
if [ "$(psqlq -c "SELECT to_regclass('public.applied_migrations') IS NOT NULL")" != "t" ]; then
  echo "public.applied_migrations does not exist. Run the baseline step first." >&2
  exit 1
fi

pending=()
for f in $(all_files); do
  if is_held "$f"; then echo "held:    $f"; continue; fi
  seen=$(psqlq -c "SELECT 1 FROM public.applied_migrations WHERE filename = '$f'")
  [ -z "$seen" ] && pending+=("$f")
done

echo "Pending migrations: ${#pending[@]}"
printf '  %s\n' "${pending[@]+"${pending[@]}"}"
[ "$mode" = "plan" ] && exit 0

for f in "${pending[@]+"${pending[@]}"}"; do
  echo "Applying $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q --single-transaction \
    -f "$DIR/$f" -c "INSERT INTO public.applied_migrations (filename) VALUES ('$f');"
done

# Verify: every non-held file in the repo is now recorded.
missing=0
for f in $(all_files); do
  is_held "$f" && continue
  seen=$(psqlq -c "SELECT 1 FROM public.applied_migrations WHERE filename = '$f'")
  [ -z "$seen" ] && { echo "NOT RECORDED: $f" >&2; missing=1; }
done
[ "$missing" -eq 0 ] || exit 1
echo "Verified: all $(all_files | wc -l) migrations accounted for (minus held)."
