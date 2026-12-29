import { constants, lstat, readFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { type SealSetup, tssUserSchema } from "@shared/secretSeal";

/** usermod changes the local account and group files, not directory-service memberships. */
export function tpmGroupStep(
  account: { username: string; uid: number; gid: number },
  device: { gid: number; mode: number },
  passwd: string,
  groups: string,
): SealSetup | undefined {
  const { username, uid, gid } = account;
  if (!tssUserSchema.safeParse(username).success || uid === 0) return;
  if ((device.mode & constants.S_IFMT) !== constants.S_IFCHR || (device.mode & 0o060) !== 0o060)
    return;
  const local = passwd.split("\n").find((line) => line.startsWith(`${username}:`));
  if (local?.split(":")[2] !== String(uid)) return;
  const group = groups.split("\n").find((line) => line.startsWith("tss:"));
  if (!group || group.split(":")[2] !== String(device.gid) || device.gid === 0) return;
  // A running session keeps its original groups until the next login.
  if (gid === device.gid || group.split(":")[3]?.split(",").includes(username))
    return { kind: "restart" };
  return { kind: "tss", user: username };
}

export function tpmLibraries(release: string): SealSetup | undefined {
  const id = /^ID=["']?([\w.-]+)["']?$/m.exec(release)?.[1];
  const version = Number(/^VERSION_ID=["']?(\d+)/m.exec(release)?.[1]);
  if ((id === "ubuntu" || id === "debian") && Number.isFinite(version)) {
    const t64 = version >= (id === "ubuntu" ? 24 : 13);
    return {
      kind: "libraries",
      packages: t64 ? "libtss2-esys-3.0.2-0t64 libtss2-rc0t64" : "libtss2-esys-3.0.2-0 libtss2-rc0",
    };
  }
  if (id && ["fedora", "rhel", "centos", "rocky", "almalinux", "arch"].includes(id))
    return { kind: "libraries", packages: "tpm2-tss" };
}

export async function linuxTpmSetup(reason: "access" | "libraries", device: string) {
  if (reason === "libraries") return tpmLibraries(await readFile("/etc/os-release", "utf8"));
  const [node, passwd, groups] = await Promise.all([
    lstat(device),
    readFile("/etc/passwd", "utf8"),
    readFile("/etc/group", "utf8"),
  ]);
  return tpmGroupStep(userInfo(), node, passwd, groups);
}
