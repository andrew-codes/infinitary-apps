#!/bin/bash
# gh-patience.sh - how the release's shell steps ask GitHub through gh while
# a rate limit may be spent. scripts/publish-release-asset.sh and release.yml's
# reads of what each place holds source it (docs/alpha.md, "Published bytes
# never change").
#
# Both tap keys share one account's hourly limit with everything else that
# account does, and alpha run 52026433086 failed on it six minutes before it
# reset. A refusal for a spent limit did nothing, so any command it answered,
# a write included, is safe to send again.
#
#   patient_gh <gh arguments>
#       gh, sent again once GitHub takes requests after a spent limit. Prints
#       gh's output only when it succeeds; GH_SAID holds its last error.
#   release_assets <repo> <tag>
#       the names of a release's files, one a line. Returns 1 only when
#       GitHub says there is no such release, and 2 when it said neither.
#   tag_named <repo> <tag>
#       the tag's full name, with the same returns for a tag.
#   held_release upload|download <repo> <tag> <gh arguments>
#       the same for a release already read or made.
#
# RELEASE_WAIT_UNTIL, in epoch seconds, is when every wait must have ended:
# a job sets it inside its own time limit. A limit that resets later fails at
# once, as does every other refusal.

: "${RELEASE_WAIT_UNTIL:=$(($(date +%s) + 3600))}"
GH_SAID=""

# HTTP 429, or a 403 that names a rate limit: the hourly one ("API rate limit
# exceeded for ...") or a burst's ("You have exceeded a secondary rate limit").
# Any other 403 is about the request itself.
limit_refused() {
  grep -E 'HTTP (403|429)([^0-9]|$)' <<<"$GH_SAID" | grep -qiE 'HTTP 429|rate limit'
}

# When GitHub takes requests again, in epoch seconds, or nothing when it names
# no time. gh prints no header of the answer it was refused with, so this asks
# for the limits, which never counts against the hourly one. A limit read
# after its reset names the next hour's, so only a spent one counts.
named_reset() {
  local answer after
  answer="$(gh api -i rate_limit --jq '.resources.core | select(.remaining == 0) | .reset' 2>/dev/null | tr -d '\r')" || true
  after="$(sed -nE 's/^[Rr]etry-[Aa]fter: *([0-9]+)$/\1/p' <<<"$answer")"
  if [[ -n "$after" ]]; then
    echo $(($(date +%s) + after))
  else
    grep -xE '[0-9]+' <<<"$answer" || true
  fi
}

# Waits until the time GitHub names, or <seconds> when it names none; fails
# when that is later than the job can wait.
wait_for_github() {
  local seconds="$1" reset now
  reset="$(named_reset)"
  now="$(date +%s)"
  if [[ -n "$reset" ]] && ((reset > now)); then seconds=$((reset - now + 1)); fi
  if ((now + seconds > RELEASE_WAIT_UNTIL)); then
    echo "gh-patience: GitHub takes requests again in ${seconds}s, later than this job can wait" >&2
    return 1
  fi
  echo "gh-patience: waiting ${seconds}s for GitHub, then asking again" >&2
  sleep "$seconds"
}

patient_gh() {
  local errors out status pause=60
  errors="$(mktemp)"
  while :; do
    status=0
    out="$(gh "$@" 2>"$errors")" || status=$?
    GH_SAID="$(cat "$errors")"
    [[ -z "$GH_SAID" ]] || echo "$GH_SAID" >&2
    if ((status == 0)) || ! limit_refused || ! wait_for_github "$pause"; then break; fi
    # A burst's limit may name no time: GitHub asks for a minute, then longer each time.
    pause=$((pause * 2))
  done
  rm -f "$errors"
  ((status == 0)) || return "$status"
  [[ -z "$out" ]] || printf '%s\n' "$out"
}

# A server error says nothing about what was asked for, so the read is sent again.
read_or_missing() {
  local pause=30
  until patient_gh api "$@"; do
    [[ "$GH_SAID" != *"(HTTP 404)"* ]] || return 1
    [[ "$GH_SAID" =~ HTTP\ 5[0-9][0-9] ]] && wait_for_github "$pause" || return 2
    pause=$((pause * 2))
  done
}

# It asks the API rather than `gh release view`, which also looks for a draft
# and answers "release not found" when GitHub refused the read of the
# published release but found no draft (gh 2.96).
release_assets() { read_or_missing "repos/$1/releases/tags/$2" --jq '.assets[].name'; }

# The ref itself, since commits/<tag> also answers for a branch of that name.
tag_named() { read_or_missing "repos/$1/git/ref/tags/$2" --jq .ref; }

# gh reads the release before it uploads or downloads, through the lookup
# above, so its "release not found" may be a refusal: the release is read
# again, which waits a spent limit out, and while it is there the command is
# sent again, three times at most.
held_release() {
  local verb="$1" repo="$2" tag="$3" left
  shift 3
  for left in 3 2 1 0; do
    if patient_gh release "$verb" "$tag" --repo "$repo" "$@"; then return 0; fi
    [[ "$left" != 0 && "$GH_SAID" == "release not found" ]] || return 1
    release_assets "$repo" "$tag" >/dev/null || return 1
  done
}
