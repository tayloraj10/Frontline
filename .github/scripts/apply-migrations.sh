#!/usr/bin/env bash
# Applies pending numbered migrations from supabase/migrations to the database in
# $DATABASE_URL, tracking what has run in public.applied_migrations.
#
#   apply-migrations.sh plan            list pending migrations, change nothing
#   apply-migrations.sh baseline N      record every migration numbered <= N as already
#                                       applied WITHOUT running it (one-time setup)
#   apply-migrations.sh run             apply pending migrations in order
#
# Pending means numbered above the latest migration recorded in the table. Older files
# missing from the table are reported as "Not applied" and left alone.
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

# Only files numbered above the latest recorded one are pending. The PR check
# (migrations-check.yml) guarantees new migrations are always numbered higher.
recorded=$(psqlq -c "SELECT filename FROM public.applied_migrations")
latest=0
for f in $recorded; do
  num=$((10#${f%%_*}))
  [ "$num" -gt "$latest" ] && latest=$num
done

pending=()
for f in $(all_files); do
  if [ "$((10#${f%%_*}))" -le "$latest" ]; then
    # Older and never recorded: warn only, it is applied by hand.
    grep -qxF "$f" <<<"$recorded" || echo "Not applied: $f"
    continue
  fi
  if is_held "$f"; then echo "held:    $f"; continue; fi
  pending+=("$f")
done

echo "Pending migrations: ${#pending[@]}"
printf '  %s\n' "${pending[@]+"${pending[@]}"}"
[ "$mode" = "plan" ] && exit 0

for f in "${pending[@]+"${pending[@]}"}"; do
  echo "Applying $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q --single-transaction \
    -f "$DIR/$f" -c "INSERT INTO public.applied_migrations (filename) VALUES ('$f');"
done

# Each file is recorded in the same transaction that applies it, and any error stops the script.
echo "Done: applied ${#pending[@]} migration(s)."
