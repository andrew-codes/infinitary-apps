import type {
  CardLinkInputCounts,
  CardLinkInput as CardLinkInputView,
  CardLinkNoteRemoved,
  LinkNote,
  LinkVoter,
} from "@shared/cardLinkInput";
import { ReadDrain } from "@shared/readOrder";
import { fromBase64url, shareKeys, unsealJson } from "@shared/share/sealing";
import { type SharedCard, sharedNoteSchema } from "@shared/share/sharedCard";
import { parseDocument } from "htmlparser2";
import { WebSocket } from "ws";
import type {
  CardLinkInputStore,
  KeptBallot,
  NoteRow,
  SharedRow,
  VoteRow,
} from "./cardLinkInputStore";
import type { CardLinkRow, CardLinkStore } from "./cardLinkStore";
import type { OwnerItems, ServiceAnswer } from "./shareService";
import { ballotsOf } from "./voteQuestions";

/**
 * What came in from a card's links (docs/card-links.md, "What came in from the link"): votes and notes people left on
 * the page, kept on the first mate's computer and shown only to the author's windows.
 *
 * Strangers' words come in here and go out only to a window's From the link view: this module and its store are read by
 * the dispatcher's two window requests alone, never by a prompt, search, report, task record or agent tool
 * (`cardLinkInput.reach.bounded.test.ts` checks every importer). Use in my reply copies a note into the person's unsent
 * message in their window; only their own send carries it on.
 *
 * Each open link keeps one owner connection to the share service. A message on it is only a sign that something
 * changed: the owner read that follows is the whole truth, so a vote or note made while the computer slept or the
 * connection was down arrives on the next read, and nothing arrives twice. New input changes counts and raises no card
 * and no notification.
 */

/** How long the app waits after a live message before reading, so a burst of votes takes one read. */
const READ_AFTER_MS = 100;
/**
 * The owner connection's keep-alive. The service's runtime answers only the bare text `ping`, with a bare `pong`,
 * without waking or billing the link; a JSON `{t:"ping"}` would wake it and be refused as a bad message.
 */
const PING_MS = 30_000;
const PING = "ping";
/** Reconnecting waits this long, doubling to the most, after a connection drops. */
const RETRY_FIRST_MS = 1_000;
const RETRY_MOST_MS = 60_000;
/** The service closes with these when reconnecting cannot help: the link ended, or the owner key is wrong. */
const FINAL_CLOSES: ReadonlySet<number> = new Set([4000, 4003]);

export type LiveSocket = {
  send: (data: string) => void;
  close: () => void;
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: unknown) => void): unknown;
  on(event: "close", listener: (code: number) => void): unknown;
  on(event: "error", listener: (error: unknown) => void): unknown;
};

export type CardLinkInputDeps = {
  store: CardLinkInputStore;
  links: Pick<CardLinkStore, "open" | "get">;
  client: {
    items: (id: string, owner: string) => Promise<ServiceAnswer<OwnerItems>>;
    removeNote: (id: string, owner: string, note: string) => Promise<ServiceAnswer<null>>;
    liveUrl: (id: string) => string;
  };
  /** Whether a card is still kept; input for a card Purge task data removed goes with it. */
  cardKept: (cardId: string) => boolean;
  now: () => number;
  emit: (counts: CardLinkInputCounts) => void;
  openSocket?: (url: string) => LiveSocket;
  setTimer?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
};

type Connection = {
  linkId: string;
  socket: LiveSocket | undefined;
  retryMs: number;
  retry: ReturnType<typeof setTimeout> | undefined;
  ping: ReturnType<typeof setInterval> | undefined;
  stopped: boolean;
};

const squeeze = (text: string) => text.replace(/\s+/g, " ").trim();

type TextNode = { type: string; name?: string; data?: string; children?: TextNode[] };

/** A copy's words as the page shows them, squeezed: what a note's excerpt is looked for in. */
export function copyText(html: string): string {
  const out: string[] = [];
  const walk = (nodes: readonly TextNode[]) => {
    for (const node of nodes) {
      if (node.type === "text") out.push(node.data ?? "");
      else if (node.name !== "script" && node.name !== "style") walk(node.children ?? []);
    }
  };
  walk((parseDocument(html) as unknown as TextNode).children ?? []);
  return squeeze(out.join(" "));
}

export class CardLinkInput {
  private readonly connections = new Map<string, Connection>();
  private readonly reads = new ReadDrain();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Per card, grows with every change; seeded from the clock so a window open across a restart reads again. */
  private readonly revisions = new Map<string, number>();
  private readonly firstRevision: number;
  private stopped = false;

