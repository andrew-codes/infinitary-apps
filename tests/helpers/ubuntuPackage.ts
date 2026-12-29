import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundContext } from "../../src/core/helper/background";
import { hostEnv } from "../../src/core/hostEnv";
import { scratchDir } from "./scratchDirs";

/**
 * A Linux computer that runs Infinitary from its Ubuntu package, as the
 * package install order meets it there (docs/helper.md, "Installing its
 * package"): a real deb, a stand-in sudo that asks the account's password and
 * runs root's step, and the user's systemd that starts the work again.
 */

export const PASSWORD = "correct horse 7713";

/** A real Debian package, as `ar` makes one: small unless it carries `extra` bytes that do not compress. */
export function debFile(at: string, extra = 0): Buffer {
  const control = join(at, "control");
  const data = join(at, "data");
  mkdirSync(control);
  mkdirSync(data);
  writeFileSync(
    join(control, "control"),
    "Package: infinitary-test\nVersion: 0.1.29\nArchitecture: amd64\nMaintainer: Test <test@example.invalid>\nDescription: Package install order fixture\n",
  );
  writeFileSync(join(data, "payload"), "Infinitary package install order fixture\n");
  if (extra) writeFileSync(join(data, "extra"), randomBytes(extra));
  writeFileSync(join(at, "debian-binary"), "2.0\n");
  const options = { cwd: at, env: hostEnv() };
  execFileSync("tar", ["-czf", "control.tar.gz", "-C", control, "."], options);
  execFileSync("tar", ["-czf", "data.tar.gz", "-C", data, "."], options);
  execFileSync(
    "ar",
    ["-qcS", "infinitary.deb", "debian-binary", "control.tar.gz", "data.tar.gz"],
    options,
  );
  return readFileSync(join(at, "infinitary.deb"));
}

/**
 * A stand-in `sudo` for an account that is asked its password (`password`),
 * that sudo lets install nothing once it typed it (`not-a-sudoer`), that
 * sudo-rs refuses before it asks anything (`sudo-rs-refused`), whose
 * root step waits until the test lets it go (`held`), or that sudo lets run
 * root's step with no password (`no-password`), whose root step starts
 * reading its input only a second after the password (`slow-reader`), or
 * whose root step checks the deb it received only once the test lets it go
 * (`held-check`, by `release`). It reads the password as `sudo -S` does,
 * then runs root's step with stand-in `apt-get`, `loginctl`, `mktemp` and,
 * on a Mac or for a held check, `sha256sum`.
 */
export function standInSudo(account: Account) {
  const at = scratchDir("infinitary-package-order-");
  const bin = join(at, "bin");
  mkdirSync(bin);
  const q = (path: string) => `'${path}'`;
  const tool = (name: string, lines: string[]) =>
    writeFileSync(join(bin, name), ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 });
  tool("mktemp", [`exec /usr/bin/mktemp -d ${q(join(at, "root-XXXXXX"))}`]);
  // A Mac's own sha256sum reads no `--status`; Linux's real one runs after a held check's wait.
  const check =
    process.platform === "darwin"
      ? ['if [ "$1" = -c ]; then exec shasum -a 256 -c -s; fi', 'exec shasum -a 256 "$@"']
      : ["PATH=/usr/bin:/bin; export PATH", 'exec sha256sum "$@"'];
  if (process.platform === "darwin" || account === "held-check")
    tool("sha256sum", [
      ...(account === "held-check"
        ? [
            `n=0; while [ ! -f ${q(join(at, "go"))} ] && [ $n -lt 200 ]; do sleep 0.05; n=$((n+1)); done`,
          ]
        : []),
      ...check,
    ]);
  tool("apt-get", [
    'for arg in "$@"; do deb="$arg"; done',
    `cp "$deb" ${q(join(at, "installed.deb"))}`,
  ]);
  tool("loginctl", ["exit 0"]);
  const sudo = join(at, "sudo");
  writeFileSync(
    sudo,
    [
      "#!/bin/sh",
      `PATH=${q(`${bin}:/usr/bin:/bin`)}; export PATH`,
      `printf '%s\\n' "$*" >> ${q(join(at, "asked"))}`,
      '[ "$1 $2" = "-k -S" ] || exit 1',
      "shift 5",
      // sudo asks nothing of an account let run root's step with no password.
      ...(account === "no-password"
        ? [`tee ${q(join(at, "input"))} | SUDO_USER=sam "$@"`, "exit $?"]
        : []),
      // sudo-rs refuses an account outside sudoers before it asks anything.
      ...(account === "sudo-rs-refused"
        ? ["echo \"sudo: I'm sorry sam. I'm afraid I can't do that\" >&2", "exit 1"]
        : []),
      'printf "%s" "infinitary%password:" >&2',
      "IFS= read -r typed || exit 1",
      `if [ "$typed" != ${q(PASSWORD)} ]; then echo "Sorry, try again." >&2; exit 1; fi`,
      // Held: the first run past the password waits for `release`, then fails; later runs install.
      ...(account === "held"
        ? [
            `if [ ! -f ${q(join(at, "held"))} ]; then : > ${q(join(at, "held"))}`,
            `n=0; while [ ! -f ${q(join(at, "go"))} ] && [ $n -lt 200 ]; do sleep 0.05; n=$((n+1)); done; exit 1; fi`,
          ]
        : []),
      account === "not-a-sudoer"
        ? 'echo "sam is not in the sudoers file." >&2; exit 1'
        : account === "slow-reader"
          ? '(sleep 1; cat) | SUDO_USER=sam "$@"'
          : 'SUDO_USER=sam exec "$@"',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    sudo,
    release: () => writeFileSync(join(at, "go"), ""),
    /** Whether a held account's first run past the password is waiting for `release`. */
    holding: () => existsSync(join(at, "held")),
    installed: () =>
      existsSync(join(at, "installed.deb")) ? readFileSync(join(at, "installed.deb")) : null,
    /** Everything root's step was given on its input, for an account sudo asks no password of. */
    input: () => (existsSync(join(at, "input")) ? readFileSync(join(at, "input")) : null),
    /** Each root step sudo was asked to run, as its arguments. */
    asked: () =>
      existsSync(join(at, "asked")) ? readFileSync(join(at, "asked"), "utf8").trim() : "",
  };
}

export type Account =
  | "password"
  | "not-a-sudoer"
  | "sudo-rs-refused"
  | "held"
  | "no-password"
  | "slow-reader"
  | "held-check";

/** The user's own systemd, which starts the work's service again once its run ends. */
export function userSystemd(dataDir: string, homeDir: string): BackgroundContext {
  return {
    homeDir,
    dataDir,
    configHome: join(homeDir, ".config"),
    uid: 1000,
    flavor: "dev",
    runtime: () => "systemd",
    systemctl: async (args: readonly string[]) =>
      args.includes("show") ? { ok: true, output: "active\n" } : { ok: true, output: "" },
  } as BackgroundContext;
}
