import { createHash, randomBytes } from "node:crypto";
import type { BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolveCommitName } from "../workspace/commitName";
import { fetchFailureKind } from "../workspace/fetchFailure";
import { git, gitFailure } from "../workspace/git";
import { contains, pushAhead } from "./combine";

/**
 * The waiting batch's commits, sent to where the project lives while its changes wait
 * (docs/forge.md, "Sent ahead of a start"), so a start pushes a branch name and little else. One
 * ref a project, no branch or tag, names a kept commit: the files and the version sent, and
 * behind it every commit that version replaced. git sends again whatever is reachable only from a
 * commit it is not told of, so once the waiting commits are written again, those named behind the
 * new ones are what keeps the same files from going up twice.
 *
 * This clone keeps a ref of the same name at what the host took. It is written only after the
 * host took it and dropped before the host's ref is deleted, so whatever it names is there.
 */

/**
 * Outside `refs/heads/` and `refs/tags/`, as a practice version is (`PRACTICE_REF_PREFIX`), so it
 * starts no check run; and beside the practice versions rather than among them, since a project's
 * own checks may fetch each of those and would take all of this along.
 */
const AHEAD_REF_PREFIX = "refs/infinitary/waiting/";

/** Nobody waits for a send ahead, and the first one carries everything that waits. */
const AHEAD_TIMEOUT_MS = 5 * 60_000;

/**
 * The most replaced commits a kept commit names. A batch and the line behind it hold fewer; past
 * them stand versions written again since, and history the default branch dropped.
 */
const REPLACED_NAMED = 400;

/**
 * After this many refusals in a row a host is sent nothing ahead until the app starts again. One
 * alone may be a start's own push writing the same ref; each one sends the commits for nothing.
 */
const REFUSALS = 2;

/** A kept commit and the ref where the project lives that it goes to. */
export type Beside = { ref: string; commit: string };

export type AheadOwner = {
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
  /** One short turn at a project's record (`PracticeOwner.turn`). */
  turn: <T>(repoId: string, work: () => Promise<T>) => Promise<T>;
  now: () => number;
};

/** The start of a project's ref names at its present address: at another, nothing was sent. */
function addressPrefix(repo: RepoView): string {
  const address = createHash("sha256").update(repo.origin ?? "");
  return `${AHEAD_REF_PREFIX}${address.digest("hex").slice(0, 8)}-`;
}

const refOf = (record: BatchRecord, repo: RepoView): string | undefined =>
  record.practiced?.find((ref) => ref.startsWith(addressPrefix(repo)));

/** Read nothing more as sent to `ref`, before the host's own is deleted; any other ref is left. */
export async function forgetAhead(repoDir: string, ref: string): Promise<void> {
  if (ref.startsWith(AHEAD_REF_PREFIX)) await git(repoDir, ["update-ref", "-d", ref]);
}

type Sending = { next?: { repo: RepoView; head: string } | undefined; done: Promise<void> };

export class SentAhead {
  private readonly sends = new Map<string, Sending>();
  /** How often in a row the host at each address refused such a ref since the app started. */
  private readonly refusals = new Map<string, number>();

  constructor(private readonly host: AheadOwner) {}

  /** Send `head`, the waiting batch's newest version. Asked again meanwhile, only the last goes. */
  send(repo: RepoView, head: string): void {
    const under = this.sends.get(repo.id);
    if (under) {
      under.next = { repo, head };
      return;
    }
    const sending: Sending = { next: { repo, head }, done: Promise.resolve() };
    this.sends.set(repo.id, sending);
    sending.done = (async () => {
      for (let { next } = sending; next; { next } = sending) {
        sending.next = undefined;
        await this.sendOne(next.repo, next.head).catch((caught: unknown) =>
          console.warn("[batches] sending the waiting batch ahead:", gitFailure(caught)),
        );
      }
      this.sends.delete(repo.id);
    })();
  }

  /** The end of the sends under way for a project, or now with none. */
  settled(repoId: string): Promise<void> {
    return this.sends.get(repoId)?.done ?? Promise.resolve();
  }

  /** The ref still in use: while changes wait, and until a send to it ended, or it would come back. */
  kept(repo: RepoView): string | undefined {
    const record = this.host.record(repo.id);
    return record.line.length || this.sends.has(repo.id) ? refOf(record, repo) : undefined;
  }

