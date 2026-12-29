import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ServedMessage, ServedState } from "../orchestrator/seat";
import type { SessionClock } from "../session/bounds";
import type { PersonalResourceDigests } from "../session/personalResources";
import type { ContractStamp, SessionRenewal } from "../session/session";
import type {
  SessionMirrorOutcome,
  SessionRecordEntry,
  SessionRecordStore,
  SessionSidecarRecord,
} from "../storage/sessionRecordStore";
import { cutCopyOf } from "./claudeCutCopy";
import type { ClaudeTranscriptLookup } from "./claudeTranscript";
import { chainTo, PrefixDigest, type PrefixFingerprint } from "./prefixDigest";

/** A message a rolling session pushed to its client, and whether a turn took it in. */
export type Pushed = {
  uuid: string;
  kind: "prompt" | "steer";
  text: string;
  acked: boolean;
  /** The order its owner gave it, which its read names (`input_read`). */
  order?: string;
};

type ContractRecord = Extract<SessionSidecarRecord, { kind: "contract" }>;

/**
 * A rolling Claude session's durable record, by session id: the app's copy
 * of the client's own transcript (`SessionRecordStore`), brought up to it at
 * every boundary the session names, and the sidecar stamps beside it - the
 * contract each session started under, and where each prompt and its steers
 * landed. The session keeps the id and the turn; this keeps what is written.
 */
export class ClaudeSessionRecord {
  /** The fingerprint of the recorded chain each prompt was appended to, read as it grows. */
  private readonly prefix: PrefixDigest;
  private readonly mirrors = new Set<Promise<void>>();
  /** The client's transcript stopped extending the app's copy, and the log says so. */
  private divergedNoted = false;

  constructor(
    readonly store: SessionRecordStore,
    private transcripts: ClaudeTranscriptLookup,
    private readonly clock: SessionClock,
    private readonly note: (line: string) => void,
  ) {
    this.prefix = new PrefixDigest((entry) => store.json(entry as SessionRecordEntry));
  }

  /** The Claude Code folder whose transcripts this record reads. */
  get clientFolder(): string {
    return this.transcripts.configDir;
  }

  /** Read the client's transcripts in another folder from now on. */
  follow(transcripts: ClaudeTranscriptLookup): void {
    this.transcripts = transcripts;
  }

  /** Where the client keeps a session's transcript, or null when it has none. */
  clientTranscript(sessionId: string): string | null {
    return this.transcripts.read(sessionId);
  }

  /** Whether the client has a transcript of the session, looked for wherever it can be. */
  async clientHolds(sessionId: string): Promise<boolean> {
    return (await this.transcripts.find(sessionId)) !== null;
  }

  /**
   * Bring the app's copy up to the client's transcript: an idle boundary's
   * durable record. A client a renewal left behind finishes its own id's copy.
   */
  mirror(sessionId: string): void {
    void this.bringUp(sessionId);
  }

  /** Resolves, never rejecting, once a copy pass that started after the call is done. */
  bringUp(sessionId: string): Promise<void> {
    const source = this.clientTranscript(sessionId);
    if (!source) return this.refreshMirror(sessionId);
    return this.tracked(this.copyTranscript(sessionId, source));
  }

  /**
   * The same pass with the main thread waiting for it, for a read that
   * must see the copy whole at once (the seat's turn close, `servedState`).
   * A client whose file is not found yet is looked up and copied later, as
   * before; a pass that outlasts its wait leaves the copy as it stands.
   */
  mirrorNow(sessionId: string): void {
    const source = this.clientTranscript(sessionId);
    if (!source) {
      void this.refreshMirror(sessionId);
      return;
    }
    try {
      this.noteOutcome(this.store.mirrorNow(sessionId, source));
    } catch (caught) {
      this.copyFailed(caught);
    }
  }

  refreshMirror(sessionId: string): Promise<void> {
    return this.tracked(
      this.transcripts.find(sessionId).then(
        (source) => this.copyTranscript(sessionId, source),
        (caught: unknown) => {
          this.note(`the transcript lookup failed: ${String(caught)}`);
        },
      ),
    );
  }

  /** Resolves once every copy pass asked before the call is done (a retirement's final copy waits for them). */
  async settled(): Promise<void> {
    await Promise.all(this.mirrors);
  }

