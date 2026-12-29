import { formatRefusalList } from "@shared/refusalList";
import { type TObject, Type } from "typebox";
import type { BoundTool } from "../session/tools";
import type { AskCapture } from "./askCapture";
import { type HeldRead, unnamedAuthority } from "./turnSources";

/** Withdrawal must see a named message before even a bad origin can refuse the call. */
export function callSource(params: unknown) {
  const { ask_id, origin } = (params ?? {}) as Record<string, unknown>;
  const ids = Array.isArray(ask_id) ? ask_id : [ask_id];
  const messages = [
    ...new Set(ids.filter((id): id is string => typeof id === "string" && id !== "")),
  ];
  const namesOrigin = origin !== undefined && origin !== "";
  return { messages, namesOrigin, omitted: ask_id === undefined && !namesOrigin };
}

// These actions reach AskCapture.attach, including operation/card filing.
export const ATTRIBUTING_TOOLS: ReadonlySet<string> = new Set([
  "spawn_crewmate",
  "steer_crewmate",
  "interrupt_crewmate",
  "settle_task",
  "create_task",
  "update_task",
  "link_tasks",
  "emit_card",
  "app_change",
  "use_integration",
  "schedule_prompt",
  "record_knowledge",
  "flag_missed_escalation",
  "flag_duplicate",
  "personalize",
  "install_plugin",
]);

// Its rule is said once, in the first mate's core (FIRSTMATE_PROMPT_CORE's
// "EVERY TURN is about a task"), not on each of the sixteen tools that carry it.
const ASK_ID = Type.Optional(Type.String());

// The answering tool, whose ask_id may list several messages: one answer can
// answer a question and its correction, and each message then counts it
// (INF-6769).
const ANSWERING_TOOL = "emit_card";

// Work started, filed or steered may name several messages too: one task can
// be the work for a question and its correction, and a message left without it
// counts as having no work running and is forced to a second answer
// (INF-7157). The work carries every named message's pictures, so a set sent
// over several messages reaches the crewmate whole.
// i18n-exempt: a tool description served to the first mate
const WORK_ASK_IDS = Type.Optional(
  Type.Union([Type.String(), Type.Array(Type.String(), { minItems: 1 })], {
    description:
      "Every open_asks id this work answers, such as a question and its correction; the work carries their pictures.",
  }),
);

// The answering tool and the other work tools take the same list. It is served
// bare: the core's ask_id line holds the rule for every tool.
const WORK_ASK_IDS_BARE = Type.Optional(
  Type.Union([Type.String(), Type.Array(Type.String(), { minItems: 1 })]),
);

// i18n-exempt: served to the first mate as a refusal, never shown to a person
const UNREAD = "ask_id must name a message this turn has read.";

// These file or start work, which keeps the wake it answers as its origin (INF-2326).
const FILING_TOOLS = new Set(["spawn_crewmate", "create_task"]);

// The tools whose ask_id may list every message the work answers.
const WORK_TOOLS = new Set([...FILING_TOOLS, "steer_crewmate"]);

// The ids origin takes, short enough for a call template, which shows a description past
// TEMPLATE_PLACEHOLDER_MAX as the bare field name: shown `--origin "<origin>"`, a Pi first mate named
// the card the captain had replied under and was refused (INF-16711).
// i18n-exempt: a tool field's label served to the first mate
const ORIGIN_IDS = "Automation id, clicked card's id or reporting task key";

// i18n-exempt: a tool description served to the first mate
const ORIGIN = Type.Optional(
  Type.String({
    title: ORIGIN_IDS,
    description:
      "When this turn read several automation runs, card choices or crewmate reports, or one beside a captain message: the one answered, by automation id, card id or reporting task key, in place of a message. A card choice captain_resolutions lists counts too, when this work answers it. A reply under a card is the captain's message, not a card choice.",
  }),
);

/** Names each read run once, by a name `origin` accepts for it and the name it ran under, so the retry can copy one. */
function runList(runs: ReturnType<AskCapture["runNames"]>): string {
  return runs.map(({ id, run }) => (run.name ? `${id} ("${run.name}")` : id)).join(", ");
}

function severalRunsRefusal(runs: ReturnType<AskCapture["runNames"]>): string {
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `This turn read several automation runs: name the one this work answers with origin, one of ${runList(runs)}, or name the captain's message with ask_id.`;
}

/** Names each source read beside an automation's run by a name `origin` accepts. */
function unnamedRunRefusal(names: string[]): string {
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `This turn read several sources, an automation's run among them: name the one this work answers with origin, one of ${names.join(", ")}, or name the captain's message with ask_id.`;
}

/**
 * A captain's message the call left to the turn, read beside an automation's
 * run: work filed by omission would take the message as its source and lose
 * the run, its rule's notes and standing answers (INF-8162), and the host
 * never picks which one it answers.
 */
function messageBesideRunRefusal(askId: string, runs: ReturnType<AskCapture["runNames"]>): string {
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `This turn read the captain's message ${askId} and ${runs.length > 1 ? "automation runs" : "an automation's run"}: name the one this work answers, the message with ask_id or the run with origin, one of ${runList(runs)}.`;
}

