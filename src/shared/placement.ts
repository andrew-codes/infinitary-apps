import { z } from "zod";
import { chipWords, HERE, PLACE_SAID, SYSTEM_WORDS } from "./deviceNames";
import {
  type ComputerReach,
  computerReachSchema,
  type DeviceSystem,
  deviceChipSchema,
  deviceSystemSchema,
  servedAwayWord,
} from "./devices";
import { directionChangeTextSchema } from "./directionText";
import {
  englishOf,
  type Said,
  type SaidPart,
  said,
  saidPart,
  saidPartSchema,
  saidSchema,
} from "./i18n/said";
import { loadDemandSchema } from "./load";
import { projectBlockSchema } from "./projectBlocks";
import { computerResourceReadingSchema, RESOURCE_READ_TIMEOUT_MS } from "./resources";
import { computerSignInsSchema } from "./signIns";

/** Work platforms only; a paired phone or an unsupported OS is not a worker. */
export const placementSystemSchema = z.enum(["macos", "linux"]);
export type PlacementSystem = z.infer<typeof placementSystemSchema>;
/**
 * A system Automatic compares: a declared one, or the home's own when
 * nobody declared one, and what a computer that runs work answers it runs
 * (docs/windows.md, "Automatic on a Windows home"). Windows is in this set
 * but not in the one a project declares above, which views read: a project
 * cannot declare it, so a task inherits it only from a Windows home, and a
 * saved snapshot leaves it out of its systems (`publishedSystems`). Only a
 * home reads a computer's answer, and a home from before the
 * `windows-runs-work` change never asks a Windows PC, which it pairs as a
 * device that only controls.
 */
export const workSystemSchema = z.enum(["macos", "linux", "windows"]);
export type WorkSystem = z.infer<typeof workSystemSchema>;

/** The systems a published shape may carry: all of them, or none when one has no published word. */
export function publishedSystems(systems: readonly WorkSystem[]): PlacementSystem[] | undefined {
  const published = systems.flatMap((system) => {
    const parsed = placementSystemSchema.safeParse(system);
    return parsed.success ? [parsed.data] : [];
  });
  return published.length === systems.length ? published : undefined;
}
export const placementProfileSchema = z.enum(["conversation", "standard", "heavy"]);
export type PlacementProfile = z.infer<typeof placementProfileSchema>;

/**
 * Explicit project requirements and task refinements, never inferred from text.
 * Omitted platform fields inherit the home platform, not universal portability.
 * A task narrows declared platforms and adds tools; it cannot waive project needs.
 */
export const placementRequirementsSchema = z.strictObject({
  systems: z.array(placementSystemSchema).min(1).max(2).optional(),
  chips: z.array(deviceChipSchema).min(1).max(2).optional(),
  tools: z
    .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/))
    .max(32)
    .optional(),
  profile: placementProfileSchema.optional(),
});
export type PlacementRequirements = z.infer<typeof placementRequirementsSchema>;
/** A platform field filled from this computer's own because nobody declared it (INF-1456). */
export const placementInheritedSchema = z.enum(["systems", "chips"]);
export type PlacementInherited = z.infer<typeof placementInheritedSchema>;

/** Advisory admission budget, not an enforced process limit or measured prediction. */
export type PlacementDemand = { cpu: number; memoryBytes: number };
const GIB = 1024 ** 3;
export const PLACEMENT_DEMANDS: Readonly<Record<PlacementProfile, Readonly<PlacementDemand>>> = {
  conversation: { cpu: 0.25, memoryBytes: GIB / 2 },
  standard: { cpu: 0.5, memoryBytes: 2 * GIB },
  heavy: { cpu: 2, memoryBytes: 4 * GIB },
};

export type PlacementFact = "available" | "unavailable" | "unknown";
export const placementRejectionSchema = z.enum([
  "requirements-invalid",
  "out-of-reach",
  "older-firstmate",
  "work-disabled",
  "outside-hours",
  "bound-elsewhere",
  "platform-unknown",
  "system-incompatible",
  "chip-incompatible",
  "tool-unknown",
  "tool-unavailable",
  "project-unknown",
  "project-unavailable",
  "model-unknown",
  "model-unavailable",
  "model-floor",
  "physical-computer-unknown",
  "resources-unknown",
  "resources-stale",
  "resources-invalid",
  "reservations-invalid",
  "memory-unavailable",
  "cpu-busy",
  "memory-busy",
  "model-preferred-elsewhere",
]);
export type PlacementRejection = z.infer<typeof placementRejectionSchema>;

export const AUTOMATIC_COMPUTER = "automatic";
export const AUTOMATIC_WORD = "Automatic";
export const PLACEMENT_FACTS_ORDER = "inf:computer:placement";
export const PLACEMENT_FACTS_SINCE = "8.0.0";
export const PLACEMENT_FACT_MAX_AGE_MS = 10_000;
/**
 * The ask's way to a computer that runs work and its answer's way back: the
 * home's limit on the ask (`RESOURCE_READ_TIMEOUT_MS`) runs from before the
 * ask leaves, so that computer's own read must end this much sooner.
 */
const PLACEMENT_FACTS_TRAVEL_MS = 1_000;
/**
 * How long a computer that runs work reads its placement facts before it
 * answers with what it has (`answerPlacementFacts`), so the answer reaches
 * the home within the home's limit (INF-3164).
 */