  /** A session id is done with: its parsed entries are never read again, and its copy on disk stays. */
  release(sessionId: string): void {
    this.store.release(sessionId);
    this.prefix.release();
    this.divergedNoted = false;
  }

  /**
   * The seat's turn close reads where its prompt landed (`locate`), and the
   * prefix fingerprint covers its whole recorded chain. Once a recorded
   * session opens and again while each turn runs, the copy is read and the
   * chain hashed a line at a time, so the close parses and hashes only what
   * the turn added (INF-2408). `current` says the session still runs under
   * this id once the read lands.
   */
  async readAhead(sessionId: string, current: () => boolean): Promise<void> {
    try {
      await this.store.catchUp(sessionId);
      // A session that ended or moved to a new id let go of this copy's entries.
      if (!current() || !this.store.holdsParsed(sessionId)) return;
      const { entries, byUuid } = this.store.index(sessionId);
      const leaf = entries.findLast((entry) => typeof entry.uuid === "string");
      if (leaf) await this.prefix.prime(chainTo(byUuid, leaf.uuid as string));
    } catch (caught) {
      this.note(`the transcript could not be read ahead of the turn's end: ${String(caught)}`);
    }
  }

  /**
   * Whether a session must start over under a new id, and for what: the
   * prompt array it would serve is not the one its client started under.
   * The client resumes a session on the system prompt it recorded at its
   * start (its `prompt_snapshot`), whatever it is handed, so a changed array
   * reaches no request on resume (measured on 2.1.283). It records each
   * tool's description there too and serves a tool it had with the recorded
   * one (measured on 2.1.295), and it serves the tool list it recorded as
   * well: a tool it lacked never arrives and a tool gone is still offered
   * (measured on 2.1.306). So a stamp that fingerprints each tool also
   * starts over when a tool the session had is described differently or a
   * tool came or went - or, when its start named no tool of its own (a
   * seat's from before seats did), when the whole tool surface moved. A
   * session the client has not recorded starts on whatever it is served,
   * and a session with no contract has nothing to compare. A recorded
   * session with no contract stamped before its first prompt started under
   * one nothing vouches for - a crewmate's from before crewmates were
   * stamped - and starts over too. A client that took a prompt
   * (`tookPrompt`) has recorded the session even when its file has not
   * landed yet (it writes on its own schedule, and on exit).
   */
  changedSinceStart(
    sessionId: string,
    stamp: ContractStamp | undefined,
    instructionsSha: string | undefined,
    tookPrompt: boolean,
  ): Omit<SessionRenewal, "from"> | undefined {
    if (!stamp || (!tookPrompt && this.clientTranscript(sessionId) === null)) return undefined;
    const started = this.startedUnder(sessionId);
    if (!started) return { changed: ["prompt"] };
    const changed: ("prompt" | "instructions")[] = [];
    const words = started.prompt_sha !== stamp.promptSha;
    const tools = toolsChanged(started, stamp);
    if (words || tools) changed.push("prompt");
    if (started.instructions_sha !== instructionsSha) changed.push("instructions");
    if (changed.length === 0) return undefined;
    if (!words && !tools) return { changed };
    // Whether it was an update is known only when both builds are.
    const known = started.build !== undefined && stamp.build !== undefined;
    return {
      changed,
      parts: {
        ...(known ? { update: started.build !== stamp.build } : {}),
        ...(tools ? { tools: true as const } : {}),
        ...(words ? { words: true as const } : {}),
      },
    };
  }

  /**
   * The cut copy of a session (`claudeCutCopy.ts`) under `to`, written where
   * the client resumes from; false when there is nothing worth cutting.
   * `ready` is waited for between judging the cut and making it, so a session
   * kept whole never lets go of its client, and again once it is made; it
   * answers whether to go on, and a no leaves no copy behind. The
   * copy takes the contract its original started under, which is the prompt
   * the client recorded in the lines carried over.
   */
  async cut(from: string, to: string, ready: () => Promise<boolean>): Promise<boolean> {
    const source = this.clientTranscript(from);
    if (!source || !cutCopyOf(await readFile(source), from, to)) return false;
    if (!(await ready())) return false;
    // Read again: the client writes the last of its transcript as it exits.
    const transcript = await readFile(source);
    const copy = cutCopyOf(transcript, from, to);
    if (!copy || this.clientTranscript(from) !== source) return false;
    const started = this.startedUnder(from);
    const opened = join(dirname(source), `${to}.jsonl`);
    let kept = false;
    try {
      await this.store.begin(to, copy.text, [
        ...(started ? [started] : []),
        { kind: "cut", at: this.clock.now(), from, lines: copy.lines },
      ]);
      await writeFile(opened, copy.text, { flag: "wx", mode: 0o600 });
      kept = await ready();
    } finally {
      if (!kept) {
        await rm(opened, { force: true });
        await this.store.discard(to);
      }
    }
    return kept;
  }

