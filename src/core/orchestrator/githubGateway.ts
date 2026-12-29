import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { PassThrough, pipeline, Readable } from "node:stream";
import { type ForgeKind, forgeOf } from "@shared/forge";
import { CHANGE_REQUEST_HOSTS, changeHostOf, changeRequestKind } from "@shared/forgeKinds";
import { softHoldWords } from "@shared/holds";
import { servedNumber } from "@shared/i18n/format";
import { INTEGRATION_KIND_NAMES, type IntegrationApprovalChoice } from "@shared/integrations";
import type { ShareAskFacts } from "@shared/listingShare";
import { shareCall } from "@shared/listingShare";
import type { ValidationForgeWrite } from "@shared/liveValidation";
import { fencedAnswer } from "@shared/outsideData";
import type {
  FeedbackAskFacts,
  ForgeWriteAsk,
  IntegrationAllowance,
  WriteAsk,
  WriteAskOutcome,
} from "@shared/writeAsk";
import { replaceableAsk, replacesRefusal } from "@shared/writeAsk";
import { appTool } from "../axi/appToolWords";
import { CLAUDE_FIRSTMATE_TOOL_RESULT_CHARACTERS } from "../claude/claudeToolResults";
import {
  API_RESPONSE_MAX_BYTES,
  type ApiRoute,
  type Forge,
  type ForgeApi,
  type ForgeApiResponse,
  ForgeError,
  type ForgeRepo,
  type GithubReadInput,
  type GithubWriteInput,
  githubLimitOf,
  isSignInForgeFailure,
  type LocatedReleaseFile,
  OversizedAnswer,
  PLACED_RELEASE_FILE_REFUSAL,
  type ReleaseUpload,
  releaseFileIn,
  smallerPage,
} from "../forge";
import { fieldsRefusal } from "../forge/answerFields";
import { apiDialectAt, fromPlace, heldFrom, PlaceholderPathError, rawApiKind } from "../forge/api";
import { guardApiWrite } from "../forge/apiWriteGuard";
import { IntegrationOutcomeUnknown } from "../integrations";
import type { StandingDirections } from "../knowledge/directions";
import { ShareGitHub } from "../listings/shareGitHub";
import { publishShare, ShareChanged } from "../listings/sharePublish";
import { ANSWER_WHOLE_MAX_CHARACTERS } from "../session/answerFiles";
import { fitsWhole } from "../session/answerPages";
import { progressCounter } from "../session/requestLimit";
import { storyLedgers } from "../storage/changeProjection";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import {
  type ApiCover,
  coverReviewed,
  type KeepReason,
  MODE_WORDS,
  modeKeepOf,
  standingYes,
} from "../yeses/outsideYeses";
import { render, rendered } from "./gatewayAnswer";
import {
  accountAskFields,
  accountField,
  GITHUB_HOST,
  sameAskTarget,
  sendingSignIn,
} from "./githubAskAccount";
import { holdsGithubPair } from "./githubPair";
import { askThrough, auditSentOnWords, type KeptWriteHand } from "./keptWriteThrough";
import {
  gateYesWords,
  notStandingWords,
  ownCallWords,
  passedNothingWords,
  placeholderPathWords,
  sentOnYesLine,
  sentOnYesWords,
} from "./keptWriteYes";
import { routeWorkingBranches } from "./protectedBranches";
import { projectReadHeld, publicProjectRead } from "./readerPublicReads";
import { KIND_REST, SentWrites, startsAnyRun, startsRun } from "./sentWrites";

/** Thrown before a release file is sent, so an ask records it as nothing sent. */
const FILE_CHANGED_BEFORE_SEND = "The file changed before it was sent.";

/**
 * The crewmate's two API tools over the app's own sign-in (`github_read`,
 * `github_write`, `docs/forge.md`): JSON REST, plus a release file, to the host where the
 * task's project lives - GitHub, or GitLab with the key made there, and
 * the github.com sign-in for a task with no project or none the app has an
 * API for. A read reaches whatever the sign-in may read, past the host
 * policy's shape checks (`ForgeApi.route`), and the host's answer decides.
 * A write to the task's own project from a task that ships a change goes
 * at once, and so does a start or rerun of a run there from a task that only
 * answers (INF-729 way D); every other write is kept on the task as an ask
 * (FI3-1571 piece 4), which the captain's click on its card sends, once
 * (`sendAsk`), or, for a kept write the soft hold `kept-write` holds, a
 * yes of the captain's that still stands when the crewmate names it
 * (`passOnYes`). The host caps request, answer and calls, and never lets the
 * caller name a host, token or header. A rerun of a workflow run or job - a
 * pipeline or job retry on GitLab - records an existing reservation and
 * takes a check reading when this task has a pull request. Accepted starts
 * and reruns also arm the independent run watch from their exact run number.
 */
/** Where a task's calls go, and whose sign-in sends them. */
export type Target = {
  api: ForgeApi;
  forge: Forge;
  via: ForgeWriteAsk["via"];
  /** Asked through the GitHub integration (docs/integrations.md), whatever the task's project is. */
  integration?: true;
};

/**
 * The label an unsafe data reader's answers are fenced with: its project's
 * host kind, so the reader knows where the words came from (docs/agents-reach.md,
 * "An unsafe data reader"). A reader's project always lives on one of these.
 */
export function readerFenceLabel(kind: ForgeKind): string {
  return kind === "gitlab" || kind === "bitbucket" ? `${kind}-data` : "github-data";
}
/** The longest label `readerFenceLabel` gives, which sizes a reader's longest answer. */
const READER_FENCE_LONGEST = "bitbucket-data";
/** Random bytes in each answer's fence value, as the integrations draw theirs. */
const READER_FENCE_BYTES = 8;
/** The way on from an answer too long for the first mate. */
function seatNarrow(api: ForgeApi, fields?: readonly string[]): string {
  const pageParam = api.pageParam ?? "per_page";
  // i18n-exempt: served to the first mate as a tool answer
  return ` ${
    fields
      ? `Name fewer fields, or ask for fewer items with ${pageParam}.`
      : "Read it again with fields, the dot paths of the facts you need, such as jobs.name."
  } A single value this long needs a crewmate.`;
}
const READER_READ_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: an unsafe data reader reads only its own project, through its own sign-in: a /repos/{owner}/{repo}/... path of the task's project. Nothing was read.";
const READER_WRITE_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: an unsafe data reader writes only to its own project, through its own sign-in, as a JSON request. Nothing was kept or sent.";
const READER_NO_PROJECT_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: this unsafe data reader has no project, so it reads and writes nothing where projects live. Nothing was read, kept or sent.";
const BUILD_ROW_GITHUB_ONLY =
  // i18n-exempt: served to the crewmate as a tool answer
  "A Build row names an issue of an unsafe data reader's own project on GitHub, read through its own sign-in.";
const REPLACES_KEPT_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer
  "Refused: replaces rewords an unsafe data reader's write waiting on its approval card, a JSON request with no allowance or file, so nothing was kept or sent.";
const READER_VALIDATION_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
  "Refused: an unsafe data reader's writes carry no validation effect. Nothing was kept or sent.";

/**
 * The longest unfenced answer an unsafe data reader is served: its answer must
 * reach its model whole, never as a saved file (`serveAnswerFiles`), since
 * its fence refuses the temporary folder and it has no shell.
 */
const READER_ANSWER_MAX =
  ANSWER_WHOLE_MAX_CHARACTERS -
  fencedAnswer("", {
    label: READER_FENCE_LONGEST,
    value: "0".repeat(READER_FENCE_BYTES * 2),
    at: 0,
  }).length;
const READER_NARROW =
  // i18n-exempt: served to the crewmate as a tool answer
  " Nothing was served. Ask for less: a smaller per_page, one item by its number, or a narrower path.";

/** Whose share the first mate's own calls come from: it has no task. */
const SEAT_CALLS = "seat:firstmate";

/**
 * An Automation rule's look (`readForLook`): the host's own read on its
 * tick, as the run watch's is, so it takes no caller's share; the
 * event's cadence bounds how often it reads.
 */
const LOOK_CALLS = "look:automation";