  constructor(private readonly deps: CardLinkInputDeps) {
    this.firstRevision = deps.now();
  }

  private timer(run: () => void, ms: number) {
    return (this.deps.setTimer ?? setTimeout)(run, ms);
  }

  private clear(timer: ReturnType<typeof setTimeout> | undefined) {
    if (timer !== undefined) (this.deps.clearTimer ?? clearTimeout)(timer);
  }

  counts(): CardLinkInputCounts {
    return {
      cards: this.deps.store.counts().map((row) => ({
        ...row,
        revision: this.revisions.get(row.cardId) ?? this.firstRevision,
      })),
    };
  }

  private changed(cardId: string): void {
    this.revisions.set(cardId, Math.max(this.deps.now(), (this.revisions.get(cardId) ?? 0) + 1));
    this.deps.emit(this.counts());
  }

  /**
   * A link's copy was sent, by Create link or Update link: what it offers votes on is kept under its digests, and the
   * link's connection opens.
   */
  async shared(row: CardLinkRow, shared: Pick<SharedCard, "html" | "buttons">): Promise<void> {
    const linkKey = fromBase64url(row.linkKey);
    if (!linkKey) return;
    const ballots = await ballotsOf(await shareKeys(linkKey), shared);
    this.deps.store.shared({
      linkId: row.id,
      cardId: row.cardId,
      version: row.version,
      text: copyText(shared.html),
      ballots,
      createdAt: row.createdAt,
    });
    this.changed(row.cardId);
    this.sync();
  }

  /** Opens a connection for each open link and closes those of links that ended. */
  sync(): void {
    if (this.stopped) return;
    const open = new Set(this.deps.links.open(this.deps.now()).map((row) => row.id));
    for (const [linkId, connection] of this.connections)
      if (!open.has(linkId)) this.drop(connection);
    for (const linkId of open) if (!this.connections.has(linkId)) this.connect(linkId);
  }

  private drop(connection: Connection): void {
    connection.stopped = true;
    this.clear(connection.retry);
    if (connection.ping !== undefined) clearInterval(connection.ping);
    try {
      connection.socket?.close();
    } catch {
      // A socket that failed to open has nothing to close.
    }
    this.connections.delete(connection.linkId);
  }

  private connect(linkId: string, retryMs = RETRY_FIRST_MS): void {
    const row = this.deps.links.get(linkId);
    if (!row) return;
    const connection: Connection = {
      linkId,
      socket: undefined,
      retryMs,
      retry: undefined,
      ping: undefined,
      stopped: false,
    };
    this.connections.set(linkId, connection);
    let socket: LiveSocket;
    try {
      socket = (this.deps.openSocket ?? openWebSocket)(this.deps.client.liveUrl(linkId));
    } catch {
      this.later(connection);
      return;
    }
    connection.socket = socket;
    socket.on("open", () => {
      connection.retryMs = RETRY_FIRST_MS;
      socket.send(JSON.stringify({ t: "hello", owner: row.owner }));
      connection.ping = setInterval(() => {
        try {
          socket.send(PING);
        } catch {
          // The close that follows reconnects.
        }
      }, PING_MS);
      // The welcome is a change as any other, so the read that follows catches up on what came while away.
      this.soon(linkId);
    });
    socket.on("message", (data) => {
      if (!signalsChange(data)) return;
      this.soon(linkId);
    });
    socket.on("error", () => {});
    socket.on("close", (code) => {
      if (connection.ping !== undefined) clearInterval(connection.ping);
      if (connection.stopped || this.connections.get(linkId) !== connection) return;
      if (FINAL_CLOSES.has(code)) {
        this.connections.delete(linkId);
        return;
      }
      this.later(connection);
    });
  }

  private later(connection: Connection): void {
    if (connection.stopped) return;
    const wait = connection.retryMs;
    connection.retry = this.timer(() => {
      if (connection.stopped || this.connections.get(connection.linkId) !== connection) return;
      this.connections.delete(connection.linkId);
      if (this.deps.links.get(connection.linkId))
        this.connect(connection.linkId, Math.min(wait * 2, RETRY_MOST_MS));
    }, wait);
  }

  /** The computer woke: every connection opens again at once, and each read catches up. */
  resumed(): void {
    for (const connection of [...this.connections.values()]) this.drop(connection);
    this.sync();
  }

  private soon(linkId: string): void {
    if (this.timers.has(linkId)) return;
    this.timers.set(
      linkId,
      this.timer(() => {
        this.timers.delete(linkId);
        void this.read(linkId);
      }, READ_AFTER_MS),
    );
  }

