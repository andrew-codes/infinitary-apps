import { describe, expect, it, vi } from "vitest";
import { bashQuote } from "../../../tests/helpers/generatedCalls";
import { seatCommandTool } from "../axi/seatCommands";
import { validateToolArgs } from "../session/toolArgs";
import { type BoundTool, bindTool } from "../session/tools";
import { createEmitCardTool, EMIT_CARD_TOOL } from "./cardTool";
import { piToolOf } from "./toolSpec";

/**
 * The rule, from INF-20645's reproduction of issue #2786, where a consent's `allows` written
 * inside a button vanished and Decide automatically answered the card: a card whose action holds
 * a field actions do not take is never shown, and the refusal names the field and the action. A
 * field of the card itself is said to go beside actions; any other gets the list actions take.
 *
 * A bounded check: every field each caller's emit_card serves, and the made-up names below,
 * written in the first or the second action, on a card with a body and on a saved-story merge
 * card, through each door a call comes by, on the real tool.
 */

/** What an action takes, typed here; the served schema's own list is held in cardTool.test.ts. */
const TAKEN = ["id", "label", "default", "effect", "danger", "declines", "until"];
/** Two misspellings of real fields, and names every JavaScript object inherits. */
const MADE_UP = ["allow", "defaults", "constructor", "toString"];

type Host = (card: unknown) => string;

const CALLERS: Record<string, (onCard: Host) => BoundTool> = {
  "a crewmate": (onCard) => bindTool(EMIT_CARD_TOOL, { onCard } as never) as unknown as BoundTool,
  "a crewmate with a browser": (onCard) =>
    bindTool(EMIT_CARD_TOOL, { onCard, browser: {} } as never) as unknown as BoundTool,
  "the first mate": (onCard) =>
    createEmitCardTool(onCard, undefined, { role: "firstmate" }) as unknown as BoundTool,
};

type Args = Record<string, unknown> & { actions: Record<string, unknown>[] };

const DOORS: Record<string, (tool: BoundTool, args: Args) => Promise<unknown>> = {
  // Claude, Antigravity and the commands' own check share it (`validateToolArgs`).
  "typed tools": async (tool, args) => {
    const checked = validateToolArgs(tool, args);
    if (!checked.ok) throw new Error(checked.message);
    return tool.run(checked.data);
  },
  "Pi's typed tools": async (tool, args) => {
    const pi = piToolOf(tool) as unknown as {
      prepareArguments: (args: unknown) => Record<string, unknown>;
      execute: (id: string, params: Record<string, unknown>) => Promise<unknown>;
    };
    return pi.execute("call", pi.prepareArguments(args));
  },
  commands: async (tool, args) =>
    seatCommandTool([tool]).run({
      command: [
        "infinitary-card-axi emit",
        `--title ${bashQuote(String(args.title))}`,
        ...(args.body ? [`--body ${bashQuote(String(args.body))}`] : []),
        ...(args.presentation ? [`--presentation ${args.presentation}`] : []),
        `--actions ${bashQuote(JSON.stringify(args.actions))}`,
      ].join(" "),
    }),
};

const consent = (): Args => ({
  title: "Use your meter account for one check",
  body: "<p>The check signs in once and reads one page.</p>",
  actions: [
    { id: "yes", label: "Allow", default: true },
    { id: "no", label: "Not now" },
  ],
});
const savedStory = (): Args => ({
  title: "Ready to merge",
  presentation: 1,
  actions: [{ id: "merge", effect: { kind: "merge", after: "close" } }],
});

describe("a field inside an action that actions do not take", () => {
  for (const [caller, toolFor] of Object.entries(CALLERS))
    for (const [door, call] of Object.entries(DOORS))
      it(`refuses the card and says where the field goes: ${caller}, ${door}`, async () => {
        const onCard = vi.fn<Host>(() => "card-1");
        const tool = toolFor(onCard);
        const cardFields = Object.keys(
          (tool.parameters as unknown as { properties: Record<string, unknown> }).properties,
        ).filter((field) => !TAKEN.includes(field));
        expect(cardFields).toContain("required_actions");
        expect(cardFields.includes("allows")).toBe(caller !== "the first mate");

        const shapes = caller === "the first mate" ? [consent] : [consent, savedStory];
        for (const shape of shapes)
          for (const position of shape().actions.keys())
            for (const field of [...cardFields, ...MADE_UP]) {
              const args = shape();
              const action = args.actions[position] as Record<string, unknown>;
              // A field's own shape does not matter here: it is refused by name.
              action[field] = { action: "yes", covers: "One sign-in" };
              const refusal = await call(tool, args).then(
                () => "",
                (error: Error) => error.message,
              );
              const at = `${shape.name} ${position} ${field}`;
              expect(refusal, at).toContain(`action "${action.id}" holds ${field},`);
              if (cardFields.includes(field)) {
                expect(refusal, at).toContain("beside actions, not inside one");
              } else {
                expect(refusal, at).toContain(
                  "id, label, default, effect, danger, declines, until",
                );
                expect(refusal, at).not.toContain("beside actions");
              }
            }
        expect(onCard).not.toHaveBeenCalled();

        // The same cards without the field go up, so nothing else refused them.
        for (const shape of shapes) await call(tool, shape());
        expect(onCard).toHaveBeenCalledTimes(shapes.length);
      });
});
