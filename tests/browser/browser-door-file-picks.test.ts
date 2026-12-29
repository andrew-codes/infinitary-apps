import type { WindowAnswer } from "@shared/windowAsks";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { answerDoorAsk, FilePicks, pickFiles } from "../../src/web/filePicks";

/**
 * From the approved plan for opening the first mate in a browser: a request
 * only the desktop app's own program answers gets the browser's stand-in
 * (docs/browser-door.md, "What stays with the app"). Here, a page the
 * captain holds that asks for a file.
 */

const BROWSER = "browser-4b7d1e2a-9c3f-4e6a-8d21-5f0c7b9a3e14";
const PIECE = 4 * 1024 * 1024;

/** Sends one ask as the first mate's live frame carries it, and reads what this page answers. */
async function asked(
  picks: FilePicks,
  request: unknown,
  channel = "inf:devices:browser-files",
): Promise<WindowAnswer> {
  const said: WindowAnswer[] = [];
  const id = crypto.randomUUID();
  await answerDoorAsk(
    { id, deviceId: BROWSER, channel, args: request === undefined ? [] : [request] },
    BROWSER,
    picks,
    async (to, answer) => {
      expect(to).toBe(id);
      said.push(answer);
    },
  );
  expect(said).toHaveLength(1);
  return said[0] as WindowAnswer;
}

type Piece = {
  id: string;
  name: string;
  size: number;
  offset: number;
  data: string;
  last: boolean;
};
const pieceOf = (answer: WindowAnswer): Piece => {
  if (!answer.ok || !answer.result) throw new Error("no piece came back");
  return answer.result as Piece;
};

async function press(): Promise<void> {
  const button = document.createElement("button");
  button.textContent = "Choose File";
  document.body.append(button);
  await userEvent.click(button);
  button.remove();
}

test("two picked files arrive whole, a piece at a time, under names with no path", async () => {
  const photo = new Uint8Array(PIECE + 3).map((_, at) => at % 251);
  const picks = new FilePicks(async () => [
    new File([photo], "scan 12/24.png"),
    new File([], "empty.txt"),
  ]);
  await press();
  const first = pieceOf(await asked(picks, { kind: "choose", multiple: true }));
  const second = pieceOf(await asked(picks, { kind: "next", id: first.id }));
  const third = pieceOf(await asked(picks, { kind: "next", id: first.id }));
  expect([first, second, third].map(({ data, id, ...facts }) => facts)).toEqual([
    { name: "scan 12-24.png", size: PIECE + 3, offset: 0, last: false },
    { name: "scan 12-24.png", size: PIECE + 3, offset: PIECE, last: false },
    { name: "empty.txt", size: 0, offset: 0, last: true },
  ]);
  const bytes = Uint8Array.from(atob(first.data) + atob(second.data), (c) => c.charCodeAt(0));
  expect(bytes.length).toBe(photo.length);
  expect(bytes.every((byte, at) => byte === photo[at])).toBe(true);
  expect(await asked(picks, { kind: "next", id: first.id })).toEqual({ ok: true, result: null });
});

// From the careful review's second-pick-drops-first finding.
test("two held pages each get their own pick while both are still sending", async () => {
  const picked = [
    [new File(["plan"], "plan.txt"), new File(["map"], "map.txt")],
    [new File(["bill"], "bill.txt"), new File(["note"], "note.txt")],
  ];
  const picks = new FilePicks(async () => picked.shift() ?? []);
  await press();
  const one = pieceOf(await asked(picks, { kind: "choose", multiple: true }));
  await press();
  const two = pieceOf(await asked(picks, { kind: "choose", multiple: true }));
  const oneNext = pieceOf(await asked(picks, { kind: "next", id: one.id }));
  const twoNext = pieceOf(await asked(picks, { kind: "next", id: two.id }));
  expect([one, two, oneNext, twoNext].map(({ name, data }) => [name, atob(data)])).toEqual([
    ["plan.txt", "plan"],
    ["bill.txt", "bill"],
    ["map.txt", "map"],
    ["note.txt", "note"],
  ]);
});

test("a cancelled or released pick, or one with no press before it, gives the page nothing", async () => {
  const nothing = { ok: true, result: null };
  const cancelled = new FilePicks(async () => []);
  await press();
  expect(await asked(cancelled, { kind: "choose", multiple: false })).toEqual(nothing);

  const held = new FilePicks(async () => [new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
  await press();
  const { id } = pieceOf(await asked(held, { kind: "choose", multiple: true }));
  await asked(held, { kind: "release", id });
  expect(await asked(held, { kind: "next", id })).toEqual(nothing);

  const active = vi.spyOn(navigator.userActivation, "isActive", "get").mockReturnValue(false);
  expect(await asked(held, { kind: "choose", multiple: false })).toEqual(nothing);
  active.mockRestore();
});

test("the browser's own picker opens with one file or several, as the page asked", async () => {
  const opened: HTMLInputElement[] = [];
  const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    opened.push(this);
    this.dispatchEvent(new Event("cancel"));
  });
  expect(await pickFiles(false)).toEqual([]);
  expect(await pickFiles(true)).toEqual([]);
  click.mockRestore();
  expect(opened.map((input) => [input.type, input.multiple])).toEqual([
    ["file", false],
    ["file", true],
  ]);
});

test("another ask of the first mate's is refused at once", async () => {
  const answer = await asked(new FilePicks(), undefined, "inf:keyboard:reminders");
  expect(answer.ok).toBe(false);
});
