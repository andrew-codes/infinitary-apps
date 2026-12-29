#!/bin/bash
# publish-release-asset.sh - puts one signed zip and its .sha256 sidecar on a
# GitHub release without ever replacing published bytes (docs/alpha.md "The
# signed channel workflow"). release.yml runs it for the product
# repository's private release (the record) and then for the public tap's.
#
# usage: publish-release-asset.sh adopt|match <repo> <tag> <zip>
#
# A release that does not exist yet is created first: TITLE, NOTES_FILE,
# TARGET (the commit or branch a new tag is cut at), PRERELEASE=true for an
# alpha, LATEST=false to keep it off the repository's "latest" badge. GitHub
# never shows a prerelease as latest, but --latest=false alone only declines
# to mark a full release: while no release is marked, GitHub shows the
# newest full release as latest anyway. So a full release kept off the
# badge first marks the release showing now, and checks it still shows once
# the new one exists, marking it again if it moved. The record's release goes
# on its tag when the tag is already there and names SOURCE_COMMIT: GitHub
# lets a run's own token release on such a tag, but make neither a tag nor a
# release naming a commit whose workflow files differ from main's
# (docs/alpha.md, "When main's workflow files changed"). A create GitHub answers
# with a server error is read back, and created once more only while the
# release is still missing. A spent rate limit is waited out, and only
# GitHub's own answer that a release is missing makes one
# (scripts/gh-patience.sh). Then, when the release already carries the zip
# - a retry of the same release, whose rebuild never reproduces the same
# bytes - the published bytes win:
#
#   adopt  the record: the release's tag must name SOURCE_COMMIT, and the
#          published zip is fetched back and becomes this run's artifact;
#   match  every further copy: the published zip must be byte-identical to
#          <zip>, or the release fails.
#
# Nothing is uploaded with --clobber. A missing sidecar is uploaded for the
# artifact; a present one must name exactly its checksum.
#
# Writes zip=<the artifact now published>, sha256=<its checksum> and
# state=uploaded|identical|adopted to GITHUB_OUTPUT (stdout without one).
# Environment: GH_TOKEN for gh, WORK (a scratch directory), the fields above,
# and RELEASE_WAIT_UNTIL, when a wait for GitHub must have ended.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/gh-patience.sh"

MODE="${1:-}"
REPO="${2:-}"
TAG="${3:-}"
ZIP="${4:-}"

fail() {
  echo "publish-release-asset: FAIL: $1" >&2
  exit 1
}

[[ "$MODE" == adopt || "$MODE" == match ]] && [[ -n "$REPO" && -n "$TAG" && -f "$ZIP" ]] \
  || fail "usage: publish-release-asset.sh adopt|match <repo> <tag> <zip>"
: "${WORK:?Missing WORK}"
ZIP_NAME="$(basename "$ZIP")"
OUTPUT="${GITHUB_OUTPUT:-/dev/stdout}"

sha_of() { shasum -a 256 "$1" | awk '{print $1}'; }

# The release the repository shows as latest, as "<id> <tag>", or nothing
# when it has no full release to show.
latest_release() {
  local latest full
  if latest="$(patient_gh api "repos/$REPO/releases/latest" --jq '"\(.id) \(.tag_name)"')"; then
    echo "$latest"
    return
  fi
  full="$(patient_gh api --paginate "repos/$REPO/releases?per_page=100" \
    --jq '.[] | select(.draft == false and .prerelease == false) | .tag_name')" \
    || fail "could not read $REPO's releases"
  [[ -z "$full" ]] || fail "could not read which release $REPO shows as latest"
}
mark_latest() { patient_gh api --method PATCH "repos/$REPO/releases/${1%% *}" -f make_latest=true >/dev/null; }

# Whether REPO holds TAG, with ASSETS then naming its files. An answer that
# says neither fails: taken as a missing release, it would make a second one
# or lose the bytes already published.
read_release() {
  local status=0
  ASSETS="$(release_assets "$REPO" "$TAG")" || status=$?
  ((status < 2)) || fail "GitHub did not say whether $REPO holds the release $TAG"
  return "$status"
}
has_asset() { grep -qxF -- "$1" <<<"$ASSETS"; }

# Whether REPO holds TAG as a tag, released or not.
has_tag() {
  local status=0
  tag_named "$REPO" "$TAG" >/dev/null || status=$?
  ((status < 2)) || fail "GitHub did not say whether $REPO holds the tag $TAG"
  return "$status"
}
check_tag_source() {
  local commit
  : "${SOURCE_COMMIT:?Missing SOURCE_COMMIT}"
  commit="$(patient_gh api "repos/$REPO/commits/$TAG" --jq .sha)"
  [[ "$commit" == "$SOURCE_COMMIT" ]] \
    || fail "$REPO's tag $TAG names $commit, not this release's source $SOURCE_COMMIT"
}