/**
 * A captain's mid-turn steer the session accepted but has not yet marked read
 * sits beside another read source (report, click or run): omitting both ask_id
 * and origin would silently save the other source and leave the steer unattached
 * (INF-9278). An explicit empty ask_id still declares unrelated work.
 */
function steerBesideSourceRefusal(askIds: readonly string[], sources: readonly string[]): string {
  const messages =
    askIds.length > 1
      ? // i18n-exempt: a refusal served to the first mate, never shown to a person
        `the captain's messages ${askIds.join(", ")}`
      : // i18n-exempt: a refusal served to the first mate, never shown to a person
        `the captain's message ${askIds[0]}`;
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  const sourceList = sources.length > 0 ? `, one of ${sources.join(", ")}` : "";
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `This turn holds ${messages} mid-turn beside another source: name the one this work answers, the message with ask_id (or "" if unrelated) or the source with origin${sourceList}.`;
}

/** The captain's messages the running turn holds, and the other sources it read, as the host holds them. */
export type HeldSources = { messages: readonly string[]; reads: readonly HeldRead[] };

const NONE_HELD: HeldSources = { messages: [], reads: [] };

// i18n-exempt: a refusal part served to the first mate, never shown to a person
const READ_REST = "read the turn's inbox wakes for the rest";

/**
 * An `origin` the turn cannot name. The refusal names every source the turn
 * holds and offers only calls the host then lets through (docs/principles.md,
 * "A refusal carries what passes"): each name `origin` takes; every message
 * the call named together, when it named several and the turn holds one of
 * them, else each message the turn holds by `ask_id`; and `ask_id ""` or
 * `origin` left out where the checks after this one take it. A wake no origin names is listed as one, so
 * a turn that read wakes never reads as having read none (#2108).
 */
function unknownOriginRefusal(
  named: unknown,
  held: HeldSources,
  capture: AskCapture,
  filing: boolean,
  declared: readonly string[],
): string {
  const given = typeof named === "string" ? `"${named}"` : String(named);
  const origins = [...new Set([...capture.readSourceNames(), ...capture.toldChoiceNames()])];
  const unnamed = [
    ...new Set(held.reads.filter((read) => !read.turnOrigin?.refs.length).map((read) => read.name)),
  ];
  const { messages } = held;
  // Filing among several runs, or a run beside another source, keeps a run
  // only when the call names one, so neither ask_id "" nor leaving origin
  // out passes there (severalRunsRefusal, unnamedRunRefusal).
  const namesRun =
    filing && (capture.severalRuns().length > 0 || capture.unnamedRunSources().length > 0);
  const calls: string[] = [];
  if (origins.length > 0)
    calls.push(
      // i18n-exempt: a refusal part served to the first mate, never shown to a person
      `origin set to ${origins.length > 1 ? "one of " : ""}${formatRefusalList(origins, READ_REST)}`,
    );
  // Earlier messages alone carry no authority, so a call naming only those may be refused again.
  if (declared.length > 1 && declared.some((id) => messages.includes(id)))
    calls.push(
      // i18n-exempt: a refusal part served to the first mate, never shown to a person
      `ask_id still set to all of ${declared.join(", ")}, with origin left out`,
    );
  else if (messages.length > 0)
    calls.push(
      // i18n-exempt: a refusal part served to the first mate, never shown to a person
      `ask_id set to ${messages.length > 1 ? "one of " : ""}${messages.join(", ")} for the captain's message`,
    );
  // With no message held, leaving origin out takes what the turn's sources
  // agree on, and ask_id "" takes the least they give where they disagree
  // (unnamedAuthority, leastAuthority); beside a message, only ask_id ""
  // leaves the message out. A filing that leaves origin out takes the
  // turn's latest message, even one it does not hold, and is refused beside
  // a run (messageBesideRunRefusal).
  if (!namesRun) {
    const omits =
      messages.length === 0 &&
      !(filing && capture.current() && capture.runNames().length > 0) &&
      !("refused" in unnamedAuthority(held.reads));
    calls.push(
      omits
        ? // i18n-exempt: a refusal part served to the first mate, never shown to a person
          "origin left out"
        : // i18n-exempt: a refusal part served to the first mate, never shown to a person
          `ask_id "" for work that answers none of the captain's messages`,
    );
  }
  const readNone = messages.length === 0 && held.reads.length === 0 && origins.length === 0;
  const holds =
    unnamed.length > 0
      ? // i18n-exempt: a refusal part served to the first mate, never shown to a person
        ` This turn holds ${formatRefusalList(unnamed, READ_REST)}.`
      : "";
  const last = calls.pop();
  const ways = calls.length > 0 ? `${calls.join("; ")}; or ${last}` : last;
  // i18n-exempt: a refusal served to the first mate, never shown to a person
  return `origin ${given} names no automation run, card choice or crewmate report this turn has read${readNone ? "; this turn read none" : ""}.${holds} Call again with ${ways}.`;
}