/**
 * A panel's calls (docs/integrations.md, "Panels"): a panel is no task and
 * no seat, so its calls take no share; the action's own rule and the
 * same shape checks and caps bound them.
 */
const PANEL_CALLS = "panel:";

/** What the captain's click on a kept write did (`GithubGatewayService.sendAsk`). */
export type WriteAskSent = {
  /** The host answered with a status under 300. */
  ok: boolean;
  /** The ask the click took; absent when it took none. */
  ask?: WriteAsk;
  /** `METHOD /path`, as it was kept. */
  call: string;
  place: string;
  outcome: WriteAskOutcome;
  /** The host's answer as github_write renders it, when it answered. */
  answer?: string;
  /** The answer holds words kept only for some days (`IntegrationAskSent`), so no file may keep it. */
  dated?: true;
  /** The captain's Allow for the rest of this task the click kept (INF-2993). */
  allowance?: IntegrationAllowance;
  /**
   * A reader's offer row: the offer it proposed and the choice the captain
   * picked, or none when Not now declined the card (docs/agents-reach.md,
   * "A reader's offer rows").
   */
  pick?: { offer: string; choice?: string };
};

export class GithubGatewayService {
  private keptWrites?: KeptWriteHand;
  private readonly sentWrites: SentWrites;

  /** Who a kept write becomes a request to (`KeptWriteHand`): the integrations service. */
  handKeptWritesTo(hand: KeptWriteHand): void {
    this.keptWrites = hand;
  }

  constructor(
    private readonly options: {
      tasks: TaskService;
      repos: RepoRegistry;
      forgeFor: (repo: ForgeRepo | undefined, fallbackDir?: string) => Forge;
      /** The github.com sign-in's forge, for a task whose project has no API, or none at all. */
      accountForge?: (host?: string) => Forge;
      /** The host's permanent number for the account a sign-in key holds, where it named one. */
      accountOfSignIn?: (key: string) => string | undefined;
      /** The crewmate's check reading (`check_change` with no declaration). */
      readChecks: (taskId: string) => Promise<string>;
      now: () => number;
      /** Arm the independent run watch from an accepted own-project start or rerun. */
      watchRun?: (taskId: string, runId: number) => string;
      beforeValidationWrite?: (
        taskId: string,
        request: string,
        write: ValidationForgeWrite,
      ) => Promise<void>;
      sleep?: (ms: number) => Promise<void>;
      /** The standing directions, whose heard captain-origin rows a kept write may name as its yes. */
      directions?: Pick<StandingDirections, "standing">;
    },
  ) {
    this.sentWrites = new SentWrites(options, {
      send: (taskId, api, method, path) => this.send(taskId, api, method, path, { kept: true }),
    });
  }

  private presentReaderAsk?: (taskId: string, ask: ForgeWriteAsk) => void;

  /**
   * Who puts an unsafe data reader's kept write on its task's approval card
   * (`IntegrationAsks.askForge`): the crew, which is built after this gateway.
   */
  presentReaderAsksWith(
    present: (taskId: string, ask: ForgeWriteAsk) => void,
    waitsOnCard?: (taskId: string, askId: string) => boolean,
  ): void {
    this.presentReaderAsk = present;
    this.waitsOnCard = waitsOnCard;
  }

  /** Whether a reader's waiting write is on a card not withdrawn (`IntegrationAsks.waitsOnCard`). */
  private waitsOnCard?: (taskId: string, askId: string) => boolean;

  /** The task is an unsafe data reader (docs/agents-reach.md, "An unsafe data reader"). */
  private isReader(taskId: string): boolean {
    return this.options.tasks.get(taskId)?.shape?.unsafe_data_reader === true;
  }

  /**
   * An unsafe data reader's read: its own project only, through the project's
   * own sign-in, and the answer fenced whole as data from outside, with a
   * fresh fence each read so no answer can forge the closing mark.
   */
  private readerRead(
    taskId: string,
    input: GithubReadInput,
    through?: "account" | { host: string },
    propagate: boolean | "transient" = false,
  ): Promise<string> {
    return this.answerWith(
      () => this.readerTarget(taskId, through),
      async (target) => {
        const { api, via, integration } = target;
        if (through || integration || via !== "project")
          throw new ForgeError("refused", READER_READ_REFUSAL);
        const route = api.route(input.method ?? "GET", input.path);
        if (!route.own) throw new ForgeError("refused", READER_READ_REFUSAL);
        // Marked before the read: once it is asked for, its answer may reach the reader.
        if (!publicProjectRead(target.forge.kind, route.rest))
          this.options.tasks.delivery.markReaderHolds(taskId, projectReadHeld(route.rest));
        const answer = await this.readOn(taskId, api, input, { most: READER_ANSWER_MAX });
        const fenced = this.readerFenced(answer, target.forge.kind);
        // Breaking a copied mark lengthens the words by one character each.
        if (fenced.length > ANSWER_WHOLE_MAX_CHARACTERS)
          throw new ForgeError(
            "refused",
            `The answer exceeds the ${ANSWER_WHOLE_MAX_CHARACTERS} characters an unsafe data reader's answer carries whole.${READER_NARROW}`,
          );
        return fenced;
      },
      propagate,
    );
  }

  /**
   * Where a reader's call goes: its own project, never the captain's own
   * sign-in, so a reader with no project is refused before any is chosen.
   */
  private readerTarget(taskId: string, through?: "account" | { host: string }): Target {
    if (!this.options.tasks.get(taskId)?.repoId)
      throw new ForgeError("refused", READER_NO_PROJECT_REFUSAL);
    return this.targetOf(taskId, through);
  }

  /**
   * Whether the task's project can be read by anyone, as its host says
   * (docs/agents-reach.md, "Web pages"): `none` for a task with no project,
   * `not-public` for one the host calls private or internal or that lives
   * only on this computer, and `unknown` when the host cannot say.
   */
  async projectVisibility(taskId: string): Promise<"public" | "not-public" | "none" | "unknown"> {
    const task = this.options.tasks.get(taskId);
    if (!task) return "unknown";
    if (!task.repoId) return "none";
    const repo = this.options.repos.get(task.repoId);
    if (!repo) return "unknown";
    try {
      const forge = this.options.forgeFor(repo, task.worktreeDir ?? undefined);
      if (forge.kind === "none") return "not-public";
      const destination = forge.storyDestination
        ? await forge.storyDestination()
        : await forge.attachments?.destination();
      if (!destination || !("visibility" in destination)) return "unknown";
      return destination.visibility === "public" ? "public" : "not-public";
    } catch {
      return "unknown";
    }
  }

  /** Words from outside, fenced with a fresh value so none can forge the closing mark. */
  private readerFenced(words: string, kind: ForgeKind): string {
    return fencedAnswer(words, {
      label: readerFenceLabel(kind),
      value: randomBytes(READER_FENCE_BYTES).toString("hex"),
      at: this.options.now(),
    });
  }

  /**
   * One read, and an answer past the JSON cap read again at the largest page
   * of it that fits (`smallerPage`), each try one of the task's
   * calls. Every try asks for fewer items than the last, so the tries
   * end; an answer no smaller page would shrink is refused, saying why.
   */
  read(
    taskId: string,
    input: GithubReadInput,
    through?: "account" | { host: string },
    clicked = false,
  ): Promise<string> {
    if (this.isReader(taskId)) return this.readerRead(taskId, input, through);
    return this.answer(
      taskId,
      ({ api }) => this.readOn(taskId, api, input, { kept: clicked }),
      through,
    );
  }

  /** Transient failures reach the crewmate's bounded retry; refusals remain answers. */
  readForCrew(taskId: string, input: GithubReadInput): Promise<string> {
    if (this.isReader(taskId)) return this.readerRead(taskId, input, undefined, "transient");
    return this.answer(
      taskId,
      ({ api }) => this.readOn(taskId, api, input),
      undefined,
      "transient",
    );
  }

