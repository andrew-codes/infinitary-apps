import { z } from "zod";
import { addedItemSchema } from "./addedItems";
import { cardSectionAskSchema, cardSectionDeclarationSchema } from "./cardSections";
import { fileNameMatcher, fileNamePatternSchema } from "./fileNamePatterns";
import { RUNBOOK_WAKES } from "./pullComments";
import { readerOfferDeclarationSchema } from "./readerOffers";

/**
 * A choice a runbook offers while it is on (docs/runbooks.md, "Built-ins"):
 * batched pull requests are a project's choice only while an enabled runbook
 * offers them. The host never names the runbook that offers; a personal copy
 * keeps the offer.
 */
export const BATCHED_PULL_REQUESTS_OFFER = "batched-pull-requests";

/**
 * The move's space line offers Look for space to free only while an enabled
 * runbook offers a disk look (docs/devices.md, "The Ready list").
 */
export const CLEANUP_LOOK_OFFER = "cleanup-look";

/**
 * The home reads no computer's file change service, and so raises no card or
 * note about it, unless an enabled runbook offers the watch (docs/fseventsd.md).
 */
export const FSEVENTSD_WATCH_OFFER = "fseventsd-watch";

/** Every choice a runbook may offer: the host's closed list. */
export const RUNBOOK_OFFERS = [
  BATCHED_PULL_REQUESTS_OFFER,
  CLEANUP_LOOK_OFFER,
  FSEVENTSD_WATCH_OFFER,
] as const;
export type RunbookOffer = (typeof RUNBOOK_OFFERS)[number];

/** Only closed facts already carried by a task may select prompt guidance. */
export const runbookMatchSchema = z.strictObject({
  kind: z.array(z.string()).optional(),
  place: z.array(z.enum(["project", "personal"])).optional(),
  delivery: z.array(z.string()).optional(),
  care: z.array(z.string()).optional(),
  backend: z.array(z.string()).optional(),
  project: z.array(z.string()).optional(),
  /** Whether the task is a side-effect task (`shape.side_effect`, docs/task-graph.md). */
  sideEffect: z.array(z.boolean()).optional(),
  /** Whether the task is an unsafe data reader (`shape.unsafe_data_reader`, docs/agents-reach.md). */
  reader: z.array(z.boolean()).optional(),
  /**
   * Patterns of file names: the section reaches only a review, and only while
   * the change it reads touches a match (docs/runbooks.md, "Reach by file names").
   */
  changes: z.array(fileNamePatternSchema).max(100).optional(),
});
export type RunbookFacts = {
  kind: string;
  place: "project" | "personal";
  delivery: string;
  care: string;
  backend: string;
  project?: string;
  /** Absent reads as false: a caller that knows no task knows no side-effect task. */
  sideEffect?: boolean;
  /** Absent reads as false, as `sideEffect` does. */
  reader?: boolean;
  /**
   * The names of the files the task's project tracks, which a runbook's
   * `files` reads; absent when no runbook asks or they could not be read, and
   * then a runbook that names `files` does not reach the task.
   */
  projectFiles?: readonly string[];
  /** The files the change under review touches; absent outside a review's brief. */
  changes?: readonly string[];
};
/** One crew section: a text file, served when the task's facts match its selector. */
export const runbookSectionSchema = z.strictObject({
  file: z.string(),
  when: runbookMatchSchema.optional(),
  /**
   * The card sections every story of a crewmate served this section gives
   * (docs/runbooks.md, "Card sections"): once a conversation was served it,
   * the host refuses a story without one, so the ask is kept as a fact and
   * never parsed from the section's words.
   */
  asks: z.array(cardSectionAskSchema).max(8).optional(),
});
export type RunbookSection = z.infer<typeof runbookSectionSchema>;
/** A runbook's id: its folder's name in lower-case words joined by hyphens. */
export const runbookIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/**
 * A project runbook's id (docs/project-files.md, "Runbooks"): its folder's
 * name and its repository's id, so two projects' runbooks of one name, and
 * a built-in or added one of that name, never share it.
 */
export function projectRunbookId(repoId: string, folder: string): string {
  return `${folder}@${repoId}`;
}
function projectRunbookIdSchema() {
  return z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*@[A-Za-z0-9_-]{1,64}$/);
}
/** The repository and folder a project runbook's id names, or undefined for any other id. */
export function projectRunbookOf(id: string): { repoId: string; folder: string } | undefined {
  const at = id.indexOf("@");
  if (at <= 0) return undefined;
  const folder = id.slice(0, at);
  const repoId = id.slice(at + 1);
  return runbookIdSchema.safeParse(folder).success && /^[A-Za-z0-9_-]{1,64}$/.test(repoId)
    ? { repoId, folder }
    : undefined;
}

