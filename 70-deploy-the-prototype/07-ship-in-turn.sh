#!/usr/bin/env bash
# What a ship (80-ship-a-fix.sh) and a rollback (85-roll-back-a-release.sh) share, sourced by both:
#
#   take_the_ship_turn ENV WHAT SCRIPT ARGS...   one ship or rollback of an environment at a time
#   serving_revision                             the API revision Cloud Run is sending traffic to
#   put_the_traffic_back MOVED_TO BEFORE LOOKED  after a flip that failed: the API's traffic goes beside the live pointer
#   give_the_go, need_the_go, use_the_go         a guarded environment (Exit 12N itself) ships only on a go
#
# The turn is a lock file, /tmp/exit12n-ship-turn-<env>.lock, which the kernel releases when the command ends, however it
# ends. Whoever holds it writes one line in it (who, what, since when); whoever waits is shown that line.
#
# Run as a command, it runs another in the environment's turn:
#
#   07-ship-in-turn.sh ENV COMMAND ARGS...       e.g. 07-ship-in-turn.sh staging 70-deploy-the-prototype/20-deploy-the-api.sh --env staging
#
# A full deploy by hand of an environment on the fast lane goes this way, so it never lands under a ship's gate, nor a
# ship under it. (The Actions' deploys cannot take a turn on this Mac; a ship meets them at its second look.)

# Who holds the turn, from the line in its lock file; a line whose command is gone (or no line: an older copy of the
# script writes none) is nobody's name.
turn_holder() {
  local line pid
  line="$(cat "$1" 2>/dev/null || true)"
  pid="$(printf '%s' "$line" | sed -n 's/.*pid \([0-9][0-9]*\).*/\1/p')"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then printf '%s' "$line"; else printf 'a command that wrote no line (an older copy of the script?)'; fi
}

# Wait for the environment's turn, then run SCRIPT ARGS holding it and exit with its status. When this process already
# holds the turn (SCRIPT, started by this function), write the holder's line and return. WHAT says what the turn is for
# ("commit abc1234"): the script is read from disk again once the turn comes, so if WHAT is another by then (someone
# committed in the checkout during the wait), nothing runs. EXIT12N_TURN_WAIT_S: how long to wait (two hours).
# EXIT12N_PUBLISHER: the name in the holder's line (the agent's; else the user's, with the checkout's folder beside it).
take_the_ship_turn() {
  local env="$1" what="$2" script="$3"; shift 3
  local turn="/tmp/exit12n-ship-turn-$env.lock" wait_s="${EXIT12N_TURN_WAIT_S:-7200}"
  if [ "${EXIT12N_IN_TURN:-}" = "$env" ]; then
    [ -n "${EXIT12N_TURN_ASKED:-}" ] || return 0   # a caller that says the turn is its own (the tests): nothing is written
    if [ "$what" != "${EXIT12N_TURN_WHAT:-$what}" ]; then
      echo "STOPPED: this turn was asked for $EXIT12N_TURN_WHAT and the checkout is now at $what: it moved during the wait. Nothing was done; run it again" >&2
      exit 1
    fi
    printf '%s (%s, %s, since %s, pid %s, in %s)\n' "${EXIT12N_PUBLISHER:-$(id -un)}" "$(basename "$script")" "$what" "$(date +%H:%M:%S)" "$$" "$PWD" > "$turn" 2>/dev/null || true
    echo "== the turn is ours after $(( $(date +%s) - EXIT12N_TURN_ASKED )) s"
    return 0
  fi
  local held=""
  lockf -s -k -t 0 "$turn" true 2>/dev/null || held="$(turn_holder "$turn")"
  echo "== asking for the ship turn of $env (one ship or rollback at a time: $turn)${held:+; it is held by $held}"
  local rc=0
  # (the holder's line is taken out again while the turn is still held, so it never outlives the turn)
  EXIT12N_TURN_ASKED="$(date +%s)" EXIT12N_TURN_WHAT="$what" EXIT12N_IN_TURN="$env" lockf -k -t "$wait_s" "$turn" \
    bash -c 'trap : INT TERM; "$@"; rc=$?; : > "$0"; exit $rc' "$turn" "$script" "$@" || rc=$?   # (an interrupt ends the command, not this: the line still goes)
  [ "$rc" != 75 ] || echo "STOPPED: no turn in $wait_s s; it is held by $(turn_holder "$turn")" >&2
  exit "$rc"
}