export const PLACEMENT_FACTS_ANSWER_MS = RESOURCE_READ_TIMEOUT_MS - PLACEMENT_FACTS_TRAVEL_MS;

const factSchema = z.enum(["available", "unavailable", "unknown"]);
// Project and task can each name 32 different programs, plus the implicit Git requirement.
const RESOLVED_TOOL_LIMIT = 65;
export const placementFactsRequestSchema = z.strictObject({
  tools: z.array(placementRequirementsSchema.shape.tools.unwrap().element).max(RESOLVED_TOOL_LIMIT),
  /** The exact project's origin, stripped of embedded sign-in material. */
  origin: z.string().min(1).max(4096).optional(),
  /** The host's number for the account the project uses, asked only of a computer that lists `project-organization-block`. */
  account: z.string().min(1).max(100).optional(),
});
export type PlacementFactsRequest = z.infer<typeof placementFactsRequestSchema>;
export const placementFactsSchema = z.object({
  system: workSystemSchema.optional(),
  chip: deviceChipSchema.optional(),
  /**
   * Hash of the system identity of the computer its readings measure, a virtual
   * machine's own, common to every user; unknown fails closed.
   */
  physicalComputerId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  tools: z.record(z.string(), factSchema),
  projectAccess: factSchema,
  /**
   * The host whose own sign-in this computer lacks for the project, read from
   * git's typed refusal (`forgeAuthRequired`), with `projectAccess`
   * unavailable. A home that predates it drops it and reads unavailable alone.
   */
  projectSignIn: z.string().min(1).max(255).optional(),
  /**
   * What the project's host names as stopping this computer's own sign-in,
   * with `projectAccess` unavailable and no `projectSignIn`. A home that
   * predates it drops it and reads unavailable alone.
   */
  projectBlock: projectBlockSchema.optional(),
  /**
   * The read ended before the project's host answered, with `projectAccess`
   * unknown for want of time alone, never for a failure of its own. A home
   * that predates it drops it and reads unknown alone.
   */
  projectUnanswered: z.literal(true).optional(),
});
export type PlacementFacts = z.infer<typeof placementFactsSchema>;
export const placementFactsAnswerSchema = placementFactsSchema.extend({
  /** Actual identities served by this computer's own accounts, never the home's catalog. */
  signIns: computerSignInsSchema.nullable(),
});

const demandSchema = z.object({
  cpu: z.number().nonnegative(),
  memoryBytes: z.number().int().nonnegative(),
});
const modelSchema = z.object({ provider: z.string().max(256), id: z.string().max(256) });

/** How many characters of a direction a line quotes; the list of directions holds the whole text. */
const DIRECTION_QUOTE_CHARS = 160;

/**
 * A standing direction as a wait, Details, Activity and a Devices row quote
 * it: on one line, less one closing full stop, which the line's own sentence
 * supplies. A direction can run to a page, so a longer one is quoted by its
 * opening, cut after a whole word where its language spaces words.
 */
export function directionQuote(direction: string): string {
  const line = direction
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(?<!\.)[.。]$/, "");
  const characters = [...line];
  if (characters.length <= DIRECTION_QUOTE_CHARS) return line;
  const opening = characters.slice(0, DIRECTION_QUOTE_CHARS - 1).join("");
  const space = opening.lastIndexOf(" ");
  const whole = space > opening.length - 40 ? opening.slice(0, space) : opening;
  return `${whole.replace(/[\s,;:，、；：]+$/, "")}…`;
}

/**
 * What the newest computer answer naming a standing direction said of one
 * computer, for its Settings -> Devices row (docs/helper.md, "Which computer
 * a new task starts on"): use it, avoid it, or not now. `computerId` null is
 * the home computer.
 */
export const computerDirectedSchema = z.strictObject({
  computerId: z.string().nullable(),
  says: z.enum(["use", "avoid", "not-now"]),
  direction: directionChangeTextSchema,
});
export type ComputerDirected = z.infer<typeof computerDirectedSchema>;

