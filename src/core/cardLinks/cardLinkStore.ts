import { type ShareChoices, shareChoicesSchema } from "@shared/cardLinks";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";

/**
 * The cards shared as links and the first mate's share fingerprint (docs/card-links.md, "Open links"). Empty on
 * every existing install. `CardLinkStore` is the only writer and no published view reads either table; dropping both
 * tables reverses it (docs/saved-data-compatibility.md, "Card links").
 */
export function addCardLinks(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_links (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      link_key TEXT NOT NULL,
      title TEXT NOT NULL,
      choices_json TEXT NOT NULL,
      shared_digest TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      version INTEGER NOT NULL,
      show_decision INTEGER NOT NULL DEFAULT 0,
      decided TEXT,
      decide_pending INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS card_links_card ON card_links (card_id);
    CREATE TABLE IF NOT EXISTS card_link_fingerprint (
      one INTEGER PRIMARY KEY CHECK (one = 1),
      fingerprint TEXT NOT NULL,
      first_link_at INTEGER
    );
  `);
}

/** One open link as kept: the owner key and the link key never leave this computer except as the service asks. */
export type CardLinkRow = {
  id: string;
  cardId: string;
  owner: string;
  linkKey: string;
  title: string;
  choices: ShareChoices;
  /** A digest of the card's version the copy was made from (`cardDigest`). */
  sharedDigest: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  version: number;
  showDecision: boolean;
  /** What the author chose, once they answered the card; voting is closed from then. */
  decided: string | null;
  /** The service has not yet heard that the author decided, so the next call to it tells it again. */
  decidePending: boolean;
  /**
   * Whether the service holds the link's own preview: `unsure` from before one is sent or removed until the service
   * answers, so an answer that never came leaves a preview that is still owed its removal.
   */
  preview: LinkPreviewKept;
};

export type LinkPreviewKept = "none" | "kept" | "unsure";
const PREVIEW_KEPT: readonly LinkPreviewKept[] = ["none", "kept", "unsure"];

type Row = {
  id: string;
  card_id: string;
  owner: string;
  link_key: string;
  title: string;
  choices_json: string;
  shared_digest: string;
  created_at: number;
  updated_at: number;
  expires_at: number;
  version: number;
  show_decision: number;
  decided: string | null;
  decide_pending: number;
  preview: number | null;
};

function fromRow(row: Row): CardLinkRow {
  const choices = shareChoicesSchema.safeParse(JSON.parse(row.choices_json));
  return {
    id: row.id,
    cardId: row.card_id,
    owner: row.owner,
    linkKey: row.link_key,
    title: row.title,
    choices: choices.success ? choices.data : { show: [], hide: [], leaveOut: [], days: 1 },
    sharedDigest: row.shared_digest,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    version: row.version,
    showDecision: row.show_decision === 1,
    decided: row.decided,
    decidePending: row.decide_pending === 1,
    preview: PREVIEW_KEPT[row.preview ?? 0] ?? "unsure",
  };
}

export class CardLinkStore {
  constructor(private readonly db: AppDatabase) {}

  /** Every link not yet past its expiry; a link past it ended on the service by itself, so its row goes. */
  open(now: number): CardLinkRow[] {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM card_links WHERE expires_at <= ?").run(now);
    return (
      // i18n-exempt: SQL, never shown to a person
      (prepared(this.db, "SELECT * FROM card_links ORDER BY created_at DESC").all() as Row[]).map(
        fromRow,
      )
    );
  }

  get(id: string): CardLinkRow | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT * FROM card_links WHERE id = ?").get(id) as
      | Row
      | undefined;
    return row ? fromRow(row) : undefined;
  }

  forCard(cardId: string, now: number): CardLinkRow | undefined {
    return this.open(now).find((link) => link.cardId === cardId);
  }

  add(link: CardLinkRow): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      `INSERT INTO card_links (id, card_id, owner, link_key, title, choices_json, shared_digest, created_at,
         updated_at, expires_at, version, show_decision, decided, decide_pending, preview)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      link.id,
      link.cardId,
      link.owner,
      link.linkKey,
      link.title,
      JSON.stringify(link.choices),
      link.sharedDigest,
      link.createdAt,
      link.updatedAt,
      link.expiresAt,
      link.version,
      link.showDecision ? 1 : 0,
      link.decided,
      link.decidePending ? 1 : 0,
      PREVIEW_KEPT.indexOf(link.preview),
    );
  }

  updated(
    id: string,
    facts: {
      title: string;
      choices: ShareChoices;
      sharedDigest: string;
      version: number;
      at: number;
    },
  ): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      `UPDATE card_links SET title = ?, choices_json = ?, shared_digest = ?, version = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      facts.title,
      JSON.stringify(facts.choices),
      facts.sharedDigest,
      facts.version,
      facts.at,
      id,
    );
  }

  /** The author answered the card; the decision is owed to the service until `decisionTold`. */
  decided(id: string, said: string): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE card_links SET decided = ?, decide_pending = 1 WHERE id = ?").run(
      said,
      id,
    );
  }

  decisionTold(id: string): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE card_links SET decide_pending = 0 WHERE id = ?").run(id);
  }

  showDecision(id: string, on: boolean): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE card_links SET show_decision = ? WHERE id = ?").run(on ? 1 : 0, id);
  }

  preview(id: string, kept: LinkPreviewKept): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE card_links SET preview = ? WHERE id = ?").run(
      PREVIEW_KEPT.indexOf(kept),
      id,
    );
  }

  /** The switch Preview in posts and chats as the person last left it; on until they move it. */
  previewsOn(): boolean {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(
      this.db,
      "SELECT switched_on FROM card_link_preview_switch WHERE one = 1",
    ).get() as { switched_on: number } | undefined;
    return row?.switched_on !== 0;
  }

  switchPreviews(on: boolean): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      `INSERT INTO card_link_preview_switch (one, switched_on) VALUES (1, ?)
       ON CONFLICT (one) DO UPDATE SET switched_on = excluded.switched_on`,
    ).run(on ? 1 : 0);
  }

  remove(id: string): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM card_links WHERE id = ?").run(id);
  }

  /**
   * The saved fingerprint, when this first mate's first link was made, if it has one, and whether the share service
   * counts no open links for it.
   */
  fingerprint():
    | { fingerprint: string; firstLinkAt: number | null; unlimited: boolean }
    | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(
      this.db,
      "SELECT fingerprint, first_link_at, unlimited FROM card_link_fingerprint WHERE one = 1",
    ).get() as
      | { fingerprint: string; first_link_at: number | null; unlimited: number | null }
      | undefined;
    return row
      ? {
          fingerprint: row.fingerprint,
          firstLinkAt: row.first_link_at,
          unlimited: row.unlimited === 1,
        }
      : undefined;
  }

  /** Saves the fingerprint unless one is saved: the saved one wins. */
  keepFingerprint(fingerprint: string): string {
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      "INSERT INTO card_link_fingerprint (one, fingerprint) VALUES (1, ?) ON CONFLICT (one) DO NOTHING",
    ).run(fingerprint);
    return this.fingerprint()?.fingerprint ?? fingerprint;
  }

  /** What the share service's newest answer about a new link said of this first mate's count of open links. */
  countLifted(lifted: boolean): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE card_link_fingerprint SET unlimited = ? WHERE one = 1").run(
      lifted ? 1 : 0,
    );
  }

  firstLinkMade(at: number): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(
      this.db,
      "UPDATE card_link_fingerprint SET first_link_at = ? WHERE one = 1 AND first_link_at IS NULL",
    ).run(at);
  }
}