  /** Reads one link's votes and notes from the service and keeps them, one read at a time. */
  async read(linkId: string): Promise<void> {
    return this.reads.run(linkId, () => this.readOnce(linkId), false);
  }

  private async readOnce(linkId: string): Promise<void> {
    const row = this.deps.links.get(linkId);
    if (!row) return;
    const answer = await this.deps.client.items(row.id, row.owner);
    if (!answer.ok) return;
    const linkKey = fromBase64url(row.linkKey);
    if (!linkKey) return;
    const keys = await shareKeys(linkKey);
    const notes: NoteRow[] = [];
    for (const note of answer.value.notes) {
      // A note the link's key does not open, or whose words do not fit a note, is left out: it can only come from an
      // edited page, and the service holds nothing else of it the author could read.
      const opened = sharedNoteSchema.safeParse(await unsealJson(keys.note, note.sealed));
      if (!opened.success) continue;
      const { text, name, at, place, version } = opened.data;
      notes.push({
        linkId,
        id: note.id,
        guest: note.guest,
        parent: note.parent ?? null,
        at: note.at,
        text,
        name: name ?? null,
        place:
          at || place
            ? {
                ...(at ? { excerpt: at.excerpt, kind: at.kind, start: at.start } : {}),
                ...(place ? { picture: true } : {}),
              }
            : null,
        version,
      });
    }
    const votes: VoteRow[] = answer.value.votes.map((vote) => ({ linkId, ...vote }));
    const before = this.fingerprintOf(row.cardId);
    this.deps.store.replace(linkId, row.cardId, votes, notes);
    if (this.fingerprintOf(row.cardId) !== before) this.changed(row.cardId);
  }

  private fingerprintOf(cardId: string): string {
    return JSON.stringify([this.deps.store.votesFor(cardId), this.deps.store.notesFor(cardId)]);
  }

  /**
   * The author's Remove: the service deletes the note with its replies while the link is open, and the app forgets them
   * either way. A link that ended has nothing on the service left to delete.
   */
  async remove(cardId: string, noteId: string): Promise<CardLinkNoteRemoved> {
    for (const shared of this.deps.store.sharedFor(cardId)) {
      const note = this.deps.store.note(shared.linkId, noteId);
      if (!note) continue;
      const row = this.deps.links.get(shared.linkId);
      if (row) {
        const answer = await this.deps.client.removeNote(row.id, row.owner, noteId);
        if (!answer.ok)
          return {
            ok: false,
            refusal: answer.refusal === "unreachable" ? "unreachable" : "unavailable",
          };
      }
      this.deps.store.removeNote(shared.linkId, noteId);
      this.changed(cardId);
      return { ok: true };
    }
    return { ok: true };
  }

  /** Forgets what came in for cards no longer kept, as Purge task data removes them. */
  forgetGoneCards(): void {
    for (const cardId of this.deps.store.cards()) {
      if (this.deps.cardKept(cardId)) continue;
      this.deps.store.forgetCard(cardId);
      this.revisions.delete(cardId);
    }
    this.deps.emit(this.counts());
  }

  /** Closes every connection; nothing reconnects after. */
  stop(): void {
    this.stopped = true;
    for (const connection of [...this.connections.values()]) this.drop(connection);
    for (const timer of this.timers.values()) this.clear(timer);
    this.timers.clear();
  }

  /** Everything that came in for one card, as its From the link view draws it. */
  input(cardId: string): CardLinkInputView {
    return composeInput(
      cardId,
      this.deps.store.sharedFor(cardId),
      this.deps.store.votesFor(cardId),
      this.deps.store.notesFor(cardId),
      (linkId) => this.deps.links.get(linkId) !== undefined,
    );
  }
}

/**
 * Whether a message from the service may mean something came in. The keep-alive's bare `pong` and the service's
 * `error` answers to this connection's own messages never do, so they cause no read.
 */
function signalsChange(data: unknown): boolean {
  const text = typeof data === "string" ? data : Buffer.from(data as Buffer).toString("utf8");
  if (text === "pong") return false;
  try {
    return (JSON.parse(text) as { t?: unknown }).t !== "error";
  } catch {
    return true;
  }
}

function openWebSocket(url: string): LiveSocket {
  const socket = new WebSocket(url, { maxPayload: 16 * 1024 * 1024 });
  return {
    send: (data) => socket.send(data),
    close: () => socket.close(),
    on: ((event: string, listener: (...args: never[]) => void) =>
      socket.on(event, listener as never)) as LiveSocket["on"],
  };
}

const ballotKey = (ballot: Pick<KeptBallot, "kind" | "name" | "value">) =>
  JSON.stringify([ballot.kind, ballot.name, ballot.value]);