/** One bounded historical explanation, saved at commitment, never read as fresh capacity. */
export const placementSnapshotSchema = z.object({
  version: z.literal(1),
  at: z.number(),
  computerId: z.string().nullable(),
  computerName: z.string().max(256),
  physicalComputerId: z.string().regex(/^[a-f0-9]{64}$/),
  orderId: z.string().min(1).max(128),
  origin: z.string().max(4096).optional(),
  /** Present only when an answered basis changed the ordinary placement winner. */
  basis: z
    .object({
      taskId: z.string(),
      taskKey: z.string(),
      computerId: z.string().nullable(),
    })
    .optional(),
  /**
   * Present when the decision model picked this computer, reading the
   * person's standing directions (`src/core/placed/computerChoice.ts`), with
   * the model that answered. Absent when the ordinary rules chose.
   */
  picked: z
    .object({
      source: z.string().max(256).optional(),
      /** The standing direction that decided, on one line (`directionQuote`). */
      direction: directionChangeTextSchema.optional(),
    })
    .optional(),
  /**
   * The chosen Mac was short on memory and took this start as its one task
   * at a time (docs/routing.md, "One task at a time on a Mac short on
   * memory"); absent when it had room.
   */
  oneTask: z.literal(true).optional(),
  demand: demandSchema,
  model: modelSchema,
  acceptedFallback: z.boolean(),
  requirements: placementRequirementsSchema.extend({
    tools: z
      .array(placementRequirementsSchema.shape.tools.unwrap().element)
      .max(RESOLVED_TOOL_LIMIT),
    /** The platform fields filled from the home's own; absent on a historical snapshot. */
    inherited: z.array(placementInheritedSchema).max(2).optional(),
  }),
  candidateCount: z.number().int().positive(),
  candidates: z
    .array(
      z.object({
        computerId: z.string().nullable(),
        name: z.string().max(256),
        physicalComputerId: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        /**
         * Never `outside-hours`, which an older app's strict reason list
         * cannot read: that refusal is `outsideHours` beside it.
         */
        rejections: z.array(placementRejectionSchema).max(32),
        /** It was outside the hours it takes work the app places (docs/devices.md, "Work hours"); absent otherwise. */
        outsideHours: z.literal(true).optional(),
        /** The core's one reach reading when it was compared; absent for this Mac and on a historical row. Out of reach reads connecting while it was connecting. */
        reach: computerReachSchema.optional(),
        /** It was being updated when it was compared (`DeviceView.updating`); absent otherwise. */
        updating: z.literal(true).optional(),
        /** That update was a restart (`DeviceView.restarting`); absent otherwise. */
        restarting: z.literal(true).optional(),
        missingTools: z.array(z.string().max(80)).max(RESOLVED_TOOL_LIMIT),
        /** What its fresh reading said it runs; absent when unread and on a historical row. */
        system: deviceSystemSchema.optional(),
        chip: deviceChipSchema.optional(),
        reading: computerResourceReadingSchema,
        factsAgeMs: z.number().nonnegative().nullable(),
        capacity: demandSchema.nullable(),
        reserved: demandSchema,
        remaining: demandSchema.nullable(),
        model: modelSchema.nullable(),
        preferenceRank: z.number().nonnegative().nullable(),
      }),
    )
    .max(64),
});
export type PlacementSnapshot = z.infer<typeof placementSnapshotSchema>;
export const committedPlacementSchema = z.object({
  snapshot: placementSnapshotSchema,
  /** Pending until a proven end, or a later observation includes running demand. */
  reservation: z.enum(["pending", "observed", "ended"]),
  /** Written before asynchronous preparation, so closing an unsent start is provably safe. */
  preparationStarted: z.boolean().optional(),
});
export type CommittedPlacement = z.infer<typeof committedPlacementSchema>;

type PlacementReasonOf = Pick<
  PlacementSnapshot,
  "computerId" | "computerName" | "basis" | "picked" | "oneTask"
>;

/**
 * The commitment's reason as a saved fact (docs/i18n.md, "Saved facts").
 * The first mate's own computer (`computerId` null) fills its blank as a
 * place (`PLACE_SAID.this`), never by its row's English name, so the line
 * says this computer in the reader's language and another computer's window
 * names it (`placesAs`).
 */
export function placementReasonSaid(snapshot: PlacementReasonOf): Said {
  const computer = snapshot.computerId === null ? PLACE_SAID.this : snapshot.computerName;
  if (snapshot.picked?.direction)
    return said("placeDirectedChose", { computer, direction: snapshot.picked.direction });
  if (snapshot.picked)
    return snapshot.picked.source
      ? said("placePickedChoseBy", { computer, model: snapshot.picked.source })
      : said("placePickedChose", { computer });
  if (snapshot.oneTask) return said("placeChoseOneTask", { computer });
  return snapshot.basis
    ? said("placeChoseBeside", { computer, task: snapshot.basis.taskKey })
    : said("placeChose", { computer });
}

export function placementReason(snapshot: PlacementReasonOf): string {
  return englishOf(placementReasonSaid(snapshot));
}

/**
 * The task note that says which computer Automatic chose: its English
 * beside its fact, which Activity says as that fact (`feedLine`), with no
 * "Noted:" before it (docs/i18n/noted-lines.md).
 */
export function placementReasonNote(snapshot: PlacementReasonOf): {
  text: string;
  data: { said: Said; feedLine: true };
} {
  const fact = placementReasonSaid(snapshot);
  return { text: englishOf(fact), data: { said: fact, feedLine: true } };
}

/**
 * A wait saved as a fact beside its English (docs/i18n.md, "Saved facts").
 * The annotation lets a bundle that never reads a wait made at load leave
 * the message catalog out, as `englishOf`'s does.
 */
/* @__NO_SIDE_EFFECTS__ */
function waitSaid(kind: PlacementWaitKind, fact: SaidPart): PlacementWait {
  return { kind, words: englishOf(fact), said: fact };
}
/** A wait whose computers have not been compared yet. */
export const UNCOMPARED_WAIT = waitSaid("room", saidPart("placeUncomparedWait"));
export const MODEL_WAIT = waitSaid("model", saidPart("placeModelWait"));
/** The model wait of a task whose model the captain named, which runs only where it is served. */
export function placementNamedModelWait(model: string): PlacementWait {
  return waitSaid("model", saidPart("placeNamedModelWait", { model }));
}
/**
 * A program part's named model the captain placed at premium without its
 * program's premium ask (INF-7694), saved as a fact beside its English.
 */
export function placementPremiumModelWait(model: string): PlacementWait {
  return waitSaid("model", saidPart("placePremiumModelWait", { model }));
}
/**
 * A task whose project no account serving it may run (docs/subscriptions-tab.md,
 * "Use on"): every account it could use leaves its project out. It waits as
 * a spent allowance does, saved as a fact beside its English.
 */