# GitHub can answer a create with a server error (HTTP 5xx) whether or not
# it made the release; an alpha's record once met HTTP 500 with nothing
# made. So after a server error the release is read again and, only while
# it is still missing, created once more. Any other failure, or a second
# one, fails the run.
create_release() {
  if patient_gh release create "$TAG" "${CREATE[@]}"; then return; fi
  if [[ "$MODE" == adopt && "$GH_SAID" == *"HTTP 403: Resource not accessible by integration"* ]]; then
    echo "::error title=GitHub refused the release's tag::This run's token may not tag $TARGET while main's .github/workflows/ files differ from that commit's. With a GitHub sign-in that may change workflow files, make the tag $TAG on that commit, then re-run this run's failed jobs; what was signed is kept (docs/alpha.md, \"When main's workflow files changed\")." >&2
  fi
  grep -qE 'HTTP 5[0-9]{2}([^0-9]|$)' <<<"$GH_SAID" || fail "GitHub refused creating $REPO's release $TAG"
  if read_release; then
    echo "publish-release-asset: GitHub answered a server error, but $REPO holds $TAG" >&2
  else
    echo "publish-release-asset: GitHub answered a server error and $REPO holds no $TAG; creating it again" >&2
    patient_gh release create "$TAG" "${CREATE[@]}" || fail "GitHub did not create $REPO's release $TAG"
  fi
}

if ! read_release; then
  : "${TITLE:?Missing TITLE}" "${NOTES_FILE:?Missing NOTES_FILE}" "${TARGET:?Missing TARGET}"
  CREATE=(--repo "$REPO" --title "$TITLE" --notes-file "$NOTES_FILE")
  if [[ "$MODE" == adopt ]] && has_tag; then
    check_tag_source
    # Without --verify-tag, a tag deleted since the read would be made at main's tip.
    CREATE+=(--verify-tag)
  else
    CREATE+=(--target "$TARGET")
  fi
  [[ "${PRERELEASE:-false}" == true ]] && CREATE+=(--prerelease)
  [[ "${LATEST:-}" == false ]] && CREATE+=(--latest=false)
  HOLD_LATEST=false
  KEEP_LATEST=""
  if [[ "${LATEST:-}" == false && "${PRERELEASE:-false}" != true ]]; then
    HOLD_LATEST=true
    KEEP_LATEST="$(latest_release)"
    [[ -z "$KEEP_LATEST" ]] || mark_latest "$KEEP_LATEST"
  fi
  create_release
  if [[ -n "$KEEP_LATEST" ]]; then
    if [[ "$(latest_release)" != "$KEEP_LATEST" ]]; then
      mark_latest "$KEEP_LATEST"
      [[ "$(latest_release)" == "$KEEP_LATEST" ]] \
        || fail "$REPO shows $(latest_release) as latest, not ${KEEP_LATEST#* }, after creating $TAG"
    fi
    echo "publish-release-asset: $REPO still shows ${KEEP_LATEST#* } as latest" >&2
  elif [[ "$HOLD_LATEST" == true ]]; then
    echo "publish-release-asset: $REPO had no full release, so GitHub shows $TAG as latest" >&2
  fi
fi

[[ "$MODE" != adopt ]] || check_tag_source

ARTIFACT="$ZIP"
LOCAL_SHA="$(sha_of "$ZIP")"
if has_asset "$ZIP_NAME"; then
  PUBLISHED="$WORK/published"
  rm -rf "$PUBLISHED" && mkdir -p "$PUBLISHED"
  held_release download "$REPO" "$TAG" --pattern "$ZIP_NAME" --dir "$PUBLISHED"
  PUBLISHED_SHA="$(sha_of "$PUBLISHED/$ZIP_NAME")"
  if [[ "$PUBLISHED_SHA" == "$LOCAL_SHA" ]]; then
    STATE=identical
  elif [[ "$MODE" == adopt ]]; then
    ARTIFACT="$PUBLISHED/$ZIP_NAME"
    STATE=adopted
  else
    fail "$REPO $TAG already carries $ZIP_NAME with sha256 $PUBLISHED_SHA, not $LOCAL_SHA; published bytes never change"
  fi
  # A copy that only proved the bytes the same leaves the machine at once:
  # a retry checks every file on every place, and a hosted machine's disk
  # holds no second copy of each (alpha run 44253811550's retry ran out).
  [[ "$STATE" != identical ]] || rm -rf "$PUBLISHED"
else
  # No --clobber: an asset that appeared since the listing fails the upload.
  held_release upload "$REPO" "$TAG" "$ZIP"
  STATE=uploaded
fi
SHA256="$(sha_of "$ARTIFACT")"

SIDECAR="$WORK/sidecar"
rm -rf "$SIDECAR" && mkdir -p "$SIDECAR"
if has_asset "$ZIP_NAME.sha256"; then
  held_release download "$REPO" "$TAG" --pattern "$ZIP_NAME.sha256" --dir "$SIDECAR"
  read -r SIDECAR_SHA SIDECAR_NAME <"$SIDECAR/$ZIP_NAME.sha256"
  [[ "$SIDECAR_SHA" == "$SHA256" && "$SIDECAR_NAME" == "$ZIP_NAME" ]] \
    || fail "$REPO $TAG's $ZIP_NAME.sha256 names $SIDECAR_SHA $SIDECAR_NAME, not $SHA256 $ZIP_NAME"
else
  printf '%s  %s\n' "$SHA256" "$ZIP_NAME" >"$SIDECAR/$ZIP_NAME.sha256"
  held_release upload "$REPO" "$TAG" "$SIDECAR/$ZIP_NAME.sha256"
fi

{
  echo "zip=$ARTIFACT"
  echo "sha256=$SHA256"
  echo "state=$STATE"
} >>"$OUTPUT"
echo "publish-release-asset: $REPO $TAG carries $ZIP_NAME ($STATE, sha256 $SHA256)" >&2