export const runbookManifestSchema = z.strictObject({
  id: runbookIdSchema,
  name: z.string().min(1),
  description: z.string(),
  author: z.string().min(1).optional(),
  version: z.string().min(1).optional(),
  panels: z.array(z.string()).optional(),
  firstmate: z.string().optional(),
  /**
   * The moment the first mate reads its first-mate guide, as the one line
   * the guide index serves in its place (docs/runbooks.md, "Serving and
   * switches"); absent, the description stands in.
   */
  firstmateWhen: z.string().min(1).optional(),
  crew: z.union([runbookSectionSchema, z.array(runbookSectionSchema)]).optional(),
  skills: z.string().optional(),
  parts: z.string().optional(),
  projects: z.array(z.string()).optional(),
  /**
   * Patterns of file names: the crew sections and skills reach only a task
   * whose project tracks a match, or is new (`projectHoldsFile`,
   * docs/runbooks.md, "Reach by file names").
   */
  files: z.array(fileNamePatternSchema).max(100).optional(),
  replaces: z.string().optional(),
  /** Kept when reading or copying older manifests, never interpreted by the host. */
  naming: z
    .object({
      pattern: z.string(),
      message: z.string(),
      compose: z.string().optional(),
      footer: z.string().optional(),
    })
    .optional(),
  /** Off until its switch is turned on, for a runbook that ships as an experiment. */
  startsOff: z.literal(true).optional(),
  /**
   * The host's wakes this runbook asks for while it is on, such as new
   * comments on a pull request (`RUNBOOK_WAKES`, docs/runbooks.md "Built-ins").
   */
  wakes: z.array(z.enum(RUNBOOK_WAKES)).optional(),
  /** The choices this runbook offers while it is on (`RUNBOOK_OFFERS`). */
  offers: z.array(z.enum(RUNBOOK_OFFERS)).optional(),
  /** The merge card sections this runbook declares in its own files (docs/runbooks.md, "Card sections"). */
  cardSections: z.array(cardSectionDeclarationSchema).max(8).optional(),
  /**
   * The kinds of task an unsafe data reader may propose from an open issue,
   * with the choices its row gives the captain (docs/runbooks.md, "Reader offers").
   */
  readerOffers: z.array(readerOfferDeclarationSchema).max(8).optional(),
});
export type RunbookManifest = z.infer<typeof runbookManifestSchema>;
/** The add card a project's runbook puts up, by its `folder@repository` id; Settings brings it forward. */
export function projectRunbookCardId(id: string): string {
  return `card-plugin-project-${id.replace("@", "-")}`;
}
/**
 * The list as the first mate reads it: a project runbook's waiting change
 * names its files and leaves out their text, which the captain has not
 * agreed to serve.
 */
export function runbooksForFirstmate(books: readonly RunbookView[]): RunbookView[] {
  return books.map((book) =>
    book.project?.waiting
      ? {
          ...book,
          project: {
            ...book.project,
            waiting: {
              ...book.project.waiting,
              files: book.project.waiting.files.map(({ path, change }) => ({ path, change })),
            },
          },
        }
      : book,
  );
}
/** The most changed files a waiting change of a project's runbook lists, and the most text each side shows. */
export const PROJECT_RUNBOOK_CHANGED_FILES = 50;
export const PROJECT_RUNBOOK_CHANGE_TEXT = 16 * 1024;

function projectRunbookViewSchema() {
  return z.strictObject({
    /** The project it serves, by its id and name. */
    id: z.string(),
    name: z.string(),
    repository: z.strictObject({ id: z.string(), name: z.string() }),
    /** Its folder's name under `.infinitary/runbooks/`. */
    folder: z.string(),
    /** The commit it serves, once added, or the one its folder was last read at. */
    commit: z.string().optional(),
    /** Its add card is up, waiting for the captain's Add it. */
    asking: z.literal(true).optional(),
    /**
     * An administrator's `disableRepositorySkills` keeps it from serving
     * (docs/managed-policy.md): its row says why, with no switch.
     */
    policyOff: z.literal(true).optional(),
    /** The built-in runbook it turns off for this project's tasks while it is on. */
    replaces: z.string().optional(),
    /** The panel folders its manifest lists, each shown while it is on (docs/project-files.md, "Panels"). */
    panels: z.array(z.string()).optional(),
    /**
     * A change to its folder the captain did not merge, or one that asks a
     * panel for more, waiting while the version added keeps serving.
     */
    waiting: projectFolderWaitingSchema().optional(),
  });
}

/**
 * A change to a project's runbook or panel folder that waits while the
 * version added keeps serving (docs/project-files.md, "Which text runs"):
 * each changed file with its text Before and After where it is text, or
 * the folder's removal. `more`: the change asks a panel for more than the
 * captain agreed to, so only the add card, never Apply or a merge, takes it.
 */
export function projectFolderWaitingSchema() {
  return z.strictObject({
    commit: z.string(),
    removed: z.literal(true).optional(),
    more: z.literal(true).optional(),
    files: z
      .array(
        z.strictObject({
          path: z.string(),
          change: z.enum(["add", "edit", "remove"]),
          before: z.string().max(PROJECT_RUNBOOK_CHANGE_TEXT).optional(),
          after: z.string().max(PROJECT_RUNBOOK_CHANGE_TEXT).optional(),
        }),
      )
      .max(PROJECT_RUNBOOK_CHANGED_FILES),
  });
}