  /** The project's ref where commits may have been sent ahead; undefined before the first send. */
  heldFor(repo: RepoView): string | undefined {
    return refOf(this.host.record(repo.id), repo);
  }

  /**
   * What goes to `ref` beside a batch branch at `head`, in the same push, where the commits were
   * written again since the last send, as when a batch merges and the next forms at once.
   * Undefined where the branch alone sends no more than what is new.
   */
  async beside(repo: RepoView, ref: string, head: string): Promise<Beside | undefined> {
    const held = await heldAt(repo.path, ref);
    if (!held || (await contains(repo.path, held, head))) return undefined;
    const replaced = await replacedBy(repo.path, held, head);
    if (!replaced.length) return undefined;
    return { ref, commit: await this.keep(repo, head, replaced) };
  }

  /** The host took `sent`. */
  async arrived(repo: RepoView, sent: Beside): Promise<void> {
    await git(repo.path, ["update-ref", sent.ref, sent.commit]);
  }

  private async sendOne(repo: RepoView, head: string): Promise<void> {
    const prefix = addressPrefix(repo);
    const refusals = this.refusals.get(prefix) ?? 0;
    if (refusals >= REFUSALS) return;
    const known = refOf(this.host.record(repo.id), repo);
    const held = known && (await heldAt(repo.path, known));
    if (held && (await contains(repo.path, held, head))) return;
    const replaced = held ? await replacedBy(repo.path, held, head) : [];
    const sent = {
      ref: known ?? `${prefix}${randomBytes(4).toString("hex")}`,
      commit: await this.keep(repo, head, replaced),
    };
    // Kept to delete before the push, so a push that never comes back is still deleted.
    const named = await this.host.turn(repo.id, async () => {
      const record = this.host.record(repo.id);
      if (!this.host.stillAt(repo) || !record.line.length) return false;
      if (!record.practiced?.includes(sent.ref))
        this.host.save(repo.id, {
          ...record,
          practiced: [...(record.practiced ?? []), sent.ref],
        });
      return true;
    });
    if (!named) return;
    try {
      await pushAhead({
        repoDir: repo.path,
        ...sent,
        ...(repo.origin ? { remote: repo.origin } : {}),
        timeoutMs: AHEAD_TIMEOUT_MS,
      });
    } catch (caught) {
      // git ends with 1 where the host answered and refused the ref, and 128 where it never answered.
      if (fetchFailureKind(caught) === "ref-update") this.refusals.set(prefix, refusals + 1);
      throw caught;
    }
    this.refusals.delete(prefix);
    await this.arrived(repo, sent);
  }

  /** `head`'s own files on `head`, with each of `replaced` named behind it. */
  private async keep(repo: RepoView, head: string, replaced: readonly string[]): Promise<string> {
    const { name, email } = await resolveCommitName(repo.path);
    const date = `${Math.floor(this.host.now() / 1000)} +0000`;
    return git(
      repo.path,
      [
        "commit-tree",
        `${head}^{tree}`,
        ...[head, ...replaced].flatMap((commit) => ["-p", commit]),
        "-m",
        // i18n-exempt: a commit message, English as every commit the app writes.
        "chore: keep the commits of the changes waiting for a batch",
      ],
      {
        env: {
          GIT_AUTHOR_NAME: name,
          GIT_AUTHOR_EMAIL: email,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_NAME: name,
          GIT_COMMITTER_EMAIL: email,
          GIT_COMMITTER_DATE: date,
        },
      },
    );
  }
}

/** The kept commit this clone holds at `ref`; undefined with none. */
function heldAt(repoDir: string, ref: string): Promise<string | undefined> {
  return git(repoDir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).catch(
    () => undefined,
  );
}

/**
 * The commits `held` keeps that `head` does not hold: those of the version it was kept for, then
 * those it names behind that. A start's version holds none of the changes still waiting after it,
 * so their files stand only behind it. Its own come first, since the cap would else drop by date,
 * and a change that fitted long ago has the oldest commit of all.
 */
async function replacedBy(repoDir: string, held: string, head: string): Promise<string[]> {
  const listed = await Promise.all(
    [`${held}^1`, `${held}^@`].map((from) =>
      git(repoDir, [
        "rev-list",
        "--first-parent",
        `--max-count=${REPLACED_NAMED}`,
        from,
        `^${head}`,
      ]),
    ),
  );
  const commits = listed.flatMap((some) => some.split("\n")).filter(Boolean);
  return [...new Set(commits)].slice(0, REPLACED_NAMED);
}