export function placementUseOnWait(project: string): PlacementWait {
  return waitSaid("model", saidPart("placeUseOnWait", { project }));
}
/**
 * A task that only a sign-in a cut-off withholds on this computer would
 * serve (docs/helper.md, "Runs on"): it waits, as a task for another
 * computer waits for that computer's own sign-in, and starts by itself once
 * it serves again. Saved as a fact beside its English.
 */
export function placementSignInWait(provider: string): PlacementWait {
  return waitSaid("model", saidPart("placeSignInWait", { provider }));
}
/**
 * A task that branches from another whose crewmate closed while its work
 * is still on the computer that ran it: it waits for that work to come
 * home and be saved (docs/task-record.md, "A typed result and where a
 * working copy starts"), saved as a fact beside its English.
 */
export function placementSourceHomeWait(task: string, computer: string): PlacementWait {
  return waitSaid("other", saidPart("placeSourceHomeWait", { task, computer }));
}
/** Room on the computers that could take a task, all of it set aside for other tasks that are starting. */
export const HELD_ROOM_WAIT = waitSaid("room", saidPart("placeHeldRoomWait"));
/** A Mac short on memory takes one task at a time, and a crewmate is at work or starting there. */
export const ONE_TASK_ROOM_WAIT = waitSaid("room", saidPart("placeOneTaskWait"));
/*
 * A wait names the computer it waits for by its name, or by null for this
 * computer. A wait's fact fills another fact's blank (`placeTaskWait`), so
 * its own blanks take words alone and cannot take this computer's catalog
 * part (`PLACE_SAID.this`); a wait for this computer is a message of its
 * own instead, which says this computer in each language, in the case its
 * sentence needs (docs/i18n.md, "Saved facts").
 */

/**
 * The wait for the computer the decision model picked from the captain's
 * standing directions: for it to come back in reach, or for room on it,
 * quoting the direction that decided when the answer named one. This
 * computer is never out of its own reach, so it waits only for room.
 */
export function placementPickedWait(
  computer: string | null,
  away: boolean,
  direction?: string,
): PlacementWait {
  const quoted = direction ? directionQuote(direction) : undefined;
  if (computer === null)
    return waitSaid(
      "room",
      quoted
        ? saidPart("placeDirectedRoomWaitHere", { direction: quoted })
        : saidPart("placePickedRoomWaitHere"),
    );
  if (quoted)
    return away
      ? waitSaid("other", saidPart("placeDirectedAwayWait", { computer, direction: quoted }))
      : waitSaid("room", saidPart("placeDirectedRoomWait", { computer, direction: quoted }));
  return away
    ? waitSaid("other", saidPart("placePickedAwayWait", { computer }))
    : waitSaid("room", saidPart("placePickedRoomWait", { computer }));
}

/**
 * The wait of a task the standing directions keep off every computer now,
 * such as while someone uses it: it waits for `computer` whatever its
 * room, quoting the direction that decided when the answer named one.
 */
export function placementDirectedHoldWait(
  computer: string | null,
  direction?: string,
): PlacementWait {
  const quoted = direction ? directionQuote(direction) : undefined;
  if (computer === null)
    return waitSaid(
      "other",
      quoted
        ? saidPart("placeDirectedHoldWaitHere", { direction: quoted })
        : saidPart("placeHoldWaitHere"),
    );
  return quoted
    ? waitSaid("other", saidPart("placeDirectedHoldWait", { computer, direction: quoted }))
    : waitSaid("other", saidPart("placeHoldWait", { computer }));
}

const WEEKDAY_WAITS = [
  "placeHoursWaitSunday",
  "placeHoursWaitMonday",
  "placeHoursWaitTuesday",
  "placeHoursWaitWednesday",
  "placeHoursWaitThursday",
  "placeHoursWaitFriday",
  "placeHoursWaitSaturday",
] as const;
const WEEKDAY_WAITS_HERE = [
  "placeHoursWaitSundayHere",
  "placeHoursWaitMondayHere",
  "placeHoursWaitTuesdayHere",
  "placeHoursWaitWednesdayHere",
  "placeHoursWaitThursdayHere",
  "placeHoursWaitFridayHere",
  "placeHoursWaitSaturdayHere",
] as const;

/**
 * The wait of an Automatic task every computer that could run it keeps off
 * for now by its hours (docs/devices.md, "Work hours"): it waits for
 * `computer`, null for this one, whose hours open first, at `at`. An opening on another
 * date names its weekday, which a time alone would read as today; the
 * weekday is the placing process's own, as its hours' days are read in it.
 */
export function placementHoursWait(
  computer: string | null,
  at: number,
  now: number = Date.now(),
): PlacementWait {
  const time = { time: at };
  const opens = new Date(at);
  const day = opens.toDateString() === new Date(now).toDateString() ? -1 : opens.getDay();
  return waitSaid(
    "other",
    computer === null
      ? saidPart(WEEKDAY_WAITS_HERE[day] ?? "placeHoursWaitHere", { time })
      : saidPart(WEEKDAY_WAITS[day] ?? "placeHoursWait", { computer, time }),
  );
}

/**
 * What a wait waits for, as Activity tells waits apart: a model, room on a
 * computer, or each computer's other reasons. Room covers spare processing
 * capacity, spare memory and room set aside for other starts, which one
 * quarter-second reading to the next can trade, and a wait not yet compared.
 * The words name the check from the latest readings; Activity says a wait
 * again only when this changes.
 */
