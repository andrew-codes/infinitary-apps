#!/usr/bin/env bash
# The branch check's Release notes step (ci.yml; docs/release-notes.md, "The
# release check"): `release-notes.ts change` as the batch will read it, the
# branch merged onto main's current version, so a rule main gained after the
# branch left it refuses the change here rather than in its batch.
#
#   bash scripts/release-notes-change.sh <main> <base>
#
# <main> is origin/main for a pushed branch, and HEAD^1 for a pull request's
# merge commit, which already holds main. <base> is the commit the change
# starts at, as the change-base action finds it: where the branch left main,
# or the batch's or practice version it is built on, as a held batch's fix is.
# Only a note added after <base> counts, however many commits the branch adds,
# since the batch makes one commit of them. It needs full history, a fetched
# <main> and plain Node; it takes about two seconds.
set -euo pipefail

usage='usage: release-notes-change.sh <main> <base>'
main=${1:?$usage}
base=${2:?$usage}

# Main is already in the branch: its own script and ledger are the merged ones.
if git merge-base --is-ancestor "$main" HEAD; then
  exec node scripts/release-notes.ts change --base "$base"
fi

source "$(dirname "${BASH_SOURCE[0]}")/merged-onto-main.sh"
merged_onto_main "$main" "Release notes" "$base"
if [[ -z $MERGED ]]; then
  exec node scripts/release-notes.ts change --base "$base"
fi
# The merged script reads its own checkout's ledger and git history.
node "$MERGED/scripts/release-notes.ts" change --base "$MERGED_BASE"
