#!/bin/bash
# check-bundled-git.sh - the app's own git in a built bundle (git integration
# phase 2, docs/forge.md "The app's own git"): both architectures' trees, and
# the one-file directory that puts that git first on a crewmate's search
# path, whose launcher must be a compiled program for both chips, never a
# script (INF-2173: macOS 26 keeps a kernel buffer for each script a
# script-started tool runs). The launcher must answer `git --version` with an
# empty environment - no search path and no INFINITARY_GIT_DIR - the way a
# program that clears the environment starts it, which runs the tree beside it
# for the machine running the check; the other tree is checked for its
# architecture. Prints the version on success.
#
# Run by scripts/verify-app.sh (every release gate) and by the package smoke
# in verify.yml on the dev bundle.
#
#   check-bundled-git.sh <app>
set -euo pipefail

APP_DIR="${1:-}"
fail() {
  echo "verify-app: FAIL: $1" >&2
  exit 1
}
[[ -n "$APP_DIR" && -d "$APP_DIR" ]] || fail "usage: check-bundled-git.sh <app>"
APP_DIR="${APP_DIR%/}"

GIT_SHIM="$APP_DIR/Contents/Resources/git-bin/git"
[[ -x "$GIT_SHIM" ]] \
  || fail "the app's git directory (Contents/Resources/git-bin/git) is missing or not executable"
GIT_SHIM_KIND="$(file -b "$GIT_SHIM")"
[[ "$GIT_SHIM_KIND" == *Mach-O*universal*arm64* && "$GIT_SHIM_KIND" == *x86_64* ]] \
  || fail "the app's git launcher (Contents/Resources/git-bin/git) is not a program for both arm64 and x86_64: $GIT_SHIM_KIND"
for GIT_ARCH in arm64 x64; do
  GIT_TREE="$APP_DIR/Contents/Resources/git/darwin-$GIT_ARCH"
  [[ -x "$GIT_TREE/bin/git" ]] \
    || fail "the app's git for $GIT_ARCH (Contents/Resources/git/darwin-$GIT_ARCH/bin/git) is missing or not executable"
  GIT_SLICE="$GIT_ARCH"
  [[ "$GIT_ARCH" == x64 ]] && GIT_SLICE=x86_64
  [[ "$(file -b "$GIT_TREE/bin/git")" == *Mach-O*"$GIT_SLICE"* ]] \
    || fail "the app's git for $GIT_ARCH is not a $GIT_SLICE Mach-O: $(file -b "$GIT_TREE/bin/git")"
done
VERSION="$(env -i "$GIT_SHIM" --version 2>&1)" \
  || fail "the app's git did not run: $VERSION"
[[ "$VERSION" == "git version "* ]] \
  || fail "the app's git answered '$VERSION', not a git version"
echo "$VERSION"
