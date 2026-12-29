# Sourced by the branch check's steps that read a branch as its batch will:
# the branch merged onto main's current version (scripts/release-notes-change.sh,
# scripts/languages-on-main.sh; docs/testing.md, "A pushed branch").
#
#   merged_onto_main <main> <label> [<base>]
#
# Writes the merge as objects only (git merge-tree), checks it out beside the
# working copy, so later steps still see the branch alone, and sets MERGED to
# that checkout's folder, removed when the calling shell exits. MERGED_BASE is
# the commit to measure the branch's own changes from there: <main>, or, when
# <base> is a batch's or practice version main does not hold, that version
# merged onto <main>, so neither main's newer commits nor the changes that
# version carries read as the branch's own. When the branch, or that version,
# does not merge onto <main> without conflicts it leaves MERGED empty and
# prints a notice titled <label>: such a branch cannot join a batch as it is,
# so the caller reads it alone. Any other git failure, such as an older file
# it could not download, prints an error titled <label> and fails the step:
# reading the branch alone then would pass it without the comparison. Call it
# as a plain command, never in a condition, so `set -e` still stops on a
# failed step inside it.

# Prints a commit holding <tree> whose parents are the two versions it merges.
# commit-tree needs a name; the commit is never pushed or kept.
merge_commit() {
  GIT_AUTHOR_NAME=ci GIT_AUTHOR_EMAIL=ci@localhost GIT_COMMITTER_NAME=ci GIT_COMMITTER_EMAIL=ci@localhost \
    git commit-tree "$1" -p "$(git rev-parse "$2")" -p "$(git rev-parse "$3")" -m "$3 merged onto $2"
}

# Reports git's failure as an error titled <label> and fails with its status.
# git answers 1 for a no (`merge-base --is-ancestor`) or a conflict
# (`merge-tree --write-tree`), so only a status above 1 is a failure.
git_failed() {
  echo "::error title=$1::git $2 failed with status $3, so the branch could not be read merged onto main; run the check again." >&2
  return "$3"
}

merged_onto_main() {
  local main=$1 label=$2 base=${3:-$1} tree merged status
  MERGED=
  MERGED_BASE=$main
  status=0
  git merge-base --is-ancestor "$base" "$main" || status=$?
  if ((status > 1)); then
    git_failed "$label" merge-base "$status"
    return
  fi
  if ((status == 1)); then
    status=0
    tree=$(git merge-tree --write-tree --no-messages "$main" "$base") || status=$?
    if ((status > 1)); then
      git_failed "$label" merge-tree "$status"
      return
    fi
    if ((status == 1)); then
      echo "::notice title=$label::The version this branch is built on, $base, does not merge onto $main without conflicts, so the branch is read as it stands."
      return 0
    fi
    MERGED_BASE=$(merge_commit "$tree" "$main" "$base")
  fi
  status=0
  tree=$(git merge-tree --write-tree --no-messages "$MERGED_BASE" HEAD) || status=$?
  if ((status > 1)); then
    git_failed "$label" merge-tree "$status"
    return
  fi
  if ((status == 1)); then
    echo "::notice title=$label::This branch does not merge onto $main without conflicts, so it is read as it stands; bring it up to date to read it with main's."
    return 0
  fi
  merged=$(merge_commit "$tree" "$MERGED_BASE" HEAD)
  # The real path: a script that runs only when it is the program started, as
  # release-notes.ts does, compares its own path with the one named, and under
  # a linked temp folder, as macOS's is, it would run nothing and pass.
  MERGED=$(cd "$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/merged-onto-main.XXXXXX")" && pwd -P)
  trap 'git worktree remove --force "$MERGED" >/dev/null 2>&1 || rm -rf "$MERGED"' EXIT
  git worktree add --quiet --detach "$MERGED" "$merged"
}
