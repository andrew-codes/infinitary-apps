import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LinkPreviewDrawer } from "@core/cardLinks/linkPreview";
import type { Core } from "@core/index";
import { openedPreview } from "./openedPreview";
import { clearPhoneCards } from "./phoneCrewCards";
import { shareService, shareViewer } from "./shareViewer";

/** The shared card's title, question and choices, which the phone parts read from the fixture's answer. */
const TITLE = "How often the reading group meets";
/** The card's id as the first mate wrote it; the computer answers the id it keeps. */
const WRITTEN_ID = "phone-share-card";
/** A private detail the Share panel finds and hides until the author shows it. */
const PATH = "/Users/sam/reading-group/schedule.txt";
/** Words after a sensitive name, which may be ordinary ones, so the author can show them. */
const NAMED = "maple staircase 19";
const VIEWER = "Ana";
const NOTE = "Every week is too much for me";

/** A picture still being drawn, held back so a press surely comes before it. */
const drawing: { held?: Promise<void>; done?: () => void } = {};

const PICTURES = join(import.meta.dirname, "..", "..");
/**
 * This home has no window to draw in, so every link's own picture is one the desktop app's page drew of "Someone wants your input"
 * (tests/fixtures/pictures/link-preview.jpg); tests/e2e/card-share.spec.ts covers the drawing itself.
 */
export const phonePreviewDrawer: LinkPreviewDrawer = {
  draw: async () => {
    await drawing.held;
    return readFileSync(join(PICTURES, "tests/fixtures/pictures/link-preview.jpg"));
  },
  sealed: async () => readFileSync(join(PICTURES, "src/main/linkPreview/sealed.jpg")),
};

/** Starts the share service's stand-in the test home's computer shares to, never the real service, before the core starts. */
export async function startPhoneShare() {
  const service = await shareService();
  service.standIn.previews = true;
  process.env.INFINITARY_SHARE_SERVICE_URL = service.address;
  let controls: ReturnType<typeof phoneShareControls> | undefined;
  return {
    close: service.close,
    /** The test home's request for each step; the shared card's id is kept from one step to the next. */
    command(core: Core, request: string): Promise<unknown> | undefined {
      controls ??= phoneShareControls(core, service);
      return controls.command(request);
    },
  };
}

/**
 * INF-14427's plan, part share-phones: the computer's side of the phone's run from share to vote to end
 * (ios/Infinitary/InfinitaryUITests/PhoneJourney+CardsShare.swift, android CardsShareJourney.kt). A first mate's
 * decision with a question and two choices names a file path and a door's password; the phone shares it through the computer, the share
 * service's stand-in takes the copy, and a person on the link's page votes and leaves a note, as the page's own protocol
 * sends them. `service` is the stand-in the test home's computer shares to.
 */
function phoneShareControls(core: Core, service: Awaited<ReturnType<typeof shareService>>) {
  let cardId = WRITTEN_ID;
  return {
    /** Puts up the card to share, alone. */
    async card() {
      await clearPhoneCards(core);
      cardId = core.services.supervisor.addFirstmateCard({
        id: WRITTEN_ID,
        title: TITLE,
        body:
          `<p>The group reads one book at a time. The schedule is in ${PATH}.</p>` +
          `<p>Door password: ${NAMED}</p>` +
          "<fieldset><legend>How often?</legend>" +
          '<label><input type="radio" name="pace" value="monthly"> Once a month</label>' +
          '<label><input type="radio" name="pace" value="weekly"> Every week</label>' +
          "</fieldset>",
        actions: [
          { id: "start", label: "Start monthly", default: true },
          { id: "wait", label: "Ask again later" },
        ],
      });
      core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
      return { title: TITLE, cardId, path: PATH, named: NAMED, viewer: VIEWER, note: NOTE };
    },
    /** A person on the shared card's page votes Every week and leaves a note on its words. */
    async vote() {
      const link = (await core.dispatch("inf:card-links:get", [])).links.find(
        (shared) => shared.cardId === cardId,
      );
      if (!link) throw new Error("The phone shared no link of the card");
      const person = await shareViewer(service.address, link.url, VIEWER);
      try {
        await person.vote({ kind: "one", name: "pace", value: "weekly" });
        await person.note(NOTE, "one book at a time");
      } finally {
        person.close();
      }
      // The computer reads the link's items after the service's message on its owner socket and pushes the new counts,
      // so the step answers on the push that holds the vote and the note.
      return await new Promise<{ votes: number; notes: number }>((done) => {
        const heard = () => {
          void core.dispatch("inf:card-link-input:counts", []).then(({ cards }) => {
            const counts = cards.find((card) => card.cardId === cardId);
            if (!counts || counts.votes < 1 || counts.notes < 1) return;
            stop();
            done({ votes: counts.votes, notes: counts.notes });
          });
        };
        const stop = core.events.subscribe((channel) => {
          if (channel === "inf:card-link-input") heard();
        });
        heard();
      });
    },
    /**
     * The card's links that are still open, which End link on the phone leaves empty, with the version each holds, which
     * Update link on the phone raises by one, and the title each was shared with, which leaves out the words hidden.
     * `posts` is the title each link's own preview holds at the share service, read with the code in its address.
     */
    async links() {
      const links = (await core.dispatch("inf:card-links:get", [])).links.filter(
        (shared) => shared.cardId === cardId,
      );
      return {
        open: links.length,
        urls: links.map((shared) => shared.url),
        versions: links.map((shared) => shared.version),
        titles: links.map((shared) => shared.title),
        posts: links.flatMap((shared) => {
          const held = service.standIn.previewOf(shared.id);
          return held ? [openedPreview(held, shared.url).said.title] : [];
        }),
      };
    },
    /** Holds back every picture drawn from now on, until `drawPreviews`. */
    holdPreviews() {
      drawing.held = new Promise((done) => {
        drawing.done = done;
      });
      return { held: true };
    },
    drawPreviews() {
      drawing.done?.();
      drawing.held = undefined;
      return { held: false };
    },
    /** Another request answers nothing. */
    command(request: string): Promise<unknown> | undefined {
      if (request === "POST share-card") return this.card();
      if (request === "POST share-previews-hold") return Promise.resolve(this.holdPreviews());
      if (request === "POST share-previews-draw") return Promise.resolve(this.drawPreviews());
      if (request === "POST share-card-vote") return this.vote();
      if (request === "GET share-card-links") return this.links();
      return undefined;
    },
  };
}
