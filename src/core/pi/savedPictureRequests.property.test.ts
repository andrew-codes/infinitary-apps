import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isContextOverflow } from "@earendil-works/pi-ai";
import { responseInputsEqual, stream } from "@earendil-works/pi-ai/api/openai-codex-responses";
import { convertResponsesMessages } from "@earendil-works/pi-ai/api/openai-responses-shared";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { leavePicturesInFile, SAVED_PICTURE } from "../storage/savedPictures";
import { customCatalog } from "./customApiModels";

// Outside report #3099: a request holds a saved picture unread and compares
// two requests without writing either out. Two rules keep what is sent the
// same: a request of saved pictures is written exactly as one of pictures in
// memory, and two inputs compare equal exactly when their JSON is the same,
// so a conversation is continued only from what the service already has.

const CASES = 400;
const SEED = 0x3099;

const model = customCatalog().find(
  (one) => one.provider === "openai-codex" && one.id === "gpt-6.1-sol",
);
if (!model) throw new Error("Pi's catalog has no Codex model gpt-6.1-sol");

/** Three pictures of one size and one opening, so only their bytes tell them apart. */
const PICTURES = ["A", "B", "C"].map((mark) => `iVBORw0KGgo${mark.padStart(20_000, "x")}====`);

type Step = { picture: number; type: string; words: string };

const step = (next: () => number): Step => ({
  picture: Math.floor(next() * PICTURES.length),
  type: pickFrom(next, ["image/png", "image/jpeg"]),
  words: pickFrom(next, ["", "the “fox”", "again"]),
});

const conversation = (steps: Step[]) =>
  steps.flatMap(({ picture, type, words }, at): object[] => {
    const content = [
      { type: "text", text: words },
      { type: "image", data: PICTURES[picture], mimeType: type },
    ];
    return at % 2 === 0
      ? [{ role: "user", content, timestamp: at }]
      : [
          {
            role: "assistant",
            api: model.api,
            provider: model.provider,
            model: model.id,
            content: [{ type: "toolCall", id: `call_${at}|fc_${at}`, name: "read", arguments: {} }],
            stopReason: "toolUse",
            timestamp: at,
          },
          { role: "toolResult", toolCallId: `call_${at}|fc_${at}`, toolName: "read", content },
        ];
  });

let files = 0;
const root = scratchDir("saved-picture-requests-");
/** The same messages with every picture left in a file of their own. */
function saved<T extends object>(messages: T[]): T[] {
  const line = Buffer.from(JSON.stringify(messages));
  const file = join(root, `${files++}.jsonl`);
  writeFileSync(file, line);
  const copy = structuredClone(messages);
  leavePicturesInFile(copy, file, line, 0);
  return copy;
}

const inputOf = (messages: object[]) =>
  convertResponsesMessages(model as never, { messages } as never, new Set(["openai-codex"]));

it("writes a request of saved pictures as one of pictures in memory, and compares two as their JSON", () => {
  let equal = 0;
  for (let index = 0; index < CASES; index++) {
    const next = seededRandom(SEED + index);
    const steps = Array.from({ length: 1 + Math.floor(next() * 4) }, () => step(next));
    const other = steps.map((one) => ({ ...one }));
    if (next() < 0.6) {
      const at = Math.floor(next() * other.length);
      other[at] = { ...(other[at] as Step), ...pickFrom(next, [step(next), { picture: 2 }]) };
    }
    if (next() < 0.1) other.pop();
    const inMemory = conversation(steps);
    const first = saved(inMemory);
    const left = inputOf(first);
    const text = JSON.stringify(left);
    expect(text === JSON.stringify(inputOf(inMemory)), `case ${index}: the request`).toBe(true);

    const same = text === JSON.stringify(inputOf(conversation(other)));
    if (same) equal++;
    const sides = {
      "in memory": inputOf(conversation(other)),
      "saved elsewhere": inputOf(saved(conversation(other))),
      // One file, as the next request of a conversation finds its earlier pictures.
      ...(same ? { "the same file": inputOf(first) } : {}),
    };
    for (const [side, right] of Object.entries(sides)) {
      expect(responseInputsEqual(left, right), `case ${index}, ${side}`).toBe(same);
      expect(responseInputsEqual(right, left), `case ${index}, ${side}, turned`).toBe(same);
    }
  }
  // Both answers were tried, many times each.
  expect(Math.min(equal, CASES - equal)).toBeGreaterThan(50);
});

it("compares every pair of small JSON values as their JSON", () => {
  const leaves = [undefined, null, 0, 1, Number.NaN, "", "0", true, [], {}];
  const values: unknown[] = [
    ...leaves,
    ...leaves.flatMap((one) => [[one], { a: one }, { image_url: one }]),
    ...leaves.flatMap((one) => leaves.map((two) => [one, two])),
    ...leaves.flatMap((one) =>
      leaves.flatMap((two) => [
        { a: one, b: two },
        { b: two, a: one },
      ]),
    ),
  ];
  const texts = values.map((value) => JSON.stringify([value]));
  const wrong: string[] = [];
  values.forEach((one, i) => {
    values.forEach((two, j) => {
      if (responseInputsEqual([one], [two]) !== (texts[i] === texts[j]))
        wrong.push(`${texts[i]} and ${texts[j]}`);
    });
  });
  expect(wrong).toEqual([]);
});

// With its pictures left in files, a conversation can pass the engine's longest
// string, which its new connection's whole request must fit in. It is summarized
// as any conversation past the model's window is, never failed on every try.
it("reads a request too long to write as a conversation past the model's window", async () => {
  const picture = { type: "image", mimeType: "image/png" };
  // What JSON.stringify throws at that length; writing 512 MB for it would cost each run a gigabyte.
  Object.defineProperty(picture, "data", {
    enumerable: true,
    get: () => {
      throw new RangeError("Invalid string length");
    },
  });
  Object.defineProperty(picture, SAVED_PICTURE, { value: "conversation.jsonl#1+16384" });
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "account-1" } };
  const apiKey = `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmVk`;
  let sent = 0;
  const answer = await stream(
    model as never,
    { messages: [{ role: "user", content: [picture], timestamp: 0 }] } as never,
    {
      apiKey,
      transport: "sse",
      fetch: async () => {
        sent++;
        return new Response("", { status: 500 });
      },
    },
  ).result();
  expect(sent).toBe(0);
  expect(answer.stopReason).toBe("error");
  expect(isContextOverflow(answer)).toBe(true);
});
