#!/bin/bash
# One disposable cloud image and TPM state directory per run. Every phase
# starts a new kernel, session bus and keyring daemon on the same disk.
set -euo pipefail
case "$1" in
  noble|resolute)
    base="https://cloud-images.ubuntu.com/$1/current"
    image="$1-server-cloudimg-amd64.img"
    hash=256 ;;
  trixie)
    base=https://cloud.debian.org/images/cloud/trixie/latest
    image=debian-13-genericcloud-amd64.qcow2
    hash=512 ;;
  *) exit 2 ;;
esac
mode=user
if [[ $1 == noble ]]; then mode=device; fi
payload=$(realpath "$2")
work=$(mktemp -d)
vm='' chip=''
cleanup() {
  if [[ -n $vm ]]; then kill "$vm" 2>/dev/null || true; wait "$vm" || true; fi
  if [[ -n $chip ]]; then kill "$chip" 2>/dev/null || true; wait "$chip" || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
cd "$work"
curl -fsSL "$base/SHA${hash}SUMS" -o sums
curl -fsSL "$base/$image" -o "$image"
awk -v file="$image" '$2 == file || $2 == "*" file { print $1 "  " file }' sums | "sha${hash}sum" -c -
qemu-img resize -f qcow2 "$image" 12G
mkdir tpm
ssh-keygen -q -N '' -t ed25519 -f guest-key
cat > user-data <<EOF
#cloud-config
users:
  - name: sealcheck
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - $(cat guest-key.pub)
write_files:
  - path: /etc/infinitary-guest
    content: linux-secrets
EOF
cloud-localds seed.img user-data
cp /usr/share/OVMF/OVMF_VARS_4M.fd vars.fd
ssh_opts=(-F /dev/null -i guest-key -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=known -o ConnectTimeout=6 -o LogLevel=ERROR)
remote() { ssh "${ssh_opts[@]}" -p 2222 sealcheck@127.0.0.1 "$@"; }
last_boot=
boot() {
  local devices=()
  if [[ $1 != no-chip ]]; then
    swtpm socket --tpm2 --tpmstate dir=tpm --ctrl type=unixio,path=tpm.sock --terminate &
    chip=$!
    until [[ -S tpm.sock ]]; do kill -0 "$chip"; sleep 0.1; done
    devices=(-chardev 'socket,id=chrtpm,path=tpm.sock' -tpmdev 'emulator,id=chip,chardev=chrtpm' -device 'tpm-tis,tpmdev=chip')
  fi
  # Unlike host, the max CPU model also works without KVM.
  qemu-system-x86_64 -machine q35,accel=kvm:tcg -cpu max -m 2048 -smp 2 -display none -no-reboot -serial "file:$1.log" \
    -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
    -drive if=pflash,format=raw,file=vars.fd -drive "if=virtio,format=qcow2,file=$image" \
    -drive if=virtio,format=raw,file=seed.img,readonly=on -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22 "${devices[@]}" &
  vm=$!
  local deadline=$((SECONDS+600))
  until remote true 2>/dev/null; do
    if ! kill -0 "$vm" || ((SECONDS > deadline)); then tail -60 "$1.log"; exit 1; fi
    sleep 2
  done
  remote 'cloud-init status --wait'
  local id
  id=$(remote 'cat /proc/sys/kernel/random/boot_id')
  [[ -n $id && $id != "$last_boot" ]]
  last_boot=$id
  echo "$1: boot $id"
}
shutdown_guest() {
  remote 'sudo systemctl poweroff --no-block'
  wait "$vm"; vm=
  if [[ -n $chip ]]; then wait "$chip"; chip=; rm -f tpm.sock; fi
}

boot no-chip
remote 'tar -xzf -' < "$payload"
remote bash -s -- "$mode" <<'EOF'
set -euo pipefail
. /etc/os-release
echo "$PRETTY_NAME"
systemd-creds --version | head -1
apt=(sudo DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=180)
packages=(gnome-keyring libsecret-1-0 dbus-daemon tpm2-tools libtss2-tcti-device0t64 tpm-udev)
# Debian's server can reset a connection partway through a package, and apt
# then gives that package up with status 100, though its own retries may not
# have run. So the lists and packages download alone, up to three times.
# On Debian a refused list is only a warning, which the download then fails
# on, so each try refreshes the lists again. The install itself, which needs
# no network, runs once, so a failure to unpack or configure fails the job
# at once.
try=1
until "${apt[@]}" update -qq && "${apt[@]}" install -y --no-install-recommends --download-only "${packages[@]}"; do
  status=$?
  if ((try == 3)); then
    echo "Downloading the packages failed on all 3 tries." >&2
    exit "$status"
  fi
  try=$((try + 1))
  echo "Downloading the packages failed; trying again in 15 seconds (try $try of 3)." >&2
  sleep 15
done
"${apt[@]}" install -y --no-install-recommends "${packages[@]}"
if [[ $1 == device ]]; then sudo usermod -aG tss sealcheck; fi
umask 077
head -c 32 /dev/urandom | base64 | tr -d '\n' > .password
EOF
for phase in no-chip migrate locked recover recovered; do
  if [[ $phase != no-chip ]]; then
    boot "$phase"
    remote 'systemd-creds has-tpm2 && ls -l /dev/tpmrm0 && id'
  fi
  if [[ $phase == migrate ]]; then
    remote "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/missing-bus ./node guest.mjs alone $mode"
  fi
  remote dbus-run-session -- bash -s -- "$phase" "$mode" <<'EOF'
set -euo pipefail
case "$1" in
  no-chip|migrate) gnome-keyring-daemon --unlock --components=secrets < .password >/dev/null ;;
  *) gnome-keyring-daemon --daemonize --components=secrets >/dev/null ;;
esac
./node guest.mjs "$1" "$2"
EOF
  if [[ $phase == locked ]]; then
    remote 'sudo tpm2_clear -T device:/dev/tpmrm0 && echo "Cleared the guest TPM."'
  fi
  shutdown_guest
done
