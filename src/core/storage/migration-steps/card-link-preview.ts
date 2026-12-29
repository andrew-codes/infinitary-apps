import { addColumn } from "../addColumn";
import type { Migration } from "../migration";

/**
 * Whether the share service holds a link's own preview, and the last state of the switch Preview in posts and chats
 * (docs/card-links.md, "Preview in posts and chats"; docs/saved-data/card-link-preview.md). Null on every existing link,
 * which reads as none held, and no row for the switch, which reads on. `CardLinkStore` is the only writer and no
 * published view reads either; dropping the column and the table reverses it.
 */
export const migration: Migration = (db) => {
  addColumn(db, "card_links", "preview", "INTEGER");
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_link_preview_switch (
      one INTEGER PRIMARY KEY CHECK (one = 1),
      switched_on INTEGER NOT NULL
    );
  `);
};