  /**
   * The first mate's read through the github.com sign-in (the GitHub
   * integration, docs/integrations.md): it has no task, so its calls come
   * from the seat's own share, under the same shape checks and caps.
   * An answer past what the first mate takes whole is refused, naming fields
   * as the way: served, it would arrive as a page that ends partway through
   * its JSON (`pageToolAnswers`).
   */
  readAsSeat(input: GithubReadInput, host?: string, clicked = false): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      async ({ api }) => {
        const answer = await this.readOn(SEAT_CALLS, api, input, { kept: clicked });
        if (!fitsWhole(answer, CLAUDE_FIRSTMATE_TOOL_RESULT_CHARACTERS))
          throw new ForgeError(
            "refused",
            // Counted in bytes: `fitsWhole` checks characters and bytes, and an answer never has fewer bytes.
            // i18n-exempt: served to the first mate as a tool answer
            `The answer is ${servedNumber(Buffer.byteLength(answer))} bytes, over the ${servedNumber(CLAUDE_FIRSTMATE_TOOL_RESULT_CHARACTERS)} you take whole, so none of it is here.${seatNarrow(api, input.fields)}`,
          );
        return answer;
      },
    );
  }

  /**
   * An Automation rule's timed look through a forge sign-in, at GitHub's
   * events or a watch's read on any forge (docs/integrations.md, "GitHub's
   * events", "A watch"): a read, under the same shape
   * checks and answer cap, that throws when it cannot read, so the rule
   * keeps its place and waits; any forge's rate-limit refusal throws the
   * host's wait (`ForgeAllowanceSpent`), which holds the rule's looks until then.
   */
  readForLook(input: GithubReadInput, host?: string): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      ({ api }) => this.readOn(LOOK_CALLS, api, input),
      true,
    );
  }

  /**
   * The first mate's change through the same sign-ins (INF-1108): the
   * integration let it run - its action Always allowed, a place Always
   * allow here kept, or the captain's click on its held call - so nothing
   * here asks again. It has no
   * task, so its calls come from the seat's own share; merges and
   * default-branch moves keep the merge card, and an outcome lost after the
   * request left is unknown, never sent again.
   */
  writeAsSeat(input: GithubWriteInput, host?: string, clicked = false): Promise<string> {
    return this.writeAs(SEAT_CALLS, input, host, clicked);
  }

  /** A panel's read through the github.com sign-in: it takes no share (`PANEL_CALLS`). */
  readAsPanel(panel: string, input: GithubReadInput, host?: string): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      ({ api }) => this.readOn(`${PANEL_CALLS}${panel}`, api, input),
    );
  }

  /** A panel's change, once its action's rule, a kept place or a click let it run, under the seat's own guards. */
  writeAsPanel(panel: string, input: GithubWriteInput, host?: string): Promise<string> {
    return this.writeAs(`${PANEL_CALLS}${panel}`, input, host);
  }

  private writeAs(
    calls: string,
    input: GithubWriteInput,
    host?: string,
    clicked = false,
  ): Promise<string> {
    return this.answerWith(
      () => this.accountTarget(host),
      async (target) => {
        const { api, forge } = target;
        if (input.file !== undefined)
          throw new ForgeError("refused", "A release file goes only through a task's own write.");
        if (input.validationEffect !== undefined)
          throw new ForgeError(
            "refused",
            "A validation effect binds a task's own write. Nothing was sent.",
          );
        const body = input.body;
        let parsed: unknown;
        if (body !== undefined) {
          try {
            parsed = JSON.parse(body);
          } catch {
            throw new ForgeError("refused", "body must be JSON text.");
          }
        }
        const route = api.route(
          input.method,
          input.path,
          body === undefined ? 0 : Buffer.byteLength(body),
        );
        if (!route.write)
          throw new ForgeError("refused", "A change sends POST, PATCH, PUT or DELETE only.");
        await this.guardProtected(target, route, parsed);
        const response = await this.send(calls, api, route.method, route.path, {
          body,
          integrationCall: true,
          kept: clicked || startsAnyRun(forge, route),
        });
        if (response.status >= 500) throw new IntegrationOutcomeUnknown(render(response, api));
        if (response.status >= 300) throw new ForgeError("refused", render(response, api));
        return render(response, api);
      },
      true,
    );
  }

  /**
   * `most` bounds the answer as served, in characters: an unsafe data reader's
   * answer must reach its model whole (`READER_ANSWER_MAX`), so a longer one
   * is paged the same way as one past the JSON cap, and refused when no
   * smaller page would fit. A `kept` read, a click's, goes whatever is left,
   * at every page it tries (`HostCallShare.admit`).
   */
  private async readOn(
    caller: string,
    api: ForgeApi,
    input: GithubReadInput,
    { most, kept }: { most?: number; kept?: boolean } = {},
  ): Promise<string> {
    const route = api.route(input.method ?? "GET", input.path);
    if (route.write)
      throw new ForgeError("refused", `${appTool("github_read")} sends GET or HEAD only.`);
    const fields = input.fields;
    const unreadable = fields && fieldsRefusal(fields);
    if (unreadable) throw new ForgeError("refused", unreadable);
    let path = route.path;
    let served: number | undefined;
    // The items at the front of `path`'s page that come before the asked place.
    let skip = 0;
    const pageParam = api.pageParam ?? "per_page";
    const bound = most ?? API_RESPONSE_MAX_BYTES;
    // i18n-exempt: served to the crewmate as a tool answer
    const limit =
      most === undefined
        ? `${API_RESPONSE_MAX_BYTES / 1024} KiB read limit`
        : `${most} characters an unsafe data reader's answer carries whole`;
    const narrow =
      most !== undefined ? READER_NARROW : caller === SEAT_CALLS ? seatNarrow(api, fields) : "";
    for (;;) {
      const asked = new URLSearchParams(route.path.split("?")[1]).get(pageParam);
      // i18n-exempt: served to the crewmate as a tool answer
      const paged =
        served === undefined
          ? []
          : [
              `The answer ${asked === null ? "at the default page size" : `at ${pageParam}=${asked}`} exceeds the ${limit}, so this is ${api.place}'s page at ${pageParam}=${served}${skip === 0 ? "" : skip === 1 ? " without its first item, which comes before the asked page" : ` without its first ${skip} items, which come before the asked page`}; nextPath continues at that size.`,
            ];
      // The served answer, or what held it past its bound. The fields a read
      // names are kept before it is measured, so the bound holds what reaches
      // the task, not the words it left out.
      const serve = (response: ForgeApiResponse, pastCap = false) => {
        const answer = rendered(response, api, paged, fields, path);
        if (!pastCap && most === undefined) return answer.text;
        // The JSON cap counts bytes; a reader's bound counts characters.
        const size = most === undefined ? Buffer.byteLength(answer.text) : answer.text.length;
        if (size <= bound) return answer.text;
        return new OversizedAnswer(
          size,
          fields ? JSON.stringify(answer.body) : response.body || null,
        );
      };
      let outcome: string | OversizedAnswer;
      try {
        const response = fromPlace(
          await this.send(caller, api, route.method, path, { kept }),
          skip,
        );
        // A look is the host's own timed read: any forge refusing it for its
        // rate limit is a wait the rule keeps, never an answer to read.
        const limited =
          caller === LOOK_CALLS
            ? githubLimitOf(response, route.method, path, this.options.now(), api.place)
            : undefined;
        if (limited) throw limited;
        outcome = serve(response);
      } catch (caught) {
        if (!(caught instanceof OversizedAnswer)) throw caught;
        // A page from the asked place can fit once the items before it are
        // left out, so it is measured as served, like one that keeps fields.
        const fromAsked = heldFrom(caught, skip);
        outcome =
          (fields || skip > 0) && fromAsked.answer && fromAsked.answer.status < 300
            ? serve(fromAsked.answer, true)
            : fromAsked;
      }
      if (typeof outcome === "string") return outcome;
      const held = outcome;
      // i18n-exempt: served to the crewmate as a tool answer
      const over = most === undefined ? held.message : `The answer exceeds the ${limit}.`;
      if (route.method !== "GET") throw new ForgeError("refused", `${over}${narrow}`);
      const smaller = smallerPage(path, held, api, bound, skip);
      // A reader's answer, or one that keeps fields or leaves items out, is
      // measured as rendered, so a page can still miss by its estimate; each
      // try must ask for a smaller page, so the tries end.
      if ("refused" in smaller || (served !== undefined && smaller.perPage >= served))
        throw new ForgeError(
          "refused",
          `${over} ${"refused" in smaller ? smaller.refused : "No smaller page fits."}${narrow}`,
        );
      path = api.route("GET", smaller.path).path;
      served = smaller.perPage;
      skip = smaller.skip;
    }
  }

  write(
    taskId: string,
    input: GithubWriteInput,
    through?: "account" | { host: string },
    integrationAllowed = false,
    clicked = false,
  ): Promise<string> {
    const reader = this.isReader(taskId);
    return this.answerWith(
      () => (reader ? this.readerTarget(taskId, through) : this.targetOf(taskId, through)),
      async (target) => {
        const { api, forge } = target;
        // An unsafe data reader writes only to its own project, through its own
        // sign-in, a JSON request alone: every one waits for the captain.
        if (
          reader &&
          (through || target.integration || target.via !== "project" || input.file !== undefined)
        )
          throw new ForgeError("refused", READER_WRITE_REFUSAL);
        if (reader && input.validationEffect !== undefined)
          throw new ForgeError("refused", READER_VALIDATION_REFUSAL);
        if (input.replaces !== undefined) this.guardReplaces(taskId, input);
        if (input.file !== undefined) {
          if (input.validationEffect !== undefined)
            throw new ForgeError(
              "refused",
              "A validation effect binds a JSON request, not a release file. No file was sent.",
            );
          return this.writeFile(taskId, target, input);
        }
        const body = input.body;
        let parsed: unknown;
        if (body !== undefined) {
          try {
            parsed = JSON.parse(body);
          } catch {
            throw new ForgeError("refused", "body must be JSON text.");
          }
        }
        const route = api.route(
          input.method,
          input.path,
          body === undefined ? 0 : Buffer.byteLength(body),
        );
        if (!route.write)
          throw new ForgeError(
            "refused",
            `${appTool("github_write")} sends POST, PATCH, PUT or DELETE only.`,
          );
        if (reader && !route.own) throw new ForgeError("refused", READER_WRITE_REFUSAL);
        await this.guardWrite(taskId, target, route, parsed);
        // The integration let this write run, on a yes or the captain's click, so nothing here asks again.
        const covered =
          integrationAllowed && target.integration && !reader
            ? undefined
            : await this.cover(taskId, route, target, input, !input.validationEffect);
        if (covered && !isOwnProject(covered))
          return this.keepOrPass(taskId, target, route, covered, {
            body,
            validationEffect: input.validationEffect,
            replaces: input.replaces,
            reason: input.reason,
            standing: input.standing,
          });
        const dispatched = await this.sentWrites.dispatchBaseline(taskId, target, route, parsed);
        const response = await this.send(taskId, api, route.method, route.path, {
          body,
          validationEffect: input.validationEffect,
          host: forge.host ?? GITHUB_HOST,
          integrationCall: integrationAllowed,
          kept: clicked || startsAnyRun(forge, route),
        });
        if (integrationAllowed && response.status >= 500)
          throw new IntegrationOutcomeUnknown(render(response, api));
        if (integrationAllowed && response.status >= 300)
          throw new ForgeError("refused", render(response, api));
        const answered = render(response, api);
        return `${answered}${await this.sentWrites.afterWrite(taskId, target, route, response, dispatched)}`;
      },
      integrationAllowed,
    );
  }

  /**
   * A release file (`docs/forge.md`, "Release files"): a regular file in the
   * working copy, streamed to the host's upload address. The own-project and
   * ask rules are the same as a JSON write. An ask keeps the path, not the bytes.
   */
  private async writeFile(
    taskId: string,
    target: Target,
    input: GithubWriteInput,
  ): Promise<string> {
    const { api, forge } = target;
    if (input.body !== undefined) {
      throw new ForgeError("refused", "A release file is the request; leave body out.");
    }
    if (input.method !== "POST") {
      throw new ForgeError("refused", "A release file is sent with POST.");
    }
    if (this.options.tasks.get(taskId)?.deviceId) {
      throw new ForgeError("refused", PLACED_RELEASE_FILE_REFUSAL);
    }
    const located = this.locateFile(taskId, input.file ?? "");
    const route = this.releaseRoute(api, input.path, located.filename, forge);
    await this.guardProtected(target, route, undefined);
    // The connection's write action carries no file, so a release file keeps today's ask.
    const covered = await this.cover(taskId, route, target, input, false);
    if (!isOwnProject(covered))
      return this.keepOrPass(taskId, target, route, covered, { file: located.rel });
    const answered = this.admit(taskId, api, route);
    let response: ForgeApiResponse;
    try {
      response = await this.sendFile(api, route, located);
    } finally {
      answered();
    }
    return `${render(response, api)}${await this.sentWrites.afterWrite(taskId, target, route, response)}`;
  }

  /**
   * Whether a number is an open issue of an unsafe data reader's own project
   * on GitHub, read through the project's own sign-in as one of the
   * task's calls (docs/agents-reach.md, "A reader's offer rows"). A
   * pull request shares the numbering and is never one; only GitHub's
   * issues are offered, since only they read the closing line a change
   * names its issue with.
   */
  async readerOpenIssue(
    taskId: string,
    issue: number,
  ): Promise<{ url: string; place: string } | { refused: string }> {
    let target: Target;
    try {
      target = this.targetOf(taskId);
    } catch (caught) {
      return { refused: messageOf(caught) };
    }
    const repoId = this.options.tasks.get(taskId)?.repoId;
    const origin = forgeOf(repoId ? this.options.repos.get(repoId)?.origin : undefined);
    if (
      !this.isReader(taskId) ||
      target.via !== "project" ||
      apiDialectAt(target.forge.kind, target.forge.host) !== "github" ||
      !origin.owner ||
      !origin.name
    )
      return { refused: BUILD_ROW_GITHUB_ONLY };
    let response: ForgeApiResponse;
    try {
      const route = target.api.route(
        "GET",
        `/repos/${origin.owner}/${origin.name}/issues/${issue}`,
      );
      response = await this.send(taskId, target.api, "GET", route.path);
    } catch (caught) {
      // i18n-exempt: a refusal the reader's model hears in its tool answer
      return { refused: `Could not read issue #${issue}: ${messageOf(caught)}` };
    }
    let read: { state?: unknown; pull_request?: unknown; html_url?: unknown } = {};
    try {
      read = JSON.parse(response.body);
    } catch {}
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (response.status === 404 || response.status === 410)
      return { refused: `#${issue} is not an issue of this project.` };
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (response.status >= 300 || typeof read.html_url !== "string")
      return {
        refused: `Could not read issue #${issue}: ${target.api.place} answered ${response.status}.`,
      };
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (read.pull_request !== undefined)
      return { refused: `#${issue} is a pull request, not an issue.` };
    // i18n-exempt: a refusal the reader's model hears in its tool answer
    if (read.state !== "open") return { refused: `Issue #${issue} is not open.` };
    return { url: read.html_url, place: target.api.place };
  }

  /**
   * The captain's click on a `request_write` card (FI3-1571 piece 4): take
   * the kept write once - marked taken before anything is sent - and send
   * exactly what was kept, through the sign-in it was asked through. A call
   * that may have reached the host without an answer is unknown, and like
   * every taken ask it is never sent again. The click's call takes nothing
   * of the task's share (`HostCallShare.admit`).
   */
  sendAsk(taskId: string, askId: string): Promise<WriteAskSent> {
    return this.sendTaken(taskId, this.options.tasks.delivery.takeWriteAsk(taskId, askId));
  }

  /**
   * Send a kept write the captain's click already took (`sendAsk`), or one
   * row of an approval card that lists an unsafe data reader's writes, whose
   * click took every row before the first was sent. Not now refuses it;
   * only Only this time sends it.
   */
  async sendTaken(
    taskId: string,
    taken: { ask: WriteAsk } | { refused: string },
    choice: IntegrationApprovalChoice = "once",
    clicked = true,
  ): Promise<WriteAskSent> {
    if ("refused" in taken) {
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } };
    }
    if (
      taken.ask.kind === "integration" ||
      taken.ask.kind === "web" ||
      taken.ask.kind === "build"
    ) {
      // An integration's ask runs through its binding (`IntegrationsService.sendAsk`),
      // a reader's web page through its page reader (`ReaderWebService.sendTaken`),
      // and an offer row is answered by the host (`BuildRows.answer`).
      // i18n-exempt: the why the crewmate's model hears in its write-answered wake
      const why =
        taken.ask.kind === "web"
          ? "a web page is not a write where a project lives, so it was not sent"
          : taken.ask.kind === "build"
            ? "a reader's offer row is not a write where a project lives, so nothing was sent"
            : "an integration's action is not a write where a project lives, so it was not sent";
      this.options.tasks.delivery.recordWriteAskOutcome(taskId, taken.ask.id, {
        kind: "refused",
        why,
      });
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why } };
    }
    const ask = taken.ask;
    const done = (outcome: WriteAskOutcome, answer?: string): WriteAskSent => {
      this.options.tasks.delivery.recordWriteAskOutcome(taskId, ask.id, outcome);
      return {
        ok: outcome.kind === "answered" && outcome.status < 300,
        ask,
        call: ask.share ? shareCall(ask.share) : `${ask.method} ${ask.path}`,
        place: ask.place,
        outcome,
        ...(answer !== undefined ? { answer } : {}),
      };
    };
    if (ask.share) return this.sendShare(ask, ask.share, choice, done);
    if (choice === "deny")
      // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
      return done({ kind: "refused", why: "The captain chose Not now. Nothing was sent." });
    if (choice !== "once")
      return done({
        kind: "refused",
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        why: "a write where a project lives is sent only once, on Only this time, so it was not sent",
      });
    let target: Target;
    let route: ApiRoute;
    let located: LocatedReleaseFile | undefined;
    let answered = () => {};
    try {
      // A write asked through the github.com sign-in goes through it, as
      // asked - the GitHub integration's included, whatever the task's
      // project became (docs/integrations.md).
      target =
        ask.via === "account" ? this.accountTarget(ask.signIn ?? ask.host) : this.targetOf(taskId);
      if (!sameAskTarget(ask, target, this.accountOf(target))) {
        return done({
          kind: "refused",
          why: `where it goes changed since it was asked (now ${target.api.place}), so it was not sent`,
        });
      }
      if (ask.file !== undefined) {
        if (this.options.tasks.get(taskId)?.deviceId) {
          throw new ForgeError("refused", PLACED_RELEASE_FILE_REFUSAL);
        }
        located = this.locateFile(taskId, ask.file);
        route = this.releaseRoute(target.api, ask.path, located.filename, target.forge);
      } else {
        route = target.api.route(
          ask.method,
          ask.path,
          ask.body === undefined ? 0 : Buffer.byteLength(ask.body),
        );
      }
      if (!route.write) throw new ForgeError("refused", "only a write is asked for.");
      const { forge } = target;
      const body = ask.body === undefined ? undefined : JSON.parse(ask.body);
      await this.guardProtected(target, route, body);
      this.guardPresentationWrite(taskId, forge, route, body);
      answered = this.admit(taskId, target.api, route, clicked || startsAnyRun(forge, route));
      await this.beforeValidationWrite(
        taskId,
        ask.validationEffect,
        ask.host,
        route.method,
        route.path,
        ask.body,
      );
    } catch (caught) {
      answered();
      return done({ kind: "refused", why: messageOf(caught) });
    }
    let response: ForgeApiResponse;
    try {
      response = located
        ? await this.sendFile(target.api, route, located)
        : await target.api.call(route.method, route.path, ask.body);
    } catch (caught) {
      // beforeSend is set only when nothing was sent. A later refusal may already have reached the host.
      const beforeSend = caught instanceof ForgeError && caught.beforeSend;
      return isSignInForgeFailure(caught) || beforeSend
        ? done({ kind: "refused", why: messageOf(caught) })
        : done({ kind: "unknown", why: messageOf(caught) });
    } finally {
      answered();
    }
    const answer = `${render(response, target.api)}${await this.sentWrites.afterWrite(taskId, target, route, response)}`;
    // A reader's sent write answers with words strangers wrote, such as an
    // issue's body, and reaches it under the captain's click.
    return done(
      { kind: "answered", status: response.status, requestId: response.requestId },
      this.isReader(taskId) ? this.readerFenced(answer, target.forge.kind) : answer,
    );
  }

  /**
   * The answer a task's integrations call gets in place of an approval card
   * (docs/integrations.md, "The rules"): the call the crewmate's own
   * `github_read` or `github_write` makes at once with no card. That tool's
   * own check decides, so a call it would keep or refuse asks as its rule
   * says; nothing is sent here. The tool sends through the task's own
   * sign-in, so a call through another account asks too, unless it only
   * starts a run. A path that keeps a placeholder in a project's name is
   * answered with its refusal, since a click on its card could only be
   * refused too.
   */
  async ownCall(
    taskId: string,
    input: { method?: string; path: string; body?: string },
    through: "account" | { host: string },
  ): Promise<string | undefined> {
    if (
      this.isReader(taskId) ||
      !holdsGithubPair(this.options.tasks.get(taskId), this.options.repos)
    )
      return undefined;
    const { method = "GET", path, body } = input;
    try {
      const target = this.targetOf(taskId);
      const asked = this.targetOf(taskId, through);
      if ((target.forge.host ?? GITHUB_HOST) !== (asked.forge.host ?? GITHUB_HOST))
        return undefined;
      const route = target.api.route(
        method,
        path,
        body === undefined ? 0 : Buffer.byteLength(body),
      );
      if (sendingSignIn(target) !== sendingSignIn(asked) && !startsRun(target.forge, route))
        return undefined;
      if (route.write) {
        await this.guardWrite(
          taskId,
          target,
          route,
          body === undefined ? undefined : JSON.parse(body),
        );
        const write = { method: route.method, path, body } as GithubWriteInput;
        if (!isOwnProject(await this.cover(taskId, route, target, write, false))) return undefined;
      }
      return ownCallWords(route, body !== undefined);
    } catch (error) {
      if (error instanceof PlaceholderPathError) return placeholderPathWords(error.message);
      // The crewmate's own tool would refuse it, so there is no call to name and it asks as before.
      return undefined;
    }
  }

  /** Merges and default-branch moves keep the merge card, asked or not (piece 1), and a story its own publication. */
  private async guardWrite(
    taskId: string,
    target: Target,
    route: ApiRoute,
    body: unknown,
  ): Promise<void> {
    await this.guardProtected(target, route, body);
    this.guardPresentationWrite(taskId, target.forge, route, body);
  }

  /**
   * The merge and protected-branch limits, for every path that sends a write.
   * A repository named by its id is guarded whichever project it is, since its
   * id does not say; its default and working branches are read from the
   * repository itself, only when the write names a branch, and an unreadable
   * one refuses.
   */
  private async guardProtected(
    { forge, api, via }: Target,
    route: ApiRoute,
    body: unknown,
  ): Promise<void> {
    const kind = apiDialectAt(forge.kind, forge.host);
    const { repositoryId } = route;
    if (!kind || !(route.own || via === "account" || repositoryId !== undefined)) return;
    const { repos, tasks } = this.options;
    if (repositoryId === undefined) {
      const working = routeWorkingBranches(repos, route.path, tasks);
      return guardApiWrite(kind, route, body, () => forge.defaultBranch(), working);
    }
    let read: ReturnType<NonNullable<ForgeApi["repositoryById"]>> | undefined;
    const named = () => {
      if (!api.repositoryById)
        throw new ForgeError("unsupported", "This host names no repository by id.");
      read ??= api.repositoryById(repositoryId);
      return read;
    };
    await guardApiWrite(
      kind,
      route,
      body,
      async () => (await named()).defaultBranch,
      async () => {
        const { owner, name } = await named();
        // Encoded, since a GitLab project's groups hold slashes of their own.
        const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
        return routeWorkingBranches(repos, path, tasks)();
      },
    );
  }

  /** Raw JSON writes cannot bypass this task's all-attachments-first publication barrier. */
  private guardPresentationWrite(
    taskId: string,
    forge: Forge,
    route: ApiRoute,
    body: unknown,
  ): void {
    // Every description host uses the story owner, including servers without native uploads.
    if (!route.own || (!forge.storyDestination && !forge.attachments)) return;
    const record = this.options.tasks.get(taskId);
    if (record?.shape?.deliverable === "answer") return;
    const rest = route.rest
      .split("/")
      .map((part) => decodeURIComponent(part))
      .join("/")
      .replace(/\/+$/, "");
    const kind = apiDialectAt(forge.kind, forge.host) ?? "github";
    if (route.method === "POST" && rest === KIND_REST[kind].opensChange)
      throw new ForgeError(
        "refused",
        `Use ${appTool("prepare_change")} and ${appTool("open_change")} to publish this task's saved story with its ${CHANGE_REQUEST_HOSTS[rawApiKind(forge.kind) ?? "github"].changeWord}. Native media hosts confirm every selected attachment first.`,
      );
    // Every change keeps its own story (INF-2490), so each one's description is guarded.
    const delivery = record?.delivery;
    const changes = record ? this.options.tasks.changesFor(taskId) : [];
    const guarded = storyLedgers(delivery).map(
      (ledger) =>
        ledger.publication?.number ??
        ledger.published?.number ??
        (ledger === delivery?.presentation
          ? delivery.prNumber
          : changes.find((change) => change.head.branch === (ledger.branch ?? record?.branch))
              ?.handle?.number),
    );
    // Compare by value: GitHub reads pulls/036 as pull request 36 (INF-285 G1).
    const description = KIND_REST[kind].description;
    const named = description.path.exec(rest);
    // GitLab also reads a field from the query string (INF-290 F1), so either place names it.
    const query = new URLSearchParams(route.path.split("?")[1] ?? "");
    if (
      route.method === description.method &&
      named &&
      guarded.includes(Number(named[1])) &&
      description.fields.some(
        (field) => (body !== null && typeof body === "object" && field in body) || query.has(field),
      )
    )
      throw new ForgeError(
        "refused",
        `Update this task's description through its saved story with ${appTool("open_change")}; raw writes cannot replace its evidence region. To change only the words around the story, pass around to ${appTool("open_change")}.`,
      );
  }

  /**
   * What the one check (`cover`, src/core/yeses/outsideYeses.ts) answers
   * for a write from this task: the sign-in that carries it, whether it
   * stays on the task's own project or starts a run there, the task's own
   * facts, and the yes the crewmate named.
   */
  private cover(
    taskId: string,
    route: ApiRoute,
    target: Target,
    input: GithubWriteInput,
    plain: boolean,
  ): Promise<ApiCover> {
    const allowance = input.allowance;
    const record = this.options.tasks.get(taskId);
    // A JSON write alone fits the connection's write action; a reader's
    // writes keep its own approval card (docs/agents-reach.md).
    const keptWrites = this.keptWrites;
    const connection =
      keptWrites && plain && !target.integration && !this.isReader(taskId)
        ? () => keptWrites.connection(taskId, sendingSignIn(target))
        : undefined;
    return coverReviewed(
      {
        kind: "api",
        signIn: target.integration
          ? { via: "connection", name: integrationName(target.forge) }
          : target.via === "account"
            ? { via: "account" }
            : { via: "project" },
        own: route.own,
        runStart: () => startsRun(target.forge, route),
        ...(allowance !== undefined ? { allowance } : {}),
        standing: (task, named) =>
          standingYes(this.options.tasks, task, named, this.options.directions),
        ...(connection !== undefined ? { connection } : {}),
      },
      {
        kind: "task",
        taskId,
        reader: this.isReader(taskId),
        mode: keptWrites?.mode(taskId) ?? "full",
        answers: record?.shape?.deliverable === "answer",
        sideEffect: record?.shape?.side_effect === true,
        project: Boolean(record?.repoId),
      },
      () =>
        keptWrites?.review(taskId, {
          tool: appTool("github_write"),
          input: JSON.stringify({
            method: route.method,
            path: route.path,
            ...(input.body !== undefined ? { body: input.body } : {}),
            ...(input.file !== undefined ? { file: input.file } : {}),
            ...(allowance !== undefined ? { allowance } : {}),
            ...(input.reason !== undefined ? { reason: input.reason } : {}),
          }),
        }) ?? Promise.resolve("failed"),
    );
  }

  /**
   * A reword (`GithubWriteInput.replaces`) is an unsafe data reader's JSON
   * write kept for the captain's click; which waiting write it may replace
   * `keepAsk` checks once the call is built (`replaceableAsk`).
   */
  private guardReplaces(taskId: string, input: GithubWriteInput): void {
    if (input.file !== undefined || input.allowance !== undefined || !this.isReader(taskId))
      throw new ForgeError("refused", REPLACES_KEPT_REFUSAL);
  }

  /**
   * Act on the one check's answer for a write it did not let go at once:
   * keep it for the captain's click, or send it once on the yes the
   * crewmate named. The ask is kept first and taken before anything is
   * sent, so like a clicked ask it is never sent again; a named yes that no
   * longer stands keeps and sends nothing, and on a keep that is not soft
   * it passes nothing and the write is kept as without it.
   */
  private keepOrPass(
    taskId: string,
    target: Target,
    route: ApiRoute,
    covered: Exclude<ApiCover, { goes: "own-project" }>,
    call: {
      body?: string;
      file?: string;
      validationEffect?: string;
      replaces?: string;
      reason?: string;
      standing?: string;
    },
  ): Promise<string> | string {
    if ("refused" in covered)
      return covered.refused === "hard-deny"
        ? MODE_WORDS.refused
        : covered.refused === "gate-yes"
          ? gateYesWords(covered.allowance)
          : notStandingWords(covered.allowance);
    if ("goes" in covered) return this.passOnYes(taskId, target, route, covered.yes, call);
    // A named yes the crew's mode kept passed nothing because of the mode, which the
    // line says in place of where a yes in words may pass.
    const mode = modeKeepOf(covered);
    const passed =
      covered.passedNothing === undefined
        ? ""
        : `\n${mode ? MODE_WORDS.passedNothing(covered.passedNothing, mode) : passedNothingWords(covered.passedNothing)}`;
    if (covered.through !== undefined && this.keptWrites)
      return askThrough(this.keptWrites, this.options.tasks, taskId, route, covered, call).then(
        (answer) => `${answer}${passed}`,
      );
    const kept = this.keepAsk(taskId, target, route, covered.keep, call);
    const modeLine =
      mode && covered.passedNothing === undefined ? `\n${MODE_WORDS.keep(mode)}` : "";
    return `${kept}${modeLine}${passed}`;
  }

  private async passOnYes(
    taskId: string,
    target: Target,
    route: ApiRoute,
    yes: { card: string; words: string },
    call: { body?: string; file?: string; validationEffect?: string },
  ): Promise<string> {
    const ask = this.askOf(target, route, call, yes.card);
    this.options.tasks.delivery.keepWriteAsk(taskId, ask);
    const sent = await this.sendTaken(
      taskId,
      this.options.tasks.delivery.takeWriteAsk(taskId, ask.id),
      "once",
      false,
    );
    auditSentOnWords(this.keptWrites, taskId, sendingSignIn(target), route, call, sent);
    if (sent.ask) {
      const line = sentOnYesLine(sent, yes.words);
      this.options.tasks.note(taskId, line.text, {
        news: false,
        feed: true,
        actor: "host",
        data: { said: line.said },
      });
    }
    return sentOnYesWords(sent, yes.card);
  }

  /**
   * A /feedback report's issue or comment (docs/feedback.md): always kept for
   * the captain's click, through the github.com sign-in, whatever the task's
   * own project is, so not even a task on Infinitary's own project sends one
   * at once. The click sends it through `sendAsk` like any kept write.
   */
  keepFeedback(
    taskId: string,
    write: { path: string; body: string; feedback: FeedbackAskFacts },
  ): string {
    const target = this.accountTarget(GITHUB_HOST);
    const route = target.api.route("POST", write.path, Buffer.byteLength(write.body));
    const ask: ForgeWriteAsk = {
      id: `wa${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      kind: "github",
      host: target.forge.host ?? GITHUB_HOST,
      place: target.api.place,
      via: "account",
      ...accountField(this.accountOf(target)),
      method: "POST",
      path: route.path,
      body: write.body,
      feedback: write.feedback,
      at: this.options.now(),
    };
    this.options.tasks.delivery.keepWriteAsk(taskId, ask);
    return ask.id;
  }

  /**
   * A panel or runbook the captain shares (docs/listing-share.md): always
   * kept for their click, through the github.com sign-in it was drafted
   * under, whatever the task's own project is.
   */
  keepShare(taskId: string, share: ShareAskFacts): string {
    const target = this.accountTarget(GITHUB_HOST);
    const ask: ForgeWriteAsk = {
      id: `wa${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      kind: "github",
      host: target.forge.host ?? GITHUB_HOST,
      place: target.api.place,
      via: "account",
      ...accountField(this.accountOf(target)),
      method: "POST",
      path: `/repos/${share.registry}/pulls`,
      share,
      at: this.options.now(),
    };
    this.options.tasks.delivery.keepWriteAsk(taskId, ask);
    return ask.id;
  }

  /** Shares being published now, so one is never run twice at once. */
  private readonly publishing = new Set<string>();

  /** Every step of a share the captain's click took, by the app's own reads and writes (`publishShare`). */
  private async sendShare(
    ask: ForgeWriteAsk,
    share: ShareAskFacts,
    choice: IntegrationApprovalChoice,
    done: (outcome: WriteAskOutcome, answer?: string) => WriteAskSent,
  ): Promise<WriteAskSent> {
    // i18n-exempt: served to the crewmate as a write-answered outcome
    if (choice !== "once") return done({ kind: "refused", why: "the captain did not send it" });
    this.publishing.add(ask.id);
    let github: ShareGitHub | undefined;
    try {
      const target = this.accountTarget(ask.signIn ?? ask.host);
      if (!sameAskTarget(ask, target, this.accountOf(target)))
        // i18n-exempt: served to the crewmate as a write-answered outcome
        throw new ShareChanged("the GitHub account changed since it was asked");
      github = new ShareGitHub(target.api);
      const pull = await publishShare(share, {
        github,
        at: ask.at,
        sleep: this.options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      });
      return done({ kind: "answered", status: 201, requestId: null }, JSON.stringify(pull));
    } catch (caught) {
      const why = messageOf(caught);
      if (ask.outcome?.kind !== "unknown")
        return done({ kind: github?.wrote ? "unknown" : "refused", why });
      // Going on with a share that stopped: part of it may already be public,
      // so it stays stopped until it ends, unless what changed needs a new card.
      return caught instanceof ShareChanged
        ? done({
            kind: "refused",
            // i18n-exempt: served to the crewmate as the share command's answer
            why: `${why}. What it already published stays on GitHub, and a new draft carries on from it.`,
          })
        : done({ kind: "unknown", why });
    } finally {
      this.publishing.delete(ask.id);
    }
  }

  /** The task's newest share, and whether it runs now, stopped partway, or was never sent. */
  shareOf(taskId: string): { ask: ForgeWriteAsk; stopped: boolean; running: boolean } | undefined {
    const ask = this.options.tasks
      .get(taskId)
      ?.delivery?.writeAsks?.filter((one): one is ForgeWriteAsk => "share" in one && !!one.share)
      .sort((a, b) => a.at - b.at)
      .at(-1);
    if (!ask) return undefined;
    const running = this.publishing.has(ask.id);
    const open = ask.outcome === undefined || ask.outcome.kind === "unknown";
    return { ask, running, stopped: ask.sentAt !== undefined && open && !running };
  }

  /**
   * Finishes a share that stopped after the captain's click: the same files
   * and listing they said yes to, so it needs no second click, and every step
   * first reads whether it already happened.
   */
  async finishShare(taskId: string): Promise<WriteAskSent | undefined> {
    const held = this.shareOf(taskId);
    if (!held?.stopped) return undefined;
    // Marked before anything is awaited, so a second finish beside this one finds it running.
    this.publishing.add(held.ask.id);
    return this.sendTaken(taskId, { ask: held.ask });
  }

  /** The exact call a write keeps, named by a fresh ask id, and the yes it was sent on. */
  private askOf(
    target: Target,
    route: ApiRoute,
    call: { body?: string; file?: string; validationEffect?: string },
    yes?: string,
  ): ForgeWriteAsk {
    return {
      id: `wa${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      kind: changeRequestKind(target.forge.kind) ?? "github",
      host: target.forge.host ?? GITHUB_HOST,
      place: target.api.place,
      via: target.via,
      ...(target.via === "account" ? accountAskFields(target.forge, this.accountOf(target)) : {}),
      ...(route.own && target.via === "project" ? { own: true as const } : {}),
      method: route.method as ForgeWriteAsk["method"],
      path: route.path,
      ...(call.body !== undefined ? { body: call.body } : {}),
      ...(call.file !== undefined ? { file: call.file } : {}),
      ...(call.validationEffect ? { validationEffect: call.validationEffect } : {}),
      ...(yes !== undefined ? { yes } : {}),
      at: this.options.now(),
    };
  }

  /** Keep a write for the captain's click and tell the crewmate how to ask. */
  private keepAsk(
    taskId: string,
    target: Target,
    route: ApiRoute,
    keep: KeepReason,
    call: { body?: string; file?: string; validationEffect?: string; replaces?: string },
  ): string {
    const { why } = keep;
    const ask = this.askOf(target, route, call);
    if (call.replaces !== undefined) {
      const old = this.options.tasks
        .get(taskId)
        ?.delivery?.writeAsks?.find((one) => one.id === call.replaces);
      if (
        !old ||
        !replaceableAsk(old, ask) ||
        (this.waitsOnCard && !this.waitsOnCard(taskId, old.id))
      )
        throw new ForgeError("refused", `Refused: ${replacesRefusal(call.replaces)}`);
    }
    this.options.tasks.delivery.keepWriteAsk(taskId, ask, call.replaces);
    // A reword keeps the id of the ask it replaced (`withWriteAsk`).
    const kept: ForgeWriteAsk = call.replaces === undefined ? ask : { ...ask, id: call.replaces };
    const replaced =
      call.replaces === undefined
        ? ""
        : // i18n-exempt: served to the crewmate as a tool answer
          ` These words replace its earlier ones in its row, which are never sent.`;
    if (this.isReader(taskId) && this.presentReaderAsk) {
      this.presentReaderAsk(taskId, kept);
      return [
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        `Not sent: ${why}. Kept as ask ${kept.id}: ${ask.method} ${ask.path} on ${ask.place}.${replaced}`,
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        "The app put it on its own approval card for the captain, joined with this task's other waiting writes. Do not emit a card for it.",
        // i18n-exempt: served to the crewmate as a tool answer or write-answered outcome
        `Only the captain's click sends it, once, and you then hear what came of it (write-answered). Never send it another way.`,
      ].join("\n");
    }
    const dialect = apiDialectAt(ask.kind, ask.host);
    const numbered = dialect ? KIND_REST[dialect].numberedProject : undefined;
    const byNumber =
      numbered && target.via === "project" && numbered.path.test(ask.path)
        ? ` If it is your own project, ${numbered.hint}, and the write goes at once.`
        : "";
    return [
      `Not sent: ${why}. Kept as ask ${ask.id}: ${ask.method} ${ask.path} on ${ask.place}.${byNumber}`,
      `To ask, ${appTool("emit_card")} with one action whose effect is {"kind":"request_write","ask":"${ask.id}"} and no label - the app adds the exact call and names the button - beside your own Not now, and say in the body what it does and why, for a captain who has forgotten the task, naming any choice of theirs it changes.`,
      // i18n-exempt: served to the crewmate as a tool answer
      keep.soft
        ? `The captain's click sends it once, and you then hear ${ask.place}'s answer; never send it around the app. ${softHoldWords("kept-write", "crewmate", appTool("github_write"))}`
        : `Only the captain's click sends it, once, and you then hear ${ask.place}'s answer. Never send it another way.`,
    ].join("\n");
  }

  /**
   * Where the task's calls go: the host where its project lives, or the
   * github.com sign-in for a task with no project or one whose project
   * lives where the app has no JSON API - kept on this computer, or on a
   * plain Git host (FI3-1571 pieces 3 and 4).
   */
  private targetOf(taskId: string, through?: "account" | { host: string }): Target {
    const task = this.options.tasks.get(taskId);
    if (!task) throw new ForgeError("not-found", "The task is no longer available.");
    // The GitHub integration reaches GitHub itself, whatever the task's project is.
    if (through)
      return {
        ...this.accountTarget(through === "account" ? undefined : through.host),
        integration: true,
      };
    const repo = task.repoId ? this.options.repos.get(task.repoId) : undefined;
    if (task.repoId && !repo) {
      throw new ForgeError("not-found", "The task's project is no longer registered.");
    }
    const forge = repo ? this.options.forgeFor(repo, task.worktreeDir ?? undefined) : undefined;
    if (forge?.api) return { api: forge.api, forge, via: "project" };
    const account = this.options.accountForge?.();
    if (account?.api) return { api: account.api, forge: account, via: "account" };
    throw new ForgeError("unsupported", "This project's host has no JSON API the app can reach.");
  }

  /** The permanent number of the account a target's sign-in holds, where its host named one. */
  private accountOf(target: Target): string | undefined {
    return this.options.accountOfSignIn?.(sendingSignIn(target));
  }

  private accountTarget(host?: string): Target {
    const account = this.options.accountForge?.(host);
    if (account?.api) return { api: account.api, forge: account, via: "account" };
    throw new ForgeError("unsupported", "The app has no GitHub connection to call.");
  }

  private locateFile(taskId: string, file: string): LocatedReleaseFile {
    const located = releaseFileIn(this.options.tasks.get(taskId)?.worktreeDir, file);
    if ("refusal" in located) throw new ForgeError("refused", located.refusal);
    return located;
  }

  private releaseRoute(api: ForgeApi, rawPath: string, filename: string, forge?: Forge): ApiRoute {
    if (!api.releaseUpload || !api.upload) {
      throw new ForgeError(
        "refused",
        forge?.noRunsWords ?? "This host does not take a release file.",
      );
    }
    return api.releaseUpload(rawPath, filename);
  }

  /** A file replaced after it was checked is not sent. This runs before the request. */
  private fileUnchanged(located: LocatedReleaseFile): void {
    const stat = lstatSync(located.path, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size !== located.size) {
      throw new ForgeError("refused", FILE_CHANGED_BEFORE_SEND, true);
    }
  }

  /** Stream the file. The size is read again so a replaced file is not sent. */
  private async sendFile(
    api: ForgeApi,
    route: ApiRoute,
    located: LocatedReleaseFile,
  ): Promise<ForgeApiResponse> {
    if (!api.upload) throw new ForgeError("refused", "This host does not take a release file.");
    this.fileUnchanged(located);
    const source =
      located.size === 0
        ? Readable.from([])
        : createReadStream(located.path, { start: 0, end: located.size - 1 });
    // Bytes read for the upload are a crewmate request's progress at the
    // home's limit, whichever host takes them.
    const counted = progressCounter();
    const file: ReleaseUpload = {
      // pipeline carries a read error on to the upload.
      stream: pipeline(
        source,
        new PassThrough({
          transform(chunk, _encoding, done) {
            counted();
            done(null, chunk);
          },
        }),
        () => undefined,
      ),
      size: located.size,
      contentType: located.contentType,
      filename: located.filename,
    };
    try {
      return await api.upload(route, file);
    } finally {
      // The answer waits for the file itself to close, not only the stream it feeds.
      await Promise.all([closed(file.stream), closed(source)]);
    }
  }

  private async send(
    taskId: string,
    api: ForgeApi,
    method: Parameters<ForgeApi["call"]>[0],
    path: string,
    call: {
      body?: string;
      validationEffect?: string;
      host?: string;
      integrationCall?: boolean;
      /** A check's start or a click, which goes whatever is left (`HostCallShare.admit`). */
      kept?: boolean;
    } = {},
  ): Promise<ForgeApiResponse> {
    const { body, validationEffect, host = GITHUB_HOST, integrationCall, kept } = call;
    const answered = this.admit(taskId, api, { method, path }, kept);
    try {
      await this.beforeValidationWrite(taskId, validationEffect, host, method, path, body);
      try {
        return await api.call(method, path, body);
      } catch (caught) {
        if (
          !integrationCall ||
          isSignInForgeFailure(caught) ||
          (caught instanceof ForgeError && caught.beforeSend)
        )
          throw caught;
        throw new IntegrationOutcomeUnknown(messageOf(caught));
      }
    } finally {
      answered();
    }
  }

  private async beforeValidationWrite(
    taskId: string,
    request: string | undefined,
    host: string,
    method: ApiRoute["method"],
    path: string,
    body?: string,
  ): Promise<void> {
    if (!request) return;
    if (!this.options.beforeValidationWrite)
      throw new ForgeError(
        "refused",
        "Validation approval cannot be checked here; nothing was sent.",
      );
    if (method === "GET" || method === "HEAD")
      throw new ForgeError("refused", "A validation write approval cannot authorize a read.");
    try {
      await this.options.beforeValidationWrite(taskId, request, {
        host,
        method,
        path,
        ...(body === undefined
          ? {}
          : { bodyDigest: createHash("sha256").update(body).digest("hex") }),
      });
    } catch (caught) {
      // This is the host's preflight, before the API has been called, not an unknown network outcome.
      throw new ForgeError(
        "refused",
        caught instanceof Error
          ? caught.message
          : "Validation approval could not be checked; nothing was sent.",
      );
    }
  }

  /** Ask whether one call may go (`HostCalls`); its answer is called once the call has ended. */
  private admit(
    caller: string,
    api: ForgeApi,
    { method, path }: Pick<ApiRoute, "method" | "path">,
    kept = false,
  ): () => void {
    if (!api.calls || caller === LOOK_CALLS || caller.startsWith(PANEL_CALLS)) return () => {};
    return api.calls.admit({ caller, method, path, place: api.place, kept });
  }

  /** Run a call against the task's host; a failure is its answer, naming that host. */
  private answer(
    taskId: string,
    run: (target: Target) => Promise<string>,
    through?: "account" | { host: string },
    propagate: boolean | "transient" = false,
  ): Promise<string> {
    return this.answerWith(() => this.targetOf(taskId, through), run, propagate);
  }

  private async answerWith(
    targetOf: () => Target,
    run: (target: Target) => Promise<string>,
    propagate: boolean | "transient" = false,
  ): Promise<string> {
    let place = "GitHub";
    try {
      const target = targetOf();
      place = target.api.place;
      return await run(target);
    } catch (caught) {
      if (
        propagate === true ||
        (propagate === "transient" &&
          caught instanceof ForgeError &&
          caught.failure === "transient")
      )
        throw caught;
      if (caught instanceof ForgeError)
        return `Cannot call ${place} (${caught.failure}): ${caught.message}`;
      return `Cannot call ${place}: the request failed before ${place} answered.`;
    }
  }
}

/**
 * Destroy a release file's stream and wait until it has closed. A stream the
 * host refused before reading (a missing release, a refused sign-in) may still
 * have its open queued; the upload's answer is already decided, so a late open
 * error is dropped rather than left with no listener (INF-773, INF-777).
 */
function closed(stream: Readable): Promise<void> {
  stream.on("error", () => {});
  if (stream.closed) return Promise.resolve();
  return new Promise((resolve) => {
    stream.once("close", () => resolve());
    stream.destroy();
  });
}

/** The one check let the write go at once, as a shipping task's write to its own project. */
function isOwnProject(covered: ApiCover): covered is { goes: "own-project" } {
  return "goes" in covered && covered.goes === "own-project";
}

/** The integration a write through the captain's sign-in goes through, as the person names it. */
function integrationName(forge: Forge): string {
  const facts = changeHostOf(forge.kind);
  return facts.publicHostIsServerRow || (forge.host && forge.host !== facts.publicHost)
    ? INTEGRATION_KIND_NAMES[facts.serverIntegration]
    : INTEGRATION_KIND_NAMES[facts.kind];
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