export const runbookViewSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  path: z.string().optional(),
  source: z.enum(["builtin", "installed", "personal"]).optional(),
  error: z.string().optional(),
  /**
   * The organization's policy keeps the person's own runbooks from being
   * served (`disablePersonalResources`, docs/managed-policy.md): a personal
   * one shows why, quietly, with no switch.
   */
  policyOff: z.literal(true).optional(),
  /**
   * The organization's policy no longer allows the place this added runbook
   * came from (`allowedInstallSources`, docs/managed-policy.md): it is not
   * served, and its row says so with Remove in place of its switch.
   */
  policyBlocked: z.literal(true).optional(),
  /**
   * The organization's policy locks this runbook on or off (`runbooks`,
   * docs/managed-policy.md): it shows its state and who set it, with no switch.
   */
  policyLocked: z.literal(true).optional(),
  /**
   * An added runbook's author, source and version, and what the public list
   * last said of it (docs/personal-panels.md, "Updates and withdrawals").
   */
  added: addedItemSchema.optional(),
  /**
   * The name of the runbook the policy keeps on in this built-in's place
   * (`runbooks`, docs/managed-policy.md): the built-in is kept off, and its
   * row says which runbook replaces it, with no switch.
   */
  policyReplacedBy: z.string().optional(),
  /**
   * The panels it shows on the rail while it is on (docs/runbooks.md,
   * "Panels"), each by its panel id and title; absent when it lists none.
   */
  panels: z.array(z.strictObject({ id: z.string(), title: z.string() })).optional(),
  /**
   * A runbook from a repository's own `.infinitary/runbooks/` folder
   * (docs/project-files.md, "Runbooks"), which carries no `source`, so a
   * side from before lists it with yours: the project it serves, the
   * repository and commit it comes from, and what waits on the captain.
   */
  project: projectRunbookViewSchema().optional(),
});
export type RunbookView = z.infer<typeof runbookViewSchema>;
export type ProjectRunbookView = NonNullable<RunbookView["project"]>;
export const runbookStateSchema = z.record(z.string(), z.boolean());

/**
 * A runbook panel's id (docs/runbooks.md, "Panels"): its runbook's and its
 * folder's names. A runbook that replaces a built-in names it by the
 * built-in's id, so a copy keeps the captain's place for the built-in's panel.
 */
export function runbookPanelId(
  manifest: Pick<RunbookManifest, "id" | "replaces">,
  folder: string,
): string {
  const name =
    folder
      .replace(/[/\\]+$/, "")
      .split(/[/\\]/)
      .pop() ?? folder;
  return `${manifest.replaces ?? manifest.id}-${name}`;
}

/**
 * Where a runbook's panel keeps its saved data: its own runbook's id and
 * folder, never the id it shows under, so a panel holding that id, or a copy
 * of the same runbook, never reads or loses another's data. The colon is
 * outside every panel id.
 */
export function runbookPanelSlice(runbookId: string, folder: string): string {
  return `${runbookId}:${folder}`;
}

/** The moment the first mate reads a runbook's guide, as its guide index says it. */
export function guideMoment(
  manifest: Pick<RunbookManifest, "firstmateWhen" | "description">,
): string {
  return manifest.firstmateWhen ?? manifest.description;
}

export function crewSectionsOf(manifest: Pick<RunbookManifest, "crew">): RunbookSection[] {
  if (!manifest.crew) return [];
  return Array.isArray(manifest.crew) ? manifest.crew : [manifest.crew];
}

/** An absent selector is unrestricted; an empty selector deliberately matches nothing. */
export function runbookMatches(
  when: z.infer<typeof runbookMatchSchema> | undefined,
  facts: RunbookFacts,
): boolean {
  if (!when) return true;
  const { changes, ...known } = when;
  if (changes && !facts.changes?.some(fileNameMatcher(changes))) return false;
  return Object.entries(known).every(([key, values]) =>
    (values as readonly (string | boolean)[]).includes(
      key === "sideEffect" || key === "reader"
        ? facts[key] === true
        : ((facts[key as keyof typeof known] as string | undefined) ?? ""),
    ),
  );
}

/** Plain files travel with the session; no path on the home is assumed to exist on a work computer. */
export const runbookSkillFilesSchema = z.strictObject({
  name: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  files: z.record(z.string(), z.string()),
});
export type RunbookSkillFiles = z.infer<typeof runbookSkillFilesSchema>;

/**
 * A runbook the home served a crew session, by id and where it came from,
 * so the computer that runs the session can hold it to its own policy's
 * `runbooks` locks and `disablePersonalResources` (`sessionPolicy`).
 */
export const servedRunbookSchema = z.strictObject({
  id: z.union([runbookIdSchema, projectRunbookIdSchema()]),
  /**
   * `project` is sent only to a computer that lists `project-runbooks`; an
   * older one gets no turn on a task served one (docs/project-files.md, "Runbooks").
   */
  source: z.enum(["builtin", "installed", "personal", "project"]),
});
export type ServedRunbook = z.infer<typeof servedRunbookSchema>;