  personalAtStart(sessionId: string): PersonalResourceDigests | undefined {
    const started = this.store.sidecar(sessionId).find((record) => record.kind === "served");
    return started?.kind === "served" ? started.personalResources : undefined;
  }

  async stampContract(
    sessionId: string,
    stamp: ContractStamp | undefined,
    instructionsSha: string | undefined,
  ): Promise<void> {
    if (!stamp) return;
    const recorded = this.store
      .sidecar(sessionId)
      .filter((record) => record.kind === "contract")
      .at(-1);
    if (
      recorded?.version === stamp.version &&
      recorded.prompt_sha === stamp.promptSha &&
      recorded.tools_sha === stamp.toolsSha &&
      recorded.instructions_sha === instructionsSha &&
      JSON.stringify(recorded.tool_shas) === JSON.stringify(stamp.tools) &&
      recorded.build === stamp.build
    ) {
      return;
    }
    await this.store.stamp(sessionId, {
      kind: "contract",
      at: this.clock.now(),
      version: stamp.version,
      prompt_sha: stamp.promptSha,
      ...(instructionsSha ? { instructions_sha: instructionsSha } : {}),
      tools_sha: stamp.toolsSha,
      ...(stamp.tools ? { tool_shas: { ...stamp.tools } } : {}),
      ...(stamp.build ? { build: stamp.build } : {}),
    });
  }

  /**
   * The durable join for a settled prompt: the ids the client acknowledged
   * each message by, which is how its transcript names them (the prompt as
   * its own entry, a folded steer as an attachment naming it as its source).
   */
  stampServed(
    sessionId: string,
    pushed: Pushed[],
    personalDigests: PersonalResourceDigests | undefined,
  ): void {
    const [first] = pushed;
    const asStamp = (entry: Pushed) => ({ textSha256: sha256(entry.text), uuid: entry.uuid });
    void this.store
      .stamp(sessionId, {
        kind: "served",
        ...(personalDigests ? { personalResources: personalDigests } : {}),
        at: this.clock.now(),
        prompt: first?.kind === "prompt" && first.acked ? asStamp(first) : null,
        steers: pushed.filter((entry) => entry.acked && entry.kind === "steer").map(asStamp),
      })
      .catch((error: unknown) => this.note(`the served stamp was not written: ${String(error)}`));
  }

  private inputEntry(sessionId: string, uuid: string): SessionRecordEntry | undefined {
    const { entries, byUuid } = this.store.index(sessionId);
    return (
      byUuid.get(uuid) ??
      entries.findLast(
        (entry) =>
          entry.type === "attachment" &&
          (entry.attachment as { source_uuid?: unknown } | undefined)?.source_uuid === uuid,
      )
    );
  }

  async hasRecordedInput(sessionId: string, uuid: string): Promise<boolean> {
    try {
      await this.bringUp(sessionId);
      return this.inputEntry(sessionId, uuid) !== undefined;
    } catch (caught) {
      this.note(String(caught));
      return false;
    }
  }