export const placementWaitKindSchema = z.enum(["model", "room", "other"]);
export type PlacementWaitKind = z.infer<typeof placementWaitKindSchema>;
/** The latest Automatic wait: what it waits for, and the words that say why. */
export const placementWaitSchema = z.object({
  kind: placementWaitKindSchema,
  words: z.string(),
  /**
   * The words as a fact, worded where they are shown; `words` is its English
   * (docs/i18n.md, "Saved facts"). Every wait carries one but the wait that
   * names each compared computer's own reasons, and a wait saved before its
   * fact was.
   */
  said: saidPartSchema.optional(),
  /** When this kind of placement wait began; unchanged by fresh resource readings. */
  since: z.number().optional(),
});
export type PlacementWait = z.infer<typeof placementWaitSchema>;

const BUSY_REJECTIONS: readonly PlacementRejection[] = ["cpu-busy", "memory-busy"];
/** The refusals that room on that computer, or a better model elsewhere, ends. */
export const ROOM_REJECTIONS: readonly PlacementRejection[] = [
  ...BUSY_REJECTIONS,
  "model-preferred-elsewhere",
];
const MODEL_REJECTIONS: readonly PlacementRejection[] = ["model-unavailable", "model-floor"];
const FLOOR_REJECTIONS: readonly PlacementRejection[] = ["model-floor"];

/**
 * The refusals a wait reads from one compared computer. Only a computer
 * whose project read ran out of time is refused both for project access
 * unknown and for room (`evaluatePlacement`): while room refuses it, room
 * is what it waits for, as it would be had the host answered in time, so a
 * slow project host never turns a room wait into another kind, which
 * Activity says again and which restarts the wait's time (#1161).
 */
export function waitRejections(
  rejections: readonly PlacementRejection[],
): readonly PlacementRejection[] {
  return rejections.includes("project-unknown") &&
    rejections.some((reason) => BUSY_REJECTIONS.includes(reason))
    ? rejections.filter((reason) => reason !== "project-unknown")
    : rejections;
}

/** Whether some computer was refused for these reasons alone. */
function onlyFor(
  rejections: readonly (readonly PlacementRejection[])[],
  reasons: readonly PlacementRejection[],
): boolean {
  return rejections.some(
    (row) => row.length > 0 && row.every((reason) => reasons.includes(reason)),
  );
}

/** One compared computer, as a wait reads it. */
export type PlacementWaitRow = {
  /** The computer's name, as Task Details writes it. */
  name: string;
  /** This computer: a wait for it says so in the reader's words, never by `name`. */
  here?: true | undefined;
  rejections: readonly PlacementRejection[];
  /** The core's one reach reading; absent for this Mac. Out of reach reads connecting while it is connecting. */
  reach?: ComputerReach | undefined;
  /** It is being updated (`DeviceView.updating`): out of reach reads updating. */
  updating?: true | undefined;
  /** That update is a restart (`DeviceView.restarting`): out of reach reads restarting. */
  restarting?: true | undefined;
  /** Its own room before pending starts are taken off; null when unknown. */
  capacity: PlacementDemand | null;
  /** A Mac short on memory whose one task at a time is taken (`PlacementEvaluation.oneTaskTaken`). */
  oneTaskTaken?: true | undefined;
  /** When the hours it takes work the app places next open, for a row refused as `outside-hours`. */
  opensAt?: number | undefined;
};

/** The room checks a room wait names. */
const ROOM_CHECKS = [
  { reason: "cpu-busy", fits: (room, demand) => room.cpu >= demand.cpu },
  { reason: "memory-busy", fits: (room, demand) => room.memoryBytes >= demand.memoryBytes },
] as const satisfies readonly {
  reason: PlacementRejection;
  fits: (room: PlacementDemand, demand: PlacementDemand) => boolean;
}[];

/** A room wait by what is short and whether other starts also hold some of the room. */
function spareWait(cpu: boolean, memory: boolean, held: boolean): PlacementWait {
  const fact =
    cpu && memory
      ? saidPart(held ? "placeSpareCpuMemoryHeldWait" : "placeSpareCpuMemoryWait")
      : cpu
        ? saidPart(held ? "placeSpareCpuHeldWait" : "placeSpareCpuWait")
        : saidPart(held ? "placeSpareMemoryHeldWait" : "placeSpareMemoryWait");
  return waitSaid("room", fact);
}

/**
 * Why an Automatic start waits, from each computer's typed rejections: the
 * model when a computer that could otherwise take the task was refused only
 * for its model and none waits only for room. Otherwise the check that
 * refused the computers that could take it but for room: its own spare
 * processing capacity or memory, a Mac short on memory that takes one task at
 * a time, or only the room set aside for other tasks that are starting.
 * With no such computer, each computer's own reasons.
 */
