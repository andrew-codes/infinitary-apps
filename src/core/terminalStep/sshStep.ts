import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Writable } from "node:stream";
import {
  type AdminOffer,
  type AdminResult,
  type AdminStep,
  singlePassword,
} from "@shared/adminStep";
import { REMOTE_LOGIN_TIME_LIMIT_MS } from "@shared/remoteLogin";
import { hostTrustSshOptions, knownHostsLine } from "../devices/hostTrust";
import { runSsh, SSH_FAILED, SSH_OPTIONS, type SshProgram } from "../devices/ssh";
import { writeSecret } from "../devices/ubuntuPackage";
import { refuseUnprintable, shellQuote } from "./wrapper";

/**
 * sudo -v and the reviewed command must have the same parent for sudo's
 * non-tty timestamp. eval takes exactly one quoted word. No command, even
 * one that reads stdin itself, inherits the password or permission pipe.
 */
function script({ terminal, user }: AdminStep, password: boolean, id: string): string {
  refuseUnprintable(terminal);
  const { command, folder, version } = terminal;
  // i18n-exempt: shell syntax and private protocol markers
  return [
    `test "$(id -un)" = ${shellQuote(user)} || exit 1`,
    ...(password
      ? [
          // NixOS installs its setuid wrapper outside /usr/bin. Never search the login PATH for the password reader.
          "if test -x /usr/bin/sudo; then verifier=/usr/bin/sudo; else verifier=/run/wrappers/bin/sudo; fi",
          `printf '%s\\n' verifying:${id}`,
          `"$verifier" -k </dev/null || exit 1`,
          `trap '"$verifier" -k </dev/null' EXIT`,
          `LC_ALL=C "$verifier" -S -p 'password:'${shellQuote(id)} -v || exit 1`,
        ]
      : []),
    `printf '%s\\n' ready:${id}`,
    `IFS= read -r permit && test "$permit" = run:${id} || exit 1`,
    "exec </dev/null",
    ...(folder ? [`cd ${shellQuote(folder)} || exit 1`] : []),
    ...(version
      ? [
          `test "$(git rev-parse HEAD)" = ${shellQuote(version)} || exit 1`,
          `edits=$(git status --porcelain) && test -z "$edits" || exit 1`,
        ]
      : []),
    `printf '%s\\n' running:${id}`,
    `eval ${shellQuote(command)} >/dev/null 2>&1`,
    `exit "$?"`,
  ].join("\n");
}

type Outcome = { result: AdminResult; exit: number | null };

/** Only the random prompt of the pinned session can take one password. SSH diagnostics never leave this function. */
export async function sshStep(
  ssh: SshProgram,
  offer: AdminOffer,
  password: Uint8Array,
  authorize: () => Promise<boolean>,
): Promise<Outcome> {
  const { step, address } = offer;
  const { key } = step;
  const secret = Buffer.from(password.buffer, password.byteOffset, password.length);
  let dir: string | undefined;
  let permitted = false;
  try {
    if (!key || step.platform === "win32" || !singlePassword(secret))
      return { result: "changed", exit: null };
    dir = await mkdtemp(join(tmpdir(), "infinitary-step-"));
    const file = join(dir, "known_hosts");
    await writeFile(file, `${knownHostsLine(address, key)}\n`, { mode: 0o600 });
    const id = randomUUID();
    const prompt = `password:${id}`;
    let sink: Writable | undefined;
    let verifying = false;
    let sent = false;
    let ready = false;
    let running = false;
    let changed = false;
    let close = () => {};
    const ran = await runSsh({
      ssh,
      address,
      // Verbose SSH repeats the command, including the prompt, on stderr. A
      // multiplexed socket would skip the host key check on this connection.
      options: [
        ...SSH_OPTIONS.filter((option) => option !== "-v"),
        "-o",
        "ControlPath=none",
        "-o",
        "LogLevel=ERROR",
        ...hostTrustSshOptions(file, address, key),
      ],
      command: ["/bin/sh", "-c", script(step, !!secret.length, id)],
      idleTimeoutMs: 30_000,
      timeoutMs: step.source.kind === "terminal" ? REMOTE_LOGIN_TIME_LIMIT_MS : 150_000,
      stdin: (input) =>
        new Promise<void>((resolve) => {
          sink = input;
          close = resolve;
          input.once("close", resolve);
        }),
      onStderr: (text) => {
        if (!sink || ready || !secret.length) return;
        if (sent) {
          if (text.indexOf(prompt) !== text.lastIndexOf(prompt)) close();
          return;
        }
        // sudo-rs keeps PAM's question. Matching just the nonce could answer a
        // different challenge if the stream split immediately before the bracket.
        const line = text.slice(text.lastIndexOf("\n") + 1);
        // i18n-exempt: sudo-rs's C-locale password prompt, never displayed
        if (line !== prompt && line !== `[sudo: ${prompt}] Password: `) return;
        sent = true;
        void writeSecret(secret, sink).catch(close);
        secret.fill(0);
      },
      onLine: (line, activity) => {
        if (line === `verifying:${id}`) verifying = true;
        if (line === `running:${id}` && permitted) running = true;
        if (!ready && line === `ready:${id}`) {
          activity.end();
          ready = true;
          secret.fill(0);
          void authorize()
            .then((ok) => {
              if (!ok) changed = true;
              else if (sink?.writable) {
                permitted = true;
                sink.write(`run:${id}\n`);
              }
            })
            .catch(() => {
              changed = true;
            })
            .finally(close);
        }
        return false;
      },
    });
    if (changed) return { result: "changed", exit: null };
    if (verifying && !ready && ran.stopped === "inactive")
      return { result: "password", exit: null };
    if (ran.stopped || ran.code === null || ran.code === SSH_FAILED)
      return { result: permitted ? "unknown" : "unreachable", exit: null };
    if (!running)
      return {
        result: ready ? "changed" : verifying || sent ? "password" : "unreachable",
        exit: null,
      };
    return { result: ran.code === 0 ? "done" : "failed", exit: ran.code };
  } catch {
    return { result: permitted ? "unknown" : "unreachable", exit: null };
  } finally {
    secret.fill(0);
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
