import { z } from "zod";
import { HERE } from "./deviceNames";
import { englishOf, said } from "./i18n/said";
import { AUTOMATIC_COMPUTER } from "./placement";
import {
  projectJoinSchema,
  projectKeyChoiceSchema,
  type RepoView,
  repoDeliverySchema,
  repoSetupSpecSchema,
} from "./repos";
import { rigorSchema } from "./rigor";
import { devicePlace } from "./signIns";
import {
  AUTONOMY_SWITCH_NAME,
  AUTONOMY_WORDS,
  PROJECT_DELIVERY_WORDS,
  RIGOR_WORDS,
} from "./vocabulary";

/**
 * The setup card (docs/fleet.md, "Asking the first mate to add a project";
 * design skill `components/projects/SetupCard`): Firstmate proposes a
 * project at any time, the app checks the request without changing
 * anything and writes the card from what it checked, and only the
 * captain's click on its Start or Add project button adds it, with the settings they chose
 * there. Settings' own Add project adds at once and never shows it.
 */

/** What Firstmate may suggest for a project; the card starts at these, or at today's defaults. */
const rowSuggestions = {
  delivery: repoDeliverySchema.optional(),
  autonomy: z.boolean().optional(),
  rigor: rigorSchema.optional(),
  /** Automatic, a computer that runs work by its deviceId, or null for this computer. */
  runsOn: z.string().min(1).max(64).nullable().optional(),
};

/** What Firstmate may suggest on a single proposal, including the waiting work. */
const suggestions = {
  ...rowSuggestions,
  /** The work Firstmate starts once the project is added, in a few words. */
  work: z.string().trim().min(1).max(240).optional(),
};

/** What Firstmate may suggest for one row of a batch proposal, plus an optional one-line note. */
const batchRowSuggestions = {
  ...rowSuggestions,
  /** Optional one-line note shown beside this project's row on the batch card. */
  note: z.string().trim().min(1).max(200).optional(),
};

/**
 * The computer that runs work an adopted folder is on, by its name or
 * device id: the home copies the folder into the projects folder
 * (docs/fleet.md, "A folder on another computer"). Absent or naming the
 * home, the folder is on the home.
 */
const proposedComputerSchema = z.string().trim().min(1).max(120);

/** Bounds on how many projects one batch setup card may carry. */
export const PROJECT_SETUP_BATCH_MIN = 2;
export const PROJECT_SETUP_BATCH_MAX = 24;

export const batchProjectSetupItemSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("clone"),
    origin: z.string().trim().min(1),
    name: z.string().optional(),
    key: projectKeyChoiceSchema.optional(),
    project: projectJoinSchema.optional(),
    ...batchRowSuggestions,
  }),
  z.strictObject({
    kind: z.literal("init"),
    name: z.string().trim().min(1),
    key: projectKeyChoiceSchema.optional(),
    project: projectJoinSchema.optional(),
    ...batchRowSuggestions,
  }),
  z.strictObject({
    kind: z.literal("adopt"),
    path: z.string().trim().min(1),
    name: z.string().optional(),
    key: projectKeyChoiceSchema.optional(),
    project: projectJoinSchema.optional(),
    computer: proposedComputerSchema.optional(),
    ...batchRowSuggestions,
  }),
]);
export type BatchProjectSetupItem = z.infer<typeof batchProjectSetupItemSchema>;

/**
 * `app_change project-setup`'s value: one project (clone, init, adopt) or a
 * batch of 2 to 24 projects shown on one card, with what Firstmate suggests.
 */
export const projectSetupProposalSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("clone"),
    origin: z.string().trim().min(1),
    name: z.string().optional(),
    key: projectKeyChoiceSchema.optional(),
    project: projectJoinSchema.optional(),
    ...suggestions,
  }),
  z.strictObject({
    kind: z.literal("init"),
    name: z.string().trim().min(1),
    key: projectKeyChoiceSchema.optional(),
    project: projectJoinSchema.optional(),
    ...suggestions,
  }),
  z.strictObject({
    kind: z.literal("adopt"),
    path: z.string().trim().min(1),
    name: z.string().optional(),
    key: projectKeyChoiceSchema.optional(),
    project: projectJoinSchema.optional(),
    computer: proposedComputerSchema.optional(),
    ...suggestions,
  }),
  z.strictObject({
    kind: z.literal("batch"),
    projects: z
      .array(batchProjectSetupItemSchema)
      .min(PROJECT_SETUP_BATCH_MIN)
      .max(PROJECT_SETUP_BATCH_MAX),
    work: z.string().trim().min(1).max(240).optional(),
  }),
]);
export type ProjectSetupProposal = z.infer<typeof projectSetupProposalSchema>;
export type SingleProjectSetupProposal = Exclude<ProjectSetupProposal, { kind: "batch" }>;
export type BatchProjectSetupProposal = Extract<ProjectSetupProposal, { kind: "batch" }>;

/**
 * What the card's Start or Add project does, carried on its own host effect: the
 * setup it runs, the clone it runs instead when the captain picks one, and
 * what the card showed selected, which an answer that did not arrive keeps.
 */
