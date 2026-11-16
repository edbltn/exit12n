#!/usr/bin/env bash
# Take the publish lock for an environment, so two people (or agents) never publish it at once. Sourced by the
# scripts that publish through the fast lane (80-ship-a-fix.sh, 85-roll-back-a-release.sh):
#
#   . 07-take-the-publish-lock.sh; take_the_publish_lock riverside      (released when the script exits)
#
# The lock is a folder, made with mkdir (which either makes it or fails, never both): EXIT12N_PUBLISH_LOCK, or
# /tmp/exit12n-publish-<env>.lock. Inside, `owner` says who holds it and since when (EXIT12N_PUBLISHER names you; your
# login otherwise). While someone else holds it this waits and tries again every 30 seconds. A lock more than 15 minutes
# old is never taken or removed: whoever holds it may have died mid-publish, and a person should look. A lock whose
# owner file already names you (you took it by hand, for a publish of several steps) is used and left in place.
take_the_publish_lock() {
  local lock="${EXIT12N_PUBLISH_LOCK:-/tmp/exit12n-publish-$1.lock}" me="${EXIT12N_PUBLISHER:-$(whoami)}" waited=0
  while ! mkdir "$lock" 2>/dev/null; do
    if [ "$(head -1 "$lock/owner" 2>/dev/null | cut -d' ' -f1)" = "$me" ]; then echo "== the publish lock is already yours ($lock): using it, and leaving it for you to remove"; return 0; fi
    local age=$(( $(date +%s) - $(stat -f %m "$lock" 2>/dev/null || stat -c %Y "$lock" 2>/dev/null || date +%s) ))
    if [ "$age" -gt 900 ]; then
      echo "STOPPED: the publish lock $lock is $((age / 60)) minutes old (held by: $(cat "$lock/owner" 2>/dev/null || echo unknown)). Not taking it: ask whoever holds it, or the shepherd." >&2
      exit 5
    fi
    [ "$waited" -gt 0 ] || echo "== waiting for the publish lock (held by: $(cat "$lock/owner" 2>/dev/null || echo unknown))"
    sleep 30; waited=$((waited + 30))
  done
  echo "$me $(date -u +%Y-%m-%dT%H:%M:%SZ) pid $$" > "$lock/owner"
  PUBLISH_LOCK_TAKEN="$lock" PUBLISH_LOCK_WAITED="$waited"
  trap 'rm -rf "$PUBLISH_LOCK_TAKEN"' EXIT
  [ "$waited" -eq 0 ] || echo "== took the publish lock after $waited s"
}