  /**
   * Where a prompt and its steers landed in the recorded transcript: the
   * prompt is recorded under the uuid the session gave it, a steer folded
   * into a running turn under an attachment naming that uuid as its source.
   * The prefix is the chain of recorded entries the prompt was appended to.
   * A message the copy does not hold keeps null locations, never a guess.
   */
  locate(sessionId: string, pushed: Pushed[]): ServedState {
    const { byUuid } = this.store.index(sessionId);
    const asServed = (message: Pushed): ServedMessage & { found: boolean } => {
      const entry = message.acked ? this.inputEntry(sessionId, message.uuid) : undefined;
      const parent = entry?.parentUuid;
      return {
        textSha256: sha256(message.text),
        entryId: entry?.uuid ?? null,
        parentEntryId: typeof parent === "string" ? parent : null,
        found: entry !== undefined,
      };
    };
    const [first, ...rest] = pushed;
    const prompt =
      first?.kind === "prompt" && first.acked
        ? (() => {
            const { found, ...served } = asServed(first);
            return {
              ...served,
              prefix: found ? this.prefixOf(chainTo(byUuid, served.parentEntryId)) : null,
            };
          })()
        : null;
    const steers = (first?.kind === "prompt" ? rest : pushed)
      .filter((entry) => entry.acked)
      .map((entry) => {
        const { found: _found, ...served } = asServed(entry);
        return served;
      });
    return { sessionFile: this.store.transcriptPath(sessionId), prompt, steers };
  }

  /** The chain's fingerprint, or null when the copy could not be read for it: a turn closes either way. */
  private prefixOf(chain: SessionRecordEntry[]): PrefixFingerprint | null {
    try {
      return this.prefix.of(chain);
    } catch (caught) {
      // i18n-exempt: a line in the app's log
      this.note(`the prompt's prefix could not be read: ${String(caught)}`);
      return null;
    }
  }

  /**
   * The model the client swapped a session off, read from the app's copy of
   * its transcript: the first session-wide refusal fallback it recorded
   * (`model_refusal_fallback`, `scope` absent on an older client). Undefined
   * when the session never fell back.
   */
  swappedFrom(sessionId: string): string | undefined {
    const entry = this.store
      .index(sessionId)
      .entries.find(
        (each) =>
          each.type === "system" &&
          each.subtype === "model_refusal_fallback" &&
          each.scope !== "local" &&
          typeof each.originalModel === "string",
      );
    return entry ? (entry.originalModel as string) : undefined;
  }

  /**
   * The contract the client started a session under: the newest one stamped
   * before its first served prompt. With no served prompt on the record (a
   * stamp that never landed), the first one, so a doubt starts over rather
   * than resuming on a stale prompt; with none before it, undefined.
   */
  private startedUnder(sessionId: string): ContractRecord | undefined {
    const records = this.store.sidecar(sessionId);
    const firstServed = records.findIndex((record) => record.kind === "served");
    const contracts = (firstServed === -1 ? records : records.slice(0, firstServed)).filter(
      (record): record is ContractRecord => record.kind === "contract",
    );
    return firstServed === -1 ? contracts[0] : contracts.at(-1);
  }

  private tracked(pending: Promise<void>): Promise<void> {
    const done = pending.finally(() => this.mirrors.delete(done));
    this.mirrors.add(done);
    return done;
  }

  private async copyTranscript(sessionId: string, source: string | null): Promise<void> {
    try {
      this.noteOutcome(await this.store.mirror(sessionId, source));
    } catch (caught) {
      this.copyFailed(caught);
    }
  }

  private copyFailed(caught: unknown): void {
    this.note(`the transcript copy failed: ${String(caught)}`);
  }

  private noteOutcome(outcome: SessionMirrorOutcome): void {
    // Said once: every tick while the client stays attached finds it again.
    if (outcome.kind === "diverged" && !this.divergedNoted) {
      this.divergedNoted = true;
      this.note("the client's transcript no longer extends the app's copy; the copy is kept");
    }
  }
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * The tools a resumed client would serve are not the ones it is handed: a
 * tool both fingerprints name is described differently now, or one names
 * a tool the other lacks. A stamp that names no tool of its own has
 * nothing to say. A start recorded before its role named each tool (a
 * seat's from before seats did) names only the whole surface: one that
 * moved since may have reworded a tool the session had, so it counts as
 * changed.
 */
function toolsChanged(
  started: Pick<ContractRecord, "tools_sha" | "tool_shas">,
  stamp: ContractStamp,
): boolean {
  const current = stamp.tools;
  if (!current) return false;
  const recorded = started.tool_shas;
  if (!recorded) return started.tools_sha !== stamp.toolsSha;
  const names = Object.keys(current);
  return (
    names.length !== Object.keys(recorded).length ||
    names.some((name) => recorded[name] !== current[name])
  );
}