// Work keeps one source: a message makes it the captain's, a run its rule's,
// and the host never keeps one and drops the other. A click or a report named
// beside a message keeps the message, as the core's ask_id line asks.
// i18n-exempt: a refusal served to the first mate, never shown to a person
const BOTH_NAMED =
  "Name one source this work answers: ask_id for a captain's message, or origin for an automation run, not both.";

// Every other tool's is served bare: the core's ask_id line says when to name
// origin, create_task's says which ids, and the refusal names each held run.
const ORIGIN_BARE = Type.Optional(Type.String({ title: ORIGIN_IDS }));

// Distribute over the tool union so each name keeps its own argument schema.
type AttributedTool<Tool> =
  Tool extends BoundTool<infer Name, infer Params>
    ? Params extends TObject
      ? BoundTool<
          Name,
          TObject<
            Params["properties"] & {
              ask_id: Name extends
                | typeof ANSWERING_TOOL
                | "spawn_crewmate"
                | "create_task"
                | "steer_crewmate"
                ? typeof WORK_ASK_IDS
                : typeof ASK_ID;
              origin: typeof ORIGIN;
            }
          >
        >
      : never
    : never;

/**
 * One action's source, shared by both session backends and every attachment
 * writer. `witnessed` says whether this step read the message; one it did
 * not read may still be named when `nameRefusal` gives no reason against
 * it (INF-2664: any open message a finished reply has read).
 */
export function withAskAttribution<Tool extends BoundTool>(
  tool: Tool,
  capture: AskCapture,
  witnessed: (askId: string) => boolean,
  nameRefusal: (askId: string) => string | undefined = () => UNREAD,
  unreadSteers: () => readonly string[] = () => [],
  besideSources: () => string | undefined = () => undefined,
  held: () => HeldSources = () => NONE_HELD,
): AttributedTool<Tool> {
  const parameters = {
    ...tool.parameters,
    properties: {
      ...tool.parameters.properties,
      ask_id:
        tool.name === "spawn_crewmate"
          ? WORK_ASK_IDS
          : tool.name === ANSWERING_TOOL || WORK_TOOLS.has(tool.name)
            ? WORK_ASK_IDS_BARE
            : ASK_ID,
      origin: tool.name === "create_task" ? ORIGIN : ORIGIN_BARE,
    },
  };
  return {
    ...tool,
    parameters: ATTRIBUTING_TOOLS.has(tool.name) ? parameters : tool.parameters,
    run: (params: Parameters<Tool["run"]>[0], signal?: AbortSignal) => {
      if (!ATTRIBUTING_TOOLS.has(tool.name)) return tool.run(params, signal);
      const { ask_id: given, ...rest } = params as Record<string, unknown>;
      const filing = FILING_TOOLS.has(tool.name);
      const { origin: named, ...input } = rest;
      const list =
        Array.isArray(given) && (tool.name === ANSWERING_TOOL || WORK_TOOLS.has(tool.name));
      if (
        given !== undefined &&
        typeof given !== "string" &&
        !(list && given.length > 0 && given.every((id) => typeof id === "string" && id !== ""))
      )
        throw new Error("ask_id must name a read message, or be empty for unrelated work.");
      const { messages: declaredIds, namesOrigin, omitted } = callSource(params);
      for (const declared of declaredIds) {
        if (witnessed(declared)) continue;
        const refusal = nameRefusal(declared);
        if (refusal) throw new Error(refusal);
      }
      const [first, ...also] = declaredIds;
      const answered = typeof named === "string" && named ? capture.readOrigin(named) : undefined;
      if (answered?.origin.kind === "automation" && declaredIds.length > 0)
        throw new Error(BOTH_NAMED);
      // A named origin is the work's source in place of the turn's latest message.
      const askId = omitted ? capture.current()?.id : first;
      const declares = declaredIds.length > 0;
      if (!namesOrigin) {
        const steers = filing && given === undefined ? unreadSteers() : [];
        if (steers.length > 0 && capture.hasReadOrigins())
          throw new Error(steerBesideSourceRefusal(steers, capture.readSourceNames()));
        const runs = filing && !askId ? capture.severalRuns() : [];
        if (runs.length > 0) throw new Error(severalRunsRefusal(capture.runNames()));
        const sources = filing && !askId ? capture.unnamedRunSources() : [];
        if (sources.length > 0) throw new Error(unnamedRunRefusal(sources));
        const besideRun = filing && askId && given === undefined ? capture.runNames() : [];
        if (askId && besideRun.length > 0)
          throw new Error(messageBesideRunRefusal(askId, besideRun));
        const beside = given === undefined ? besideSources() : undefined;
        if (beside) throw new Error(beside);
        return capture.withAsk(
          askId,
          () => tool.run(input, signal),
          undefined,
          declares,
          also,
          omitted,
        );
      }
      const runs = answered || !filing ? [] : capture.severalRuns();
      if (runs.length > 0) throw new Error(severalRunsRefusal(capture.runNames()));
      if (!answered)
        throw new Error(unknownOriginRefusal(named, held(), capture, filing, declaredIds));
      return capture.withAsk(askId, () => tool.run(input, signal), answered, declares, also);
    },
  } as unknown as AttributedTool<Tool>;
}
