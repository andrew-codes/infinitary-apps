#!/bin/bash
# fill.sh <system> <image> <packages dir> <out file> - makes the image one
# Linux package check installs in: the system's image from Docker Hub or, when
# it refuses, another registry (pull.sh), with the package lists and every
# package the check installs already downloaded into it, written as a
# `docker save` file at <out file> (docs/linux-packages.md, "The images").
#
# The check installs from those lists and files alone, so no check reads a
# mirror, retries a download or meets a registry's outage; this script is the
# one place that does, which is why it keeps the mirror switching and the
# retries the checks used to carry (scripts/apt-next-mirror.sh,
# scripts/package-check-attempts.sh). It writes <out file> only once every
# download passed, so a failed fill leaves the last image the caller kept.
#
# TOOLING names the checkout whose scripts/ holds those two helpers
# (default: the one this action is in), IMAGE_PULL_WAIT is pull.sh's.
#
# The system's package set mirrors what scripts/check-linux-package.sh
# installs: the package itself with its recommended packages, each secret
# store case's store alone, the release's own sudo, and, for the AppImage,
# the desktop libraries and the screen tools. A change to either list is a change to the other.
set -euo pipefail

system="${1:?usage: fill.sh <system> <image> <packages dir> <out file>}"
image="${2:?}"
packages="$(cd "${3:?}" && pwd)"
out="${4:?}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tooling="$(cd "${TOOLING:-$here/../../..}" && pwd)"
box="infinitary-fill-$system"
tag="infinitary-check-image/${image//[^A-Za-z0-9._-]/-}-$system:filled"