# The revision the API's traffic is on, asked of Cloud Run itself (a full deploy by hand is in no record). Needs SERVICE,
# REGION and PROJECT.
serving_revision() {
  gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format=json | python3 -c '
import json, sys
t = json.load(sys.stdin)["status"].get("traffic", [])
print(max(t, key=lambda x: x.get("percent", 0), default={}).get("revisionName", ""))'
}

# A command moved the API's traffic to MOVED_TO (from BEFORE), or was about to, and then could not flip the pointer it
# had looked at (generation LOOKED), or was interrupted before it did. The traffic goes beside whatever pointer is live now, and only if it is still where this command
# put it: if someone else moved it since (a rollback made in an emergency, while this ran), it is theirs and is left
# alone; if someone else's release is live by now, the traffic goes to the revision that release names; otherwise back
# to BEFORE. Needs SERVICE, REGION, PROJECT, ENVIRONMENT and the `releases` function.
put_the_traffic_back() {
  local moved_to="$1" before="$2" looked="$3" now_on live gen rev target
  now_on="$(serving_revision 2>/dev/null || true)"
  if [ -n "$now_on" ] && [ "$now_on" = "$before" ] && [ "$before" != "$moved_to" ]; then
    echo "the API's traffic is on $before, where it was: it had not been moved" >&2
    return 0
  fi
  if [ -n "$now_on" ] && [ "$now_on" != "$moved_to" ]; then
    echo "the API's traffic is on $now_on, not on $moved_to where this command put it: someone moved it since, and it is left alone" >&2
    return 0
  fi
  # (Cloud Run not saying where the traffic is, is no evidence that someone moved it: it is put back all the same)
  [ -n "$now_on" ] || echo "could not ask Cloud Run where the API's traffic is; taking it to be on $moved_to, where this command put it" >&2
  target="$before"
  live="$(releases current --env "$ENVIRONMENT" --with-generation 2>/dev/null || true)"
  gen="$(python3 -c 'import json, sys; print(json.loads(sys.argv[1])["generation"])' "$live" 2>/dev/null || true)"
  rev="$(python3 -c 'import json, sys; print(((json.loads(sys.argv[1])["payload"] or {}).get("api") or {}).get("revision") or "")' "$live" 2>/dev/null || true)"
  if [ -n "$gen" ] && [ "$gen" != "$looked" ] && [ -n "$rev" ]; then
    echo "someone else's release went live meanwhile, with the API on $rev: the traffic goes beside it" >&2
    target="$rev"
  fi
  if [ -z "$target" ] || [ "$target" = - ] || [ "$target" = "$moved_to" ]; then
    echo "the API's traffic stays on $moved_to" >&2
    return 0
  fi
  if gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$target=100" > /dev/null 2>&1; then
    echo "the API's traffic is back on $target, beside the pointer that is live" >&2
  else
    echo "!! THE API'S TRAFFIC IS STILL ON $moved_to: gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT --to-revisions $target=100" >&2
  fi
}

# An interrupt (Ctrl-C, a kill) between moving the API's traffic and flipping the pointer must not leave them apart with
# nothing said. The caller sets MOVED_TO just before it moves the traffic and empties it once the pointer is flipped;
# BEFORE and LOOKED are the names of its variables for the revision that was serving and the pointer's generation.
# In between, an interrupt puts the traffic back by the rule above and says so; either way the command ends with 130.
MOVED_TO=""
mind_an_interrupt() {
  local before_var="$1" looked_var="$2"
  # shellcheck disable=SC2064
  trap "interrupted $before_var $looked_var" INT TERM
}
interrupted() {
  trap '' INT TERM
  echo >&2
  if [ -n "$MOVED_TO" ]; then
    echo "INTERRUPTED after the API's traffic was sent to $MOVED_TO and before the pointer was flipped" >&2
    put_the_traffic_back "$MOVED_TO" "${!1:-}" "${!2:-}"
  else
    echo "INTERRUPTED; the API's traffic and the pointer are as they were" >&2
  fi
  exit 130
}

