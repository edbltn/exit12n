#!/usr/bin/env bash
# Run one heavy command (a full test suite or a production build) alone on this Mac, once there is memory for it.
#
#   00-set-up/50-wait-for-room.sh <command> [args...]      (npm test and npm run build go through it)
#
# On 2026-11-21 one vitest run's eleven workers reached 26.8 GB beside the agents' sessions and the Mac ran out of
# memory (investigator case 2026-11-21-out-of-memory-restart). So, in order:
#   1. while ~/.local/bin/memory-tight says memory is tight (exit 0), wait, checking every 30 s, for up to an hour;
#   2. take the machine's one lock for full suites and builds, /tmp/exit12n-vitest.lock (EXIT12N_HEAVY_LOCK moves it),
#      waiting up to two hours (EXIT12N_HEAVY_LOCK_WAIT, seconds) for whoever holds it; then run the command.
# A command already inside the lock runs at once: EXIT12N_HEAVY_LOCK_HELD is set for everything this starts, and a
# caller that took the lock by hand (lockf ... /tmp/exit12n-vitest.lock npm test) is found among its ancestors, so the
# lock is never waited for twice. In CI (CI set) or without lockf, the command just runs.
# Background runs belong in their own process group, stopped with kill -- -PGID, never by killing direct children.
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: $0 <command> [args...]" >&2; exit 2; }
LOCK="${EXIT12N_HEAVY_LOCK:-/tmp/exit12n-vitest.lock}"

if [ -n "${EXIT12N_HEAVY_LOCK_HELD:-}" ] || [ -n "${CI:-}" ] || ! command -v lockf >/dev/null 2>&1; then exec "$@"; fi

pid=$PPID
while [ -n "$pid" ] && [ "$pid" -gt 1 ]; do
  case "$(ps -o command= -p "$pid" 2>/dev/null || true)" in *lockf*"$LOCK"*) export EXIT12N_HEAVY_LOCK_HELD=1; exec "$@";; esac
  pid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ' || true)"
done

TIGHT="${EXIT12N_MEMORY_TIGHT:-$HOME/.local/bin/memory-tight}"
if [ -x "$TIGHT" ]; then
  waited=0
  while "$TIGHT" >/dev/null 2>&1; do
    [ "$waited" -eq 0 ] && echo "50-wait-for-room: memory is tight ($TIGHT); waiting before: $*" >&2
    [ "$waited" -ge 3600 ] && { echo "50-wait-for-room: memory still tight after an hour; not starting: $*" >&2; exit 75; }
    sleep 30; waited=$((waited + 30))
  done
fi

export EXIT12N_HEAVY_LOCK_HELD=1
exec lockf -k -t "${EXIT12N_HEAVY_LOCK_WAIT:-7200}" "$LOCK" "$@"
