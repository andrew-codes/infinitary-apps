import { OWN_WINDOW_WORDS, type OwnWindowAsked } from "@shared/ownWindow";
import { describe, expect, it, vi } from "vitest";
import type { BrowserViewer } from "./browser/browserViews";
import {
  CONFIRMATION_WINDOW_ANSWER_MS,
  OwnWindow,
  PANEL_CAPTURE_ANSWER_MS,
  SECRET_COPY_ANSWER_MS,
} from "./ownWindow";
import type { SecretClipboard } from "./secrets/clipboard";

// INF-3660's plan, the rule the captain approved: a first mate a command started keeps the
// settings, and only this computer's window touches the desktop (docs/run.md, "The window
// opened beside it").
describe("this computer's window, as a first mate a command started asks it", () => {
  function connection(changes?: readonly string[]) {
    const gone: (() => void)[] = [];
    const viewer: BrowserViewer = {
      show: () => {},
      onGone: (listener) => gone.push(listener),
      ...(changes ? { changes } : {}),
    };
    return {
      viewer,
      drop: () => {
        for (const listener of gone.splice(0)) listener();
      },
    };
  }

  function firstMate() {
    const sent: OwnWindowAsked[] = [];
    return { sent, own: new OwnWindow((asked) => sent.push(asked)) };
  }

  it("says plainly that no window is open to ask", async () => {
    const { own, sent } = firstMate();
    expect(own.open()).toBe(false);
    await expect(own.ask({ kind: "start-at-login" })).rejects.toThrow(OWN_WINDOW_WORDS.noWindow);
    expect(sent).toEqual([]);
  });

  it("asks the window that said it is open, and hears its answer", async () => {
    const { own, sent } = firstMate();
    own.here(connection().viewer);
    expect(own.open()).toBe(true);
    const asked = own.ask({ kind: "start-at-login", set: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.ask).toEqual({ kind: "start-at-login", set: true });
    // An answer to nothing asked, or of another kind, changes nothing.
    own.answer("nobody", { kind: "start-at-login", enabled: false });
    own.answer(sent[0]?.id ?? "", { kind: "choose-files", paths: [] });
    own.answer(sent[0]?.id ?? "", { kind: "start-at-login", enabled: true });
    await expect(asked).resolves.toEqual({ kind: "start-at-login", enabled: true });
  });

  it("passes on what the window could not do, in the window's words", async () => {
    const { own, sent } = firstMate();
    own.here(connection().viewer);
    const asked = own.ask({ kind: "choose-files", multiple: false });
    own.answer(sent[0]?.id ?? "", { kind: "failed", message: "The picker could not open." });
    await expect(asked).rejects.toThrow("The picker could not open.");
  });

  it("forgets a window whose connection dropped, and ends what it was asked", async () => {
    const { own } = firstMate();
    const window = connection();
    own.here(window.viewer);
    const asked = own.ask({ kind: "choose-files", multiple: true });
    window.drop();
    await expect(asked).rejects.toThrow(OWN_WINDOW_WORDS.windowLeft);
    expect(own.open()).toBe(false);
    // The window opened again is asked on its new connection; the old one's drop is old news.
    const again = connection();
    own.here(again.viewer);
    window.drop();
    expect(own.open()).toBe(true);
  });

  // Outside issues #791 and #2263: the window a Windows prompt opens over must never cost the
  // person the prompt, so a window that never answers leaves it standing on its own.
  it("lets a confirmation go on without a window that never answers", async () => {
    vi.useFakeTimers();
    try {
      const { own, sent } = firstMate();
      own.here(connection(["window-confirmation-owner"]).viewer);
      const over: string[] = [];
      const confirmation = own.confirmation({
        available: async () => true,
        confirm: async () => false,
        over: (window) => ({
          available: async () => true,
          confirm: async () => {
            over.push(await window().then(String, () => "alone"));
            return true;
          },
        }),
      });
      const confirmed = confirmation.confirm("Allow this use of Deploy key");
      expect(sent.map(({ ask }) => ask)).toEqual([{ kind: "confirmation-window" }]);
      await vi.advanceTimersByTimeAsync(CONFIRMATION_WINDOW_ANSWER_MS);
      expect(await confirmed).toBe(true);
      expect(over).toEqual(["alone"]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Outside issue #654: beside a command the first mate's program draws no
  // panel, so a crewmate's capture_panel is the window's to take.
  describe("a panel's picture", () => {
    const panel = { panelId: "tokyo-clock", theme: "dark" } as const;

    it("finds no window when none is open, and asks nobody", async () => {
      const { own, sent } = firstMate();
      await expect(own.capturePanel(panel)).resolves.toBe("no-window");
      expect(sent).toEqual([]);
    });

    it("refuses in plain words a window from before the ask, which would never answer it", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["message-picture-sets"]).viewer);
      await expect(own.capturePanel(panel)).rejects.toThrow(
        "Infinitary's window on this computer is older than its first mate and cannot photograph a panel; quit Infinitary and open it again",
      );
      expect(sent).toEqual([]);
    });

    it("asks the window for the picture and reads its PNG back", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["window-panel-capture"]).viewer);
      const png = Buffer.from("89504e470d0a1a0a", "hex");
      const asked = own.capturePanel(panel);
      expect(sent[0]?.ask).toEqual({
        kind: "capture-panel",
        panelId: "tokyo-clock",
        theme: "dark",
      });
      own.answer(sent[0]?.id ?? "", {
        kind: "capture-panel",
        picture: { png: png.toString("base64"), width: 300, height: 120 },
      });
      await expect(asked).resolves.toEqual({ png, width: 300, height: 120 });
    });

    it("stops waiting for a window that never answers, and says so", async () => {
      // Outside issue #1111: a capture waited more than 20 minutes with no
      // answer. The window bounds its own picture; a window that answers
      // nothing at all, such as one from before that bound, is bounded here.
      vi.useFakeTimers();
      try {
        const { own, sent } = firstMate();
        own.here(connection(["window-panel-capture"]).viewer);
        const asked = own.capturePanel(panel);
        let settled = false;
        asked.then(
          () => (settled = true),
          () => (settled = true),
        );
        const ended = expect(asked).rejects.toThrow(
          "Infinitary's window on this computer gave no answer within 30 seconds",
        );
        await vi.advanceTimersByTimeAsync(PANEL_CAPTURE_ANSWER_MS - 1);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await ended;
        // Its answer arriving after that changes nothing.
        own.answer(sent[0]?.id ?? "", { kind: "capture-panel", picture: "no-panel" });
      } finally {
        vi.useRealTimers();
      }
    });

    it("hears from the window that it draws no such panel, or has no window of its own", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["window-panel-capture"]).viewer);
      const none = own.capturePanel(panel);
      own.answer(sent[0]?.id ?? "", { kind: "capture-panel", picture: "no-panel" });
      await expect(none).resolves.toBeNull();
      const closed = own.capturePanel(panel);
      own.answer(sent[1]?.id ?? "", { kind: "capture-panel", picture: "no-window" });
      await expect(closed).resolves.toBe("no-window");
    });
  });

  // Outside issue #2132: beside a command the first mate's program has no window, so a
  // Secrets backup's and restore's pickers are the window's to show, and only paths come back.
  describe("a Secrets recovery's file pickers", () => {
    const chosen = {
      archive: "/home/sam/Documents/Secrets.infinitary-recovery",
      key: "/media/sam/USB/Secrets.infinitary-recovery-key",
    };

    it("finds no window when none is open, and asks nobody", async () => {
      const { own, sent } = firstMate();
      await expect(own.chooseRecoveryPaths("save")).resolves.toBe("no-window");
      expect(sent).toEqual([]);
    });

    it("asks no window from before the ask, which would never answer it", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["window-panel-capture"]).viewer);
      await expect(own.chooseRecoveryPaths("restore")).resolves.toBe("old-window");
      expect(sent).toEqual([]);
    });

    it("asks the window for the step and hears the paths its pickers chose", async () => {
      const { own, sent } = firstMate();
      own.here(connection(["window-secret-recovery"]).viewer);
      const save = own.chooseRecoveryPaths("save");
      expect(sent[0]?.ask).toEqual({ kind: "secrets-recovery", step: "save" });
      own.answer(sent[0]?.id ?? "", { kind: "secrets-recovery", paths: chosen });
      await expect(save).resolves.toEqual(chosen);
      const restore = own.chooseRecoveryPaths("restore");
      expect(sent[1]?.ask).toEqual({ kind: "secrets-recovery", step: "restore" });
      own.answer(sent[1]?.id ?? "", { kind: "secrets-recovery", paths: "cancelled" });
      await expect(restore).resolves.toBeUndefined();
    });

    it("reads a window that left, or had no window to show them over, as none open", async () => {
      const { own, sent } = firstMate();
      const window = connection(["window-secret-recovery"]);
      own.here(window.viewer);
      const closed = own.chooseRecoveryPaths("save");
      own.answer(sent[0]?.id ?? "", { kind: "secrets-recovery", paths: "no-window" });
      await expect(closed).resolves.toBe("no-window");
      const left = own.chooseRecoveryPaths("save");
      window.drop();
      await expect(left).resolves.toBe("no-window");
    });
  });

  // Outside issue #873, reproduced in INF-12339: beside a command on Linux, Copy value
  // reached only the command's hidden display, so no desktop app could paste it. The
  // window opened beside it writes the value with its own writer instead.
  describe("a Copy value's write", () => {
    const VALUE = "lab-dummy-873-value";

    function ownWriter() {
      const writes: string[] = [];
      let clears = 0;
      const writer: SecretClipboard = {
        concealed: false,
        write: async (value) => {
          writes.push(value.toString("utf8"));
          return true;
        },
        clear: async () => {
          clears += 1;
        },
      };
      return { writer, writes, clears: () => clears };
    }

    it("leaves the first mate's own writer as it is on a Mac and a Windows PC", () => {
      const { own } = firstMate();
      own.here(connection(["window-secret-copy"]).viewer);
      const mine = ownWriter();
      expect(own.secretClipboard(mine.writer, "darwin")).toBe(mine.writer);
      expect(own.secretClipboard(mine.writer, "win32")).toBe(mine.writer);
    });

    it("writes with the first mate's own writer when no window is open, or one from before", async () => {
      const { own, sent } = firstMate();
      const mine = ownWriter();
      const clipboard = own.secretClipboard(mine.writer, "linux");
      await expect(clipboard.write(Buffer.from(VALUE))).resolves.toBe(true);
      own.here(connection(["window-secret-recovery"]).viewer);
      await expect(clipboard.write(Buffer.from(VALUE))).resolves.toBe(true);
      expect(mine.writes).toEqual([VALUE, VALUE]);
      expect(sent).toEqual([]);
    });

    it("asks the window with a token alone, and gives the value once, to that window only", async () => {
      const { own, sent } = firstMate();
      const mine = ownWriter();
      const window = connection(["window-secret-copy"]);
      own.here(window.viewer);
      const written = own.secretClipboard(mine.writer, "linux").write(Buffer.from(VALUE));
      expect(sent).toHaveLength(1);
      const ask = sent[0]?.ask;
      if (ask?.kind !== "secret-copy" || !ask.token) throw new Error("no secret-copy write asked");
      // The ask reaches every connection: it carries no form of the value.
      expect(JSON.stringify(sent)).not.toContain(VALUE);
      expect(JSON.stringify(sent)).not.toContain(Buffer.from(VALUE).toString("base64"));
      // Another connection, such as a paired view, gets nothing for the token.
      expect(() =>
        own.takeSecretCopy(connection(["window-secret-copy"]).viewer, ask.token ?? ""),
      ).toThrow();
      const { value } = own.takeSecretCopy(window.viewer, ask.token);
      expect(Buffer.from(value, "base64").toString("utf8")).toBe(VALUE);
      // A second take of the same token gets nothing.
      expect(() => own.takeSecretCopy(window.viewer, ask.token ?? "")).toThrow();
      own.answer(sent[0]?.id ?? "", { kind: "secret-copy", written: true });
      await expect(written).resolves.toBe(true);
      expect(mine.writes).toEqual([]);
    });

    it("gives nothing for a write that already ended, and says when the window wrote nothing", async () => {
      const { own, sent } = firstMate();
      const window = connection(["window-secret-copy"]);
      own.here(window.viewer);
      const written = own.secretClipboard(ownWriter().writer, "linux").write(Buffer.from(VALUE));
      const ask = sent[0]?.ask;
      if (ask?.kind !== "secret-copy" || !ask.token) throw new Error("no secret-copy write asked");
      own.answer(sent[0]?.id ?? "", { kind: "secret-copy", written: false });
      await expect(written).resolves.toBe(false);
      expect(() => own.takeSecretCopy(window.viewer, ask.token ?? "")).toThrow();
    });

    it("ends a write the window never answers, so the copy reads as unknown", async () => {
      vi.useFakeTimers();
      try {
        const { own } = firstMate();
        own.here(connection(["window-secret-copy"]).viewer);
        const written = own.secretClipboard(ownWriter().writer, "linux").write(Buffer.from(VALUE));
        const ended = expect(written).rejects.toThrow("did not copy the value within 15 seconds");
        await vi.advanceTimersByTimeAsync(SECRET_COPY_ANSWER_MS);
        await ended;
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears on the window and with its own writer, each of which clears only its own write", async () => {
      const { own, sent } = firstMate();
      const mine = ownWriter();
      const window = connection(["window-secret-copy"]);
      own.here(window.viewer);
      const cleared = own.secretClipboard(mine.writer, "linux").clear();
      expect(sent[0]?.ask).toEqual({ kind: "secret-copy", step: "clear" });
      own.answer(sent[0]?.id ?? "", { kind: "secret-copy", written: false });
      await cleared;
      expect(mine.clears()).toBe(1);
      // A window that left still clears its own write; the first mate's own clear runs.
      const again = own.secretClipboard(mine.writer, "linux").clear();
      window.drop();
      await again;
      expect(mine.clears()).toBe(2);
    });

    // The rule, from docs/secrets.md ("Copying a value"): a Copy value's value goes only
    // to a connection that is this computer's own window when it asks, at most once, and
    // only while its write waits. Bounded check: every order of up to 4 of these events.
    it("gives the value only to the own window, once, while the write waits, in every order of 4 events", async () => {
      const EVENTS = ["take", "stranger", "former", "replace", "drop", "answer"] as const;
      type Event = (typeof EVENTS)[number];
      const orders: Event[][] = [[]];
      for (let length = 1; length <= 4; length++)
        for (const order of orders.filter((one) => one.length === length - 1))
          for (const event of EVENTS) orders.push([...order, event]);
      // A dropped window's ask ends a few promise steps later; nothing here waits on a timer.
      const flush = async () => {
        for (let step = 0; step < 10; step++) await Promise.resolve();
      };
      for (const order of orders) {
        const { own, sent } = firstMate();
        let current: ReturnType<typeof connection> | null = connection(["window-secret-copy"]);
        const former: ReturnType<typeof connection>[] = [];
        own.here(current.viewer);
        const write = own
          .secretClipboard(ownWriter().writer, "linux")
          .write(Buffer.from(VALUE))
          .catch(() => false);
        const ask = sent[0];
        const token = ask?.ask.kind === "secret-copy" ? (ask.ask.token ?? "") : "";
        // What the rule allows, worked out from the events alone.
        let waiting = true;
        let given = 0;
        for (const event of order) {
          const takenBy =
            event === "take"
              ? current
              : event === "stranger"
                ? connection(["window-secret-copy"])
                : event === "former"
                  ? (former.at(-1) ?? null)
                  : null;
          if (event === "take" || event === "stranger" || event === "former") {
            const allowed = event === "take" && current !== null && waiting && given === 0;
            let got: string | null = null;
            try {
              if (takenBy) got = own.takeSecretCopy(takenBy.viewer, token).value;
            } catch {
              got = null;
            }
            expect(got !== null, `${order.join(",")}: ${event}`).toBe(allowed);
            if (got !== null) {
              expect(Buffer.from(got, "base64").toString("utf8")).toBe(VALUE);
              given += 1;
            }
          } else if (event === "replace") {
            if (current) former.push(current);
            current = connection(["window-secret-copy"]);
            own.here(current.viewer);
          } else if (event === "drop") {
            current?.drop();
            if (current) waiting = false;
            current = null;
          } else {
            own.answer(ask?.id ?? "", { kind: "secret-copy", written: true });
            waiting = false;
          }
          await flush();
        }
        own.answer(ask?.id ?? "", { kind: "secret-copy", written: true });
        await write;
        expect(given).toBeLessThanOrEqual(1);
      }
      expect(orders).toHaveLength(1 + 6 + 36 + 216 + 1296);
    });
  });
});