cleanup() { docker rm -f "$box" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

bash "$here/pull.sh" "$image"

# The Ubuntu mirrors, as scripts/check-linux-package.sh used to name them: the
# runner's own (GitHub's hosted images list it in /etc/apt/apt-mirrors.txt),
# then Azure's; the image's own archive comes last, inside the container.
mirrors=http://azure.archive.ubuntu.com/ubuntu/
if [[ -f /etc/apt/apt-mirrors.txt ]]; then
  mirrors="$(awk '$1 ~ /^http:\/\// { print $1 }' /etc/apt/apt-mirrors.txt | xargs) $mirrors"
  mirrors="$(echo "$mirrors" | xargs)"
fi

# pacman downloads as its own user inside a Landlock sandbox, which a process
# may enter only with no_new_privs or CAP_SYS_ADMIN. Arch's official image
# turns that part off (DisableSandboxFilesystem); menci/archlinuxarm leaves it
# on, so in a container with neither every download fails with "the Landlock
# ruleset could not be applied: Operation not permitted".
docker run -d --name "$box" --network host --security-opt no-new-privileges -e "UBUNTU_MIRRORS=$mirrors" \
  -v "$tooling/scripts:/fill/scripts:ro" -v "$packages:$packages:ro" \
  "$image" sleep infinity >/dev/null

in_box() { docker exec "$box" bash -euo pipefail -c "$1"; }
attempt() { in_box "/fill/scripts/package-check-attempts.sh 5m $1"; }

one() {
  local found
  found="$(find "$packages" -maxdepth 1 -name "$1" | head -n 1)"
  [[ -n "$found" ]] || { echo "fill.sh: no $1 in $packages" >&2; exit 1; }
  echo "$found"
}

case "$system" in
  ubuntu)
    deb="$(one '*.deb')"
    # The state apt reads in the check: the lists, the packages and the mirror
    # list in one folder, which the image's own clean-up must not empty.
    in_box "
      folder=/var/cache/infinitary-apt
      mkdir -p \$folder/archives/partial \$folder/lists/partial
      rm -f /etc/apt/apt.conf.d/docker-clean
      printf 'Dir::Cache::Archives \"%s/archives/\";\nDir::State::Lists \"%s/lists/\";\n' \$folder \$folder > /etc/apt/apt.conf.d/90-infinitary-check
      sources=/etc/apt/sources.list.d/ubuntu.sources
      # Ubuntu Ports, which the mirrors do not carry, keeps its own sources.
      if [[ -n \"\${UBUNTU_MIRRORS:-}\" && -f \$sources ]] && ! grep -q '^URIs:.*/ubuntu-ports' \$sources; then
        read -ra mirrors <<<\"\$UBUNTU_MIRRORS\"
        read -ra own <<<\"\$(sed -n 's/^URIs: *//p' \$sources | xargs)\"
        # apt tries mirrors of equal priority in a random order, so each line takes its own.
        printf '%s\n' \"\${mirrors[@]}\" \"\${own[@]}\" | awk '!seen[\$0]++ { printf \"%s\tpriority:%d\n\", \$0, ++n }' > \$folder/mirrors.txt
        sed -i \"s|^URIs: .*|URIs: mirror+file:\$folder/mirrors.txt|\" \$sources
      fi
      export DEBIAN_FRONTEND=noninteractive
      fetch() { /fill/scripts/apt-next-mirror.sh \$folder \"\$@\"; }
      fetch update -qq --error-on=any
      fetch install -y --download-only '$deb'
      # Ubuntu 24.04's sudo is the classic one; every later release's is sudo-rs.
      sudo=sudo-rs
      grep -qx 'VERSION_ID=\"24.04\"' /etc/os-release && sudo=sudo
      fetch install -y --download-only --no-install-recommends \$sudo
      # Each secret store case's store, where this release packages it.
      for store in gnome-keyring kwallet6 libkf5wallet-bin keepassxc-full keepassxc keepassxc-minimal; do
        if apt-cache show --no-all-versions \$store >/dev/null 2>&1; then
          fetch install -y --download-only --no-install-recommends \$store
        fi
      done"
    ;;
  fedora | appimage)
    in_box "printf 'keepcache=True\nmetadata_expire=never\n' >> /etc/dnf/dnf.conf"
    attempt "dnf -q makecache"
    if [[ "$system" == fedora ]]; then
      rpm="$(one '*.rpm')"
      attempt "dnf install -y --downloadonly --setopt=install_weak_deps=True '$rpm'"
      attempt "dnf install -y --downloadonly sudo shadow-utils util-linux"
      attempt "dnf install -y --downloadonly --setopt=install_weak_deps=False kf6-kwallet keepassxc"
    else
      attempt "dnf install -y --downloadonly gtk3 nss alsa-lib libXScrnSaver libXtst at-spi2-core mesa-libgbm libsecret libnotify xdg-utils util-linux"
      attempt "dnf install -y --downloadonly --setopt=install_weak_deps=False xdotool ImageMagick"
      attempt "dnf install -y --downloadonly git"
    fi
    ;;
  opensuse)
    rpm="$(one '*.rpm')"
    attempt "zypper --non-interactive --gpg-auto-import-keys refresh"
    in_box "zypper --non-interactive modifyrepo --keep-packages --all"
    attempt "zypper --non-interactive install --download-only --allow-unsigned-rpm '$rpm'"
    ;;
  arch)
    one '*.deb' >/dev/null
    attempt "pacman -Syuw --noconfirm"
    # The dependencies the recipe names; the check builds it with --nodeps and
    # installs the result, so pacman resolves them from the lists synced here.
    depends="$(in_box "source '$packages/aur/PKGBUILD'; echo \"\${depends[*]}\"")"
    attempt "pacman -Sw --noconfirm --needed base-devel $depends"
    # A package the check needs and the fill did not download fails there
    # rather than reaching a mirror.
    in_box "sed -i '/^\[options\]/a XferCommand = /bin/false' /etc/pacman.conf"
    ;;
  *)
    echo "fill.sh: no image for system '$system'" >&2
    exit 1
    ;;
esac

docker commit "$box" "$tag" >/dev/null
mkdir -p "$(dirname "$out")"
docker save "$tag" -o "$out.partial"
mv "$out.partial" "$out"
docker rmi -f "$tag" >/dev/null || true
echo "fill.sh: $image for $system filled, $(du -h "$out" | cut -f1)"