# A guarded environment (fast-lane.json: "confirm", Exit 12N's production) takes a ship or a rollback only on a go: one
# line, in a file only its owner reads (~/.config/exit12n/go-<env>, or under EXIT12N_GO_DIR), that says a token, what it
# is for (a commit, or "back" for a rollback) and when it was given. Giving it is the shepherd's step, on Eric's word
# ("ship it"): 80-ship-a-fix.sh --env production --grant COMMIT prints the token, which is then passed to the command
# that ships. A go is good for GO_FOR_S seconds and for one publish.
GO_FOR_S=1800
go_file() { printf '%s/go-%s' "${EXIT12N_GO_DIR:-$HOME/.config/exit12n}" "$1"; }

# give_the_go ENV WHAT: write the go and print its token.
give_the_go() {
  local file token
  file="$(go_file "$1")"
  mkdir -p "$(dirname "$file")"
  token="$(openssl rand -hex 8)"
  ( umask 077; printf '%s %s %s\n' "$token" "$2" "$(date +%s)" > "$file" )
  printf '%s\n' "$token"
}

# need_the_go ENV WHAT TOKEN: 0 when TOKEN is the token of a go given for WHAT that has not run out; else it says why
# and returns 1. Nothing is changed: use_the_go spends it, once the command has published.
need_the_go() {
  local env="$1" want="$2" given="$3" token="" what="" at=0
  if [ -z "$given" ]; then
    echo "REFUSED: $env takes the fast lane only on a go: Eric says \"ship it\", the shepherd gives the go (80-ship-a-fix.sh --env $env --grant COMMIT) and passes its token, and the command is run with --confirm TOKEN. Nothing was done" >&2
    return 1
  fi
  local file; file="$(go_file "$env")"
  [ ! -r "$file" ] || read -r token what at < "$file" || true
  case "$at" in ''|*[!0-9]*) at=0 ;; esac   # its time is digits, or it is no time (and the go has run out)
  if [ -z "$token" ]; then echo "REFUSED: no go has been given for $env (the shepherd gives it: 80-ship-a-fix.sh --env $env --grant COMMIT). Nothing was done" >&2; return 1; fi
  if [ "$given" != "$token" ]; then echo "REFUSED: that is not the token of the go that was given for $env. Nothing was done" >&2; return 1; fi
  if [ "$what" != "$want" ]; then echo "REFUSED: the go was given for ${what:0:7}, not for ${want:0:7}: a go is for one commit (or for going back). Nothing was done" >&2; return 1; fi
  if [ $(( $(date +%s) - ${at:-0} )) -gt "$GO_FOR_S" ]; then echo "REFUSED: the go has run out (it is good for $((GO_FOR_S / 60)) minutes): ask for another. Nothing was done" >&2; return 1; fi
  return 0
}

# use_the_go ENV: the go is spent.
use_the_go() { rm -f "$(go_file "$1")"; }

# Run as a command (not sourced): COMMAND in ENV's turn, ending with its status.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  [ $# -ge 2 ] || { echo "usage: 07-ship-in-turn.sh ENV COMMAND ARGS...  (runs COMMAND holding ENV's ship turn)" >&2; exit 2; }
  TURN_ENV="$1"; shift
  # a turn is an environment's: a name the fast lane does not have would lock a turn nobody else takes
  python3 -c 'import json, sys; sys.exit(0 if sys.argv[2] in json.load(open(sys.argv[1]))["envs"] else 1)' "$(cd "$(dirname "$0")" && pwd)/fast-lane.json" "$TURN_ENV" 2>/dev/null \
    || { echo "07-ship-in-turn.sh: $TURN_ENV is not one of the fast lane's environments (fast-lane.json): no turn was taken and nothing was run" >&2; exit 2; }
  take_the_ship_turn "$TURN_ENV" "$*" "$0" "$TURN_ENV" "$@"
  exec "$@"
fi