export function placementWait(
  rows: readonly PlacementWaitRow[],
  demand: PlacementDemand,
  /** The model the captain named, when no computer whose models were read serves it: its model wait names it. */
  named?: string,
): PlacementWait {
  const rejections = rows.map((row) => waitRejections(row.rejections));
  if (onlyFor(rejections, MODEL_REJECTIONS) && !onlyFor(rejections, ROOM_REJECTIONS))
    return named ? placementNamedModelWait(named) : MODEL_WAIT;
  const busy = rows.filter((_row, index) => {
    const reasons = rejections[index] ?? [];
    return reasons.length > 0 && reasons.every((reason) => BUSY_REJECTIONS.includes(reason));
  });
  if (busy.some((row) => row.oneTaskTaken)) return ONE_TASK_ROOM_WAIT;
  if (busy.length > 0) {
    // Short on its own reading, or short only once other starts' room is taken off.
    const short = new Set<PlacementRejection>();
    let held = false;
    for (const row of busy)
      for (const check of ROOM_CHECKS) {
        if (!row.rejections.includes(check.reason)) continue;
        if (row.capacity && check.fits(row.capacity, demand)) held = true;
        else short.add(check.reason);
      }
    if (short.size === 0) return HELD_ROOM_WAIT;
    return spareWait(short.has("cpu-busy"), short.has("memory-busy"), held);
  }
  // No computer inside its hours could take it but for room or its model,
  // and one could once its hours open: it waits for the first to open.
  const opening = rows
    .filter((_row, index) => {
      const reasons = rejections[index] ?? [];
      return (
        reasons.includes("outside-hours") &&
        reasons.every((reason) => reason === "outside-hours" || ROOM_REJECTIONS.includes(reason))
      );
    })
    .flatMap((row) =>
      row.opensAt === undefined ? [] : [{ name: row.here ? null : row.name, at: row.opensAt }],
    )
    .sort((a, b) => a.at - b.at)[0];
  if (opening) return placementHoursWait(opening.name, opening.at);
  const why = rows
    .filter((row) => row.rejections.length > 0)
    .map((row) => `${row.name}: ${rejectionWords(row.rejections, row)}.`);
  return why.length > 0
    ? {
        kind: "other",
        words: [
          "Waiting for a computer that can take this task.",
          ...why,
          "Existing work stays where it started.",
        ].join(" "),
      }
    : UNCOMPARED_WAIT;
}

/**
 * Whether an Automatic start waits for the level its task asked for, a
 * premium ask or an escalation's rung: a computer that could otherwise take
 * it was refused only for that level, and none waits only for room. Such a
 * wait is held on that level's reset, as a This computer start is.
 */
export function placementFloorHold(
  rejections: readonly (readonly PlacementRejection[])[],
): boolean {
  const waits = rejections.map(waitRejections);
  return onlyFor(waits, FLOOR_REJECTIONS) && !onlyFor(waits, ROOM_REJECTIONS);
}

const REJECTION_WORDS: Record<PlacementRejection, string> = {
  "requirements-invalid": "requirements could not be resolved",
  "out-of-reach": "out of reach",
  "older-firstmate": "has an older Infinitary",
  "work-disabled": "not taking work",
  // i18n-exempt: an English reason the record's candidate lines and the crew read, as this table's others are
  "outside-hours": "outside the hours it takes work the app sends it",
  "bound-elsewhere": "the task can start only on another computer",
  "platform-unknown": "system or architecture unknown",
  "system-incompatible": "different required system",
  "chip-incompatible": "different required architecture",
  "tool-unavailable": "a required program was missing",
  "tool-unknown": "a required program could not be checked",
  "project-unavailable": "project unavailable",
  "project-unknown": "project access could not be checked",
  "model-unknown": "available models unknown",
  "model-unavailable": "no suitable model available",
  "model-floor": "waiting for the requested level",
  "physical-computer-unknown": "physical computer could not be identified",
  "resources-stale": "resource reading was too old",
  "resources-unknown": "resources could not be checked",
  "resources-invalid": "resource reading was invalid",
  "memory-unavailable": "available memory unknown",
  "reservations-invalid": "pending work could not be checked",
  "model-preferred-elsewhere": "another computer better met the requested model or level",
  "cpu-busy": "not enough spare processing capacity",
  "memory-busy": "not enough spare memory",
};

function rejectionWords(
  rejections: readonly PlacementRejection[],
  away: {
    reach?: ComputerReach | undefined;
    updating?: true | undefined;
    restarting?: true | undefined;
  },
  said: Partial<Record<PlacementRejection, string>> = {},
): string {
  return rejections
    .map(
      (reason) =>
        said[reason] ??
        (reason === "out-of-reach" && (away.updating || away.reach === "connecting")
          ? servedAwayWord(away.reach === "connecting", away.updating, away.restarting)
          : REJECTION_WORDS[reason]),
    )
    .join("; ");
}

/**
 * A refusal for a system or chip nobody declared, in the words that say so
 * (INF-1456): "Intel, while this task was held to Apple silicon, inherited
 * from this computer". Only for a reason the snapshot says was inherited and
 * a row that said what it runs.
 */
function inheritedWords(
  snapshot: PlacementSnapshot,
  candidate: PlacementSnapshot["candidates"][number],
): Partial<Record<PlacementRejection, string>> {
  if (!candidate.system && !candidate.chip) return {};
  const inherited = snapshot.requirements.inherited ?? [];
  const held = (what: string) =>
    `, while this task was held to ${what}, inherited from ${HERE.this}`;
  // A Windows home's own system has no published word, so its snapshot
  // leaves systems out (`publishedSystems`); its own row says it.
  const homeSystem = snapshot.candidates.find((row) => row.computerId === null)?.system;
  const systems: DeviceSystem[] = snapshot.requirements.systems ?? (homeSystem ? [homeSystem] : []);
  const home = systems.length === 1 ? systems[0] : undefined;
  return {
    ...(inherited.includes("systems") && candidate.system
      ? {
          "system-incompatible": `${SYSTEM_WORDS[candidate.system]}${held(systems.map((system) => SYSTEM_WORDS[system]).join(" or "))}`,
        }
      : {}),
    ...(inherited.includes("chips") && candidate.chip
      ? {
          "chip-incompatible": `${chipWords(candidate.chip, candidate.system)}${held(
            (snapshot.requirements.chips ?? []).map((chip) => chipWords(chip, home)).join(" or "),
          )}`,
        }
      : {}),
  };
}

