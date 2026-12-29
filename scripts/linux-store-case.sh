#!/bin/bash
# linux-store-case.sh - installs the Ubuntu or Fedora package as root in a
# clean container, with the store a person may already have, and prints the
# secret stores installed before and after (docs/linux-packages.md, "A secret
# store"). scripts/check-linux-package.sh runs it and judges the result.
#
# usage: linux-store-case.sh <package file> <store already there>
#
#   none               no store
#   kwallet            KWallet's store package for this system
#   keepassxc-full     KeePassXC with its Secret Service
#   keepassxc-minimal  KeePassXC without it, where the system splits the two
#
# It prints "unavailable" for a store this system does not package, and
# otherwise three lines: "store: <the package put there first>",
# "before: <stores>" and "after: <stores>". Recommended packages and weak
# dependencies are on for the package, as a person's system has them, and
# off for the store put there first, so the store is the only one before.
#
# It installs from the image the check runs in, which the fill made with the
# package lists and every package this installs already in it
# (.github/actions/linux-check-image), so it asks no mirror and retries
# nothing: apt gets --no-download and dnf --cacheonly, resolving the
# package's dependencies against the filled lists, and a package the fill
# did not download fails here.
set -euo pipefail

PACKAGE="$1"
HAVE="$2"
STORES="gnome-keyring kwallet6 libkf5wallet-bin kf6-kwallet keepassxc keepassxc-full keepassxc-minimal"

if command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  packaged() { apt-cache show --no-all-versions "$1" >/dev/null 2>&1; }
  installed() { [[ "$(dpkg-query -W -f='${db:Status-Abbrev}' "$1" 2>/dev/null)" == ii* ]]; }
  put_there() {
    apt-get install -y --no-download --no-install-recommends "$1"
  }
  # apt-get --no-download installs only what apt's archives folder already
  # holds under apt's own name for it, <package>_<version>_<architecture>.deb
  # with an epoch's colon written %3a, and drops the rest, the package file's
  # own read in place among them: dpkg is then handed that bare name and
  # stops ("Internal Error, Pathname to install is not absolute"). So the
  # package goes there first under that name, as a link, since apt takes a
  # file there whose size matches.
  install_package() {
    local archives version
    eval "$(apt-config shell archives Dir::Cache::Archives/d)"
    version="$(dpkg-deb -f "$PACKAGE" Version)"
    ln -sf "$PACKAGE" "${archives}$(dpkg-deb -f "$PACKAGE" Package)_${version//:/%3a}_$(dpkg-deb -f "$PACKAGE" Architecture).deb"
    apt-get install -y --no-download "$PACKAGE"
  }
  case "$HAVE" in
    kwallet) choices="kwallet6 libkf5wallet-bin" ;;
    keepassxc-full) choices="keepassxc-full keepassxc" ;;
    keepassxc-minimal) choices="keepassxc-minimal" ;;
    *) choices="" ;;
  esac
else
  bounded_dnf() { local command="$1"; shift; timeout --kill-after=5s 5m dnf "$command" --cacheonly "$@"; }
  packaged() {
    local packages
    packages="$(bounded_dnf repoquery -q --available "$1")" || exit "$?"
    [[ -n "$packages" ]]
  }
  installed() { rpm -q "$1" >/dev/null 2>&1; }
  put_there() { bounded_dnf install -y --setopt=install_weak_deps=False "$1"; }
  install_package() { bounded_dnf install -y --setopt=install_weak_deps=True "$PACKAGE"; }
  case "$HAVE" in
    kwallet) choices="kf6-kwallet" ;;
    keepassxc-full) choices="keepassxc" ;;
    *) choices="" ;;
  esac
fi

stores() {
  local found=() name
  for name in $STORES; do
    if installed "$name"; then found+=("$name"); fi
  done
  echo "${found[*]}"
}

store=""
if [[ "$HAVE" != none ]]; then
  for choice in $choices; do
    if packaged "$choice"; then store="$choice"; break; fi
  done
  if [[ -z "$store" ]]; then
    echo "unavailable"
    exit 0
  fi
  put_there "$store" >&2
fi
before="$(stores)"
install_package >&2
after="$(stores)"
echo "store: $store"
echo "before: $before"
echo "after: $after"