/**
 * The view of one card's input from what is kept: votes counted on the card's options and buttons as it shows them
 * now - matched by question name and option value, so a vote survives a revision that kept its option - and the rest,
 * with notes on words the card no longer holds, under "On an earlier version".
 */
export function composeInput(
  cardId: string,
  shared: readonly SharedRow[],
  votes: readonly VoteRow[],
  notes: readonly NoteRow[],
  linkOpen: (linkId: string) => boolean,
): CardLinkInputView {
  const latest = shared[shared.length - 1];
  const byLink = new Map(shared.map((row) => [row.linkId, row]));
  const names = new Map<string, string>();
  for (const note of notes) if (note.name) names.set(`${note.linkId}:${note.guest}`, note.name);
  const voterOf = (linkId: string, guest: number): LinkVoter => {
    const key = `${linkId}:${guest}`;
    const name = names.get(key);
    return { key, guest, ...(name ? { name } : {}) };
  };

  const current = (latest?.ballots ?? []).filter((ballot) => ballot.version === latest?.version);
  type Tally = { label: string; voters: LinkVoter[] };
  const tallies = new Map<string, Tally>();
  for (const ballot of current) tallies.set(ballotKey(ballot), { label: ballot.label, voters: [] });
  const earlier = new Map<string, Tally>();
  for (const vote of votes) {
    const ballot = byLink.get(vote.linkId)?.ballots.find((b) => b.q === vote.q && b.o === vote.o);
    const voter = voterOf(vote.linkId, vote.guest);
    const tally = ballot ? tallies.get(ballotKey(ballot)) : undefined;
    if (tally) {
      tally.voters.push(voter);
      continue;
    }
    const key = ballot ? ballotKey(ballot) : "";
    const kept = earlier.get(key) ?? { label: ballot?.label ?? "", voters: [] };
    kept.voters.push(voter);
    earlier.set(key, kept);
  }

  const questions: CardLinkInputView["questions"] = [];
  const buttons: CardLinkInputView["buttons"] = [];
  for (const ballot of current) {
    const tally = tallies.get(ballotKey(ballot)) ?? { label: ballot.label, voters: [] };
    const counted = { count: tally.voters.length, voters: tally.voters.slice(0, 200) };
    if (ballot.kind === "button") {
      buttons.push({ id: ballot.name, label: ballot.label.slice(0, 120), ...counted });
      continue;
    }
    let question = questions.find((one) => one.name === ballot.name);
    if (!question) {
      question = { name: ballot.name, many: ballot.kind === "tick", options: [] };
      questions.push(question);
    }
    question.options.push({ value: ballot.value, label: ballot.label, ...counted });
  }

  const latestText = latest?.text ?? "";
  const onCardNow = (note: NoteRow): boolean => {
    if (latest && note.linkId === latest.linkId && note.version >= latest.version) return true;
    const excerpt = note.place?.excerpt ? squeeze(note.place.excerpt) : "";
    if (excerpt) return latestText.includes(excerpt);
    // A note on the whole card, or a place in a picture, stays with the card when nothing tells otherwise.
    return !note.place || note.place.excerpt === undefined;
  };
  const toNote = (note: NoteRow) => ({
    id: note.id,
    voter: voterOf(note.linkId, note.guest),
    text: note.text,
    ...(note.place
      ? {
          place: {
            ...(note.place.excerpt !== undefined ? { excerpt: note.place.excerpt } : {}),
            ...(note.place.kind !== undefined ? { kind: note.place.kind } : {}),
            ...(note.place.picture ? { picture: true } : {}),
          },
        }
      : {}),
    at: note.at,
    live: linkOpen(note.linkId),
  });
  const threads = new Map<string, LinkNote & { source: NoteRow }>();
  for (const note of notes)
    if (!note.parent)
      threads.set(`${note.linkId}:${note.id}`, { ...toNote(note), replies: [], source: note });
  for (const note of notes)
    if (note.parent) threads.get(`${note.linkId}:${note.parent}`)?.replies.push(toNote(note));
  const now: LinkNote[] = [];
  const before: LinkNote[] = [];
  for (const { source, ...thread } of threads.values())
    (onCardNow(source) ? now : before).push(thread);

  return {
    cardId,
    votes: votes.length,
    notes: notes.length,
    questions,
    buttons,
    earlierVotes: [...earlier.values()].map((tally) => ({
      label: tally.label,
      count: tally.voters.length,
      voters: tally.voters.slice(0, 200),
    })),
    now,
    earlier: before,
  };
}
