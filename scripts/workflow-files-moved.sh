#!/bin/bash
# workflow-files-moved.sh - the files under .github/workflows/ that differ
# between a commit and main's newest version, one a line, or nothing.
#
# GitHub lets a run's own token make a tag, or a release naming a commit,
# only while that commit's workflow files are main's (docs/alpha.md, "When
# main's workflow files changed"). GitHub's page names files the commit adds
# or modifies; a file only main has is listed here too, since GitHub does not
# say how it takes one and a refusal at a run's end costs a whole build.
#
# usage: workflow-files-moved.sh <commit>       (run in a clone with main as origin/main)
set -euo pipefail

git diff --no-ext-diff --no-renames --name-only origin/main "${1:?Missing the commit}" -- .github/workflows/