export const projectSetupOfferSchema = z.strictObject({
  name: z.string().min(1),
  setup: repoSetupSpecSchema,
  clone: repoSetupSpecSchema.optional(),
  proposed: z.strictObject({
    delivery: repoDeliverySchema,
    autonomy: z.boolean(),
    rigor: rigorSchema,
    runsOn: z.string().min(1).max(64).nullable(),
  }),
  work: z.string().optional(),
  /**
   * The captain dropped the folder on the main message box (docs/composer.md,
   * "Files"): the first mate never asked, so it hears nothing of the answer.
   */
  dropped: z.literal(true).optional(),
});
export type ProjectSetupOffer = z.infer<typeof projectSetupOfferSchema>;

/** One project row's stored offer inside a batch setup card's host effect. */
export const projectSetupBatchItemOfferSchema = projectSetupOfferSchema
  .omit({
    work: true,
    dropped: true,
  })
  .extend({
    /** Stable per-project token (hash of canonical spec) so revising the card in another order keeps picks on the same project. */
    token: z.string().min(1),
  });
export type ProjectSetupBatchItemOffer = z.infer<typeof projectSetupBatchItemOfferSchema>;

/** What a batch setup card's Add projects carries on its host effect. */
export const projectSetupBatchOfferSchema = z.strictObject({
  kind: z.literal("batch"),
  items: z
    .array(projectSetupBatchItemOfferSchema)
    .min(PROJECT_SETUP_BATCH_MIN)
    .max(PROJECT_SETUP_BATCH_MAX),
  work: z.string().optional(),
});
export type ProjectSetupBatchOffer = z.infer<typeof projectSetupBatchOfferSchema>;

/** The names of the card's questions, as its answers carry them. */
export const SETUP_CARD_FIELDS = {
  include: "include",
  landing: "landing",
  runsOn: "runs_on",
  delivery: "delivery",
  autonomy: "autonomy",
  care: "care",
} as const;

/** A batch card's per-row setting field name, keyed by the row's stable per-project token. */
export function batchSetupField(
  token: string,
  field: Exclude<(typeof SETUP_CARD_FIELDS)[keyof typeof SETUP_CARD_FIELDS], "include">,
): string {
  return `p_${token}_${field}`;
}

/** Normalize proposed work for a card title: leading capital, no trailing sentence punctuation. */
export function workTitleText(work: string): string {
  const trimmed = work.trim().replace(/[.!?]+$/, "");
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export const SETUP_CARD_WORDS = {
  title: (name: string) => `Add ${name} as a project?`,
  /** A repository joining an existing project (INF-4220). */
  titleInto: (name: string, project: string) => `Add ${name} to ${project}?`,
  /** A single setup card that carries work (INF-9573 part 2). */
  titleWorkNew: (work: string) =>
    englishOf(said("projectsSetupWorkTitleNew", { work: workTitleText(work) })),
  titleWorkFolder: (work: string, name: string) =>
    englishOf(said("projectsSetupWorkTitleFolder", { work: workTitleText(work), name })),
  titleWorkClone: (work: string, name: string) =>
    englishOf(said("projectsSetupWorkTitleClone", { work: workTitleText(work), name })),
  /** A batch card proposing several projects at once. */
  titleBatch: (count: number) => englishOf(said("projectsSetupBatchTitle", { count })),
  add: "Add project",
  addInto: "Add repository",
  addBatch: () => englishOf(said("projectsSetupBatchAdd")),
  start: () => englishOf(said("projectsSetupWorkStart")),
  notNow: "Not now",
  landing: `How it lands on ${HERE.this}`,
  link: "Link the folder where it is",
  clone: "Clone a fresh copy into your projects folder",
  runsOn: "Runs on",
  delivery: "Where changes go",
  autonomy: AUTONOMY_SWITCH_NAME,
  care: "Rigor",
  /** The fact naming the task key Firstmate asked for, when it named one. */
  key: "Task key",
  /** The fact naming the project a repository joins, and its key. */
  project: "Project",
  projectFact: (name: string, key: string) => `${name} · ${key}`,
} as const;

/** How the captain answered a setup card, as Firstmate hears it once. */
export type ProjectSetupOutcome = "added" | "already" | "not-now" | "failed";

/** One row's outcome on a batch setup card, as Firstmate hears it once. */
export type ProjectSetupRowOutcome =
  | { outcome: "added"; name: string; repoId: string; settings: string; reason?: string }
  | { outcome: "already"; name: string; repoId: string }
  | { outcome: "not-ticked"; name: string }
  | { outcome: "failed"; name: string; reason: string };

/** The settings a project was added with, as the Firstmate hears them. */
export function setupSettingsWords(
  repo: RepoView,
  devices: Parameters<typeof devicePlace>[0],
): string {
  const where = repo.runsOn ? devicePlace(devices, repo.runsOn).where : `on ${HERE.this}`;
  return [
    `changes go as ${PROJECT_DELIVERY_WORDS[repo.delivery]} (${repo.delivery})`,
    repo.autonomy
      ? `${AUTONOMY_WORDS.putsInItself.toLowerCase()} (autonomy on)`
      : `${AUTONOMY_WORDS.asksFirst.toLowerCase()} (autonomy off)`,
    `${RIGOR_WORDS[repo.rigor ?? "standard"]} rigor (${repo.rigor ?? "standard"})`,
    repo.runsOn === AUTOMATIC_COMPUTER ? "chooses a computer for each new task" : `runs ${where}`,
  ].join(", ");
}