/** Past-tense explanations: these readings describe the commitment, never now. */
export function placementCandidateLines(snapshot: PlacementSnapshot): string[] {
  const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
  return [
    ...snapshot.candidates.map((candidate) => {
      const verdict =
        candidate.computerId === snapshot.computerId
          ? "chosen"
          : rejectionWords(
              candidate.outsideHours
                ? ["outside-hours", ...candidate.rejections]
                : candidate.rejections,
              candidate,
              inheritedWords(snapshot, candidate),
            ) ||
            (snapshot.basis
              ? "compatible; the basis computer was preferred"
              : "compatible, with less room to start");
      const capacity = candidate.remaining
        ? ` After pending work: ${candidate.remaining.cpu.toFixed(1)} CPUs and ${gib(candidate.remaining.memoryBytes)} GiB memory available.`
        : "";
      const age =
        candidate.reading.status === "fresh"
          ? ` Reading age: ${(candidate.reading.ageMs / 1000).toFixed(1)} seconds.`
          : "";
      return `${candidate.name}: ${verdict}.${capacity}${age}`;
    }),
    ...(snapshot.candidateCount > snapshot.candidates.length
      ? [
          `${snapshot.candidateCount - snapshot.candidates.length} other computers are outside this saved summary.`,
        ]
      : []),
  ];
}

/**
 * A started task's move to another computer, kept on its record so a
 * restart finds it (docs/helper.md, "Moving a started task"). `from` and
 * `to` are a computer that runs work by its device id, or `this-mac`.
 * `waiting`: asked for, until a safe pause. `moving`: its work is crossing;
 * the record still names `from`. `retiring`: the record names `to`, and the
 * working copy left on `from` (in `fromDir` when that is this Mac) is
 * being removed. `undoing`: a move that did not finish, whose copy made on
 * `to` is being removed; the task stays on `from`. `restartFrom`: written
 * with the commit, the conversation the task left on `from`; until a new
 * conversation opens on `to`, told of it, nothing resumes that one there.
 * `preparing`: written with the commit too, and cleared once the new
 * conversation's dependencies installed on `to`; until then nothing on its
 * lane starts a turn, and a restart installs them again first.
 * `keep`: files git ignores in the working copy that must move too, by
 * their paths in it, as the move's ask named them; every other ignored file
 * stays and goes with the old copy.
 * `away`: the captain moved it while `from` was out of reach, leaving
 * behind what `from` holds (docs/helper.md, "Moving a task off a computer
 * that is out of reach"): it continues on `to` from `head`, the commit this
 * Mac held of its branch, brought home at `at` when that is known.
 * `listed`: an `away` move that replaced a move or cancel `from`'s line
 * may still list the task by, so its cancel still waits for that line's
 * answer (docs/heavy-runs.md, "A task that moves").
 * `unconfirmed`: `from`'s heavy-run line has not yet answered an order sent
 * after the move, one listing the task as moving or, while its independent
 * review is open, leaving it out, so the move does not look for its safe
 * pause (docs/heavy-runs.md, "A task that moves").
 * `card`: the card whose captain choice asked the move (move_task's
 * `from_card`); a cancel by the first mate writes its why in that thread.
 * `joined`: `from` was the work service on the computer the first mate
 * arrived on, which handed its work over (docs/devices.md, "The work
 * already there"): the working copy stayed where it was, so nothing is
 * installed again or removed on `from`, which is gone.
 * `problem`: why the last try did not finish, in English, and `problemSaid`
 * its fact; a record saved before the fact has the English alone.
 * `hours`: the app asked it itself, because the hours `from` takes work the
 * app places ended (`workHours`; docs/devices.md, "Work hours"); `by` is
 * then `firstmate`, which an older app reads without this field. Its
 * `direction` is only in a move an earlier version asked for the hours a
 * standing direction gave.
 * `waited`: the app asked it itself, because the task's heavy run had waited
 * that many whole minutes in `from`'s line and `to` had room
 * (docs/heavy-runs.md, "Waiting work that moves"); `by` is then `firstmate` too.
 */
export const computerMoveSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  by: z.enum(["captain", "firstmate"]),
  at: z.number(),
  phase: z.enum(["waiting", "moving", "retiring", "undoing"]),
  fromDir: z.string().optional(),
  restartFrom: z.string().optional(),
  preparing: z.literal(true).optional(),
  keep: z.array(z.string().min(1).max(4096)).max(256).optional(),
  away: z.object({ head: z.string().min(1), at: z.number().optional() }).optional(),
  problem: z.string().optional(),
  problemSaid: saidSchema.optional(),
  unconfirmed: z.literal(true).optional(),
  listed: z.literal(true).optional(),
  card: z.string().min(1).optional(),
  joined: z.literal(true).optional(),
  hours: z
    .object({
      direction: directionChangeTextSchema.optional(),
      workHours: z.literal(true).optional(),
    })
    .optional(),
  waited: z.number().int().nonnegative().optional(),
});
export type ComputerMove = z.infer<typeof computerMoveSchema>;

/**
 * What the app keeps of a started Automatic task for its computer's own work
 * hours (docs/helper/computer-work-hours.md). `moved`: the local quarter
 * hour (`quarterHourOf`) its last move for the hours was asked in, so it
 * moves at most once a quarter hour. `paused`: it holds no turn on `on` (a
 * device id, null for the first mate's own computer) until that computer's
 * hours open again or another inside its hours takes it. `watched` and a
 * pause's `direction` are only in records an earlier version saved, for the
 * hours a standing direction gave; nothing writes them now, and such a pause
 * ends at the next look at open hours. Written only by the host; a move the
 * captain asks drops it.
 */
export const hoursWatchSchema = z.object({
  watched: z.literal(true).optional(),
  /** The captain's Start now placed it, or a move for the hours was cancelled: its computer's own hours never keep it off until it closes or the app moves it. */
  startNow: z.literal(true).optional(),
  moved: z.number().optional(),
  paused: z
    .object({
      on: z.string().min(1).nullable(),
      direction: directionChangeTextSchema.optional(),
      workHours: z.literal(true).optional(),
      at: z.number(),
    })
    .optional(),
});
export type HoursWatch = z.infer<typeof hoursWatchSchema>;

/**
 * The captain's keep of a task in a computer's heavy-run line
 * (docs/heavy-runs.md, "A keep"): `on` the computer it waits on, by its
 * device id or null for the first mate's own; `from` the card the captain
 * chose it on, the `d:` id of the standing direction that already says
 * where such work runs, or `report:` and the event of the crewmate's report
 * that its next steps need that computer. Later line waits on `on` leave the
 * task off their move card and the app never moves it off for one; a move the captain asks still goes. Written only by the host.
 */
export const lineKeepSchema = z.object({
  on: z.string().min(1).nullable(),
  from: z.string().min(1),
  at: z.number(),
});
export type LineKeep = z.infer<typeof lineKeepSchema>;

/**
 * What the app keeps of a started task's moves so it never moves its waiting
 * run too soon or against the captain (docs/heavy-runs.md, "Waiting work that
 * moves"). `asked`: when it last asked a move for a wait, with `demand`, the
 * most any of its waiting runs declared, whose room is held where the task
 * goes until its run joins that line. `landed`: when its last move of any kind
 * landed, since a run that kept its place carries the wait it brought.
 * `stays`: the computer the captain moved it to, or kept it on by cancelling a
 * move the app asked, by its device id or null for the first mate's own; the
 * app moves it off that computer for no wait. Written only by the host.
 */
export const waitMoveSchema = z.object({
  asked: z.number().optional(),
  demand: loadDemandSchema.optional(),
  landed: z.number().optional(),
  stays: z.string().min(1).nullable().optional(),
});
export type WaitMove = z.infer<typeof waitMoveSchema>;

/**
 * A move cancelled while the computer it waited on had not yet confirmed
 * the cancel (docs/heavy-runs.md, "A task that moves"): `from` still
 * refuses the task's heavy runs until its line answers an order sent after
 * the cancel, so messages to the task wait until then. `at` names this
 * cancel, so an answer meant for an earlier one, or for a move asked again
 * since, settles nothing. Written only by the host.
 */
export const moveCancelSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  at: z.number(),
});
export type MoveCancel = z.infer<typeof moveCancelSchema>;

/**
 * A heavy run that left a computer's line waiting because its task moved,
 * whose place the home keeps until the move ends (docs/heavy-runs.md, "A task
 * that moves"): its first join time on the home's clock, absent when that
 * line never saved one, and the passing window it had used. `due` names the
 * computer the task continues on once its move ended, `this-mac` for the
 * home's own, and the place goes to that computer's line until it answers
 * that it holds it, when the entry goes. Written only by the host.
 */
export const linePlaceSchema = z.object({
  id: z.string().uuid(),
  demand: loadDemandSchema,
  joined: z.number().optional(),
  windowUsedMs: z.number().int().nonnegative().optional(),
  /** When the home heard it left, on the home's clock: a move's end names the runs that left since it was asked. */
  left: z.number(),
  due: z.string().min(1).optional(),
});
export type LinePlace = z.infer<typeof linePlaceSchema>;

/**
 * The commit this Mac last brought home of the branch of a task that runs
 * on a computer that runs work, and when (docs/helper.md, "Moving a task off
 * a computer that is out of reach"): what a move continues from when that
 * computer is out of reach. Written only by the host.
 */
export const homeCopySchema = z.object({ sha: z.string().min(1), at: z.number() });
export type HomeCopy = z.infer<typeof homeCopySchema>;

/**
 * What a task left on a computer it moved off while that computer was out
 * of reach (docs/helper.md, "Moving a task off a computer that is out of
 * reach"): `from` by its device id, `head` the commit the move continued
 * from, `at` when it moved. Once that computer is back, `kept` is what
 * this Mac saved of the copy's unmerged work - its commit, the ref here
 * that holds it, and the working copy's folder there - and `told` says the
 * task's crewmate was told where. The copy stays there until the task
 * moves back to that computer or closes; `removed` says when it went.
 */
export const awayCopySchema = z.object({
  from: z.string().min(1),
  head: z.string().min(1),
  at: z.number(),
  kept: z
    .object({
      sha: z.string().min(1).optional(),
      ref: z.string().min(1).optional(),
      folder: z.string().min(1).optional(),
      at: z.number(),
      removed: z.number().optional(),
    })
    .optional(),
  told: z.literal(true).optional(),
});
export type AwayCopy = z.infer<typeof awayCopySchema>;
