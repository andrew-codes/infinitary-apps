import type { SignInKind } from "@shared/forgeKinds";
import type { ForgeSignInState } from "@shared/forges";
import { INTEGRATION_KIND_NAMES, INTEGRATIONS_SIGN_IN_HOST } from "@shared/integrations";
import { z } from "zod";
import type { GithubReadInput, GithubWriteInput } from "../../forge";
import { type ApiDialect, apiDialectAt } from "../../forge/api";
import { forgeSignInKey } from "../../forge/signIns";
import { ANSWER_CHANGED, answerChangedEvent, lookAtAnswer } from "../answerWatch";
import type { IntegrationActionSpec, IntegrationBinding } from "../binding";
import { forgeScope } from "../scopes";
import { forgeWatchAnswer, forgeWatchFilters, forgeWatchRead } from "./forgeWatch";
import { GITHUB_RELEASE_EVENTS, lookForReleases, RELEASE_PUBLISHED } from "./githubReleases";
import { GITHUB_RUN_EVENTS, lookForRuns, type MovedRepositories } from "./githubRuns";

/**
 * GitHub as an integration (docs/integrations.md, "GitHub"): the app's own
 * github.com sign-in, made and kept by the forge (`ForgeSignIns`,
 * `docs/forge.md`), seen through the integrations seam. Its actions are
 * the gateway's two calls through that sign-in, behind the integration's
 * per-action approval owner. Project delivery keeps the forge's rules.
 */

export const GITHUB_ID = "github";

/**
 * The gateway's calls through one connection's sign-in, whoever asks: the
 * host's first account's (`"account"`, or no `signIn`), or the account a
 * row holds, by its sign-in key (`@shared/forgeAccounts`).
 */
export type GithubIntegrationGateway = {
  /** A task's read or write, through the connection's sign-in whatever its project is. */
  read: (
    taskId: string,
    input: GithubReadInput,
    through: "account" | { host: string },
    /** The captain's click on its approval card sends it. */
    clicked?: boolean,
  ) => Promise<string>;
  write: (
    taskId: string,
    input: GithubWriteInput,
    through: "account" | { host: string },
    /** The captain's click on its approval card sends it. */
    clicked?: boolean,
  ) => Promise<string>;
  /**
   * The github_read or github_write call that makes a task's call at once, or
   * why no host could take its path, which answers it in place of an approval card
   * (`IntegrationBinding.insteadOfAsking`); without it every such call asks.
   */
  ownCall?: (
    taskId: string,
    input: GithubReadInput | GithubWriteInput,
    through: "account" | { host: string },
  ) => Promise<string | undefined>;
  /** The first mate's read: it has no task, so its calls count as the seat's own. */
  readAsSeat: (input: GithubReadInput, signIn?: string, clicked?: boolean) => Promise<string>;
  /**
   * The first mate's change, once the integration's approval let it run
   * (INF-1108): its calls count as the seat's own, under the same guards.
   */
  writeAsSeat: (input: GithubWriteInput, signIn?: string, clicked?: boolean) => Promise<string>;
  /**
   * A panel's read and change (docs/integrations.md, "Panels"): a panel is
   * no task and no seat, so its calls take no share of the calls left. Without them a
   * panel's call is refused.
   */
  readAsPanel?: (panel: string, input: GithubReadInput, signIn?: string) => Promise<string>;
  writeAsPanel?: (panel: string, input: GithubWriteInput, signIn?: string) => Promise<string>;
  /**
   * An Automation rule's timed look through the forge sign-in
   * (`readForLook`), at GitHub's events or a watch's read on any forge,
   * which throws when it cannot read; without it the binding tells no events.
   */
  readForLook?: (input: GithubReadInput, signIn?: string) => Promise<string>;
};

export type GithubIntegrationOptions = {
  /** The forge's sign-ins, each named by its key (`@shared/forgeAccounts`). */
  signIns: {
    stateOf: (key: string) => ForgeSignInState | undefined;
    loginOf: (key: string) => string | null;
    checkNow: (key: string) => Promise<void>;
    signOut: (key: string) => void;
    /** Whether the sign-in's file is here, without reading its token. */
    present?: (key: string) => boolean;
    /** Every sign-in on a host, by its key; absent, the host holds one under its own name. */
    accounts?: (host: string) => readonly { key: string }[];
  };
  gateway: GithubIntegrationGateway;
  now?: () => number;
};

const pathSchema = z.string().min(1).max(2048);

// i18n-exempt: served to the model in the action's description
const NAME_FIELDS =
  "For any list, or a long record such as a pull request, name fields, so only the facts you need come back.";

const ACTIONS: readonly IntegrationActionSpec[] = [
  {
    name: "read",
    label: "Read from GitHub",
    effect: "reads",
    description:
      "GET or HEAD one path of GitHub's REST API through the captain's GitHub sign-in, such as /user/repos?sort=updated&per_page=100 or /search/issues?q=...; it reaches whatever that sign-in may read. JSON only, no GraphQL; the answer's nextPath reads the next page.",
    input: z.strictObject({
      path: pathSchema,
      method: z.enum(["GET", "HEAD"]).optional(),
      fields: z
        .array(z.string())
        .optional()
        .describe(
          "Keep only these fields of a successful answer's body, as dot paths such as state, jobs.name or user.login; a list keeps them in each item.",
        ),
    }),
  },
  {
    name: "write",
    label: "Change something on GitHub",
    effect: "changes",
    description:
      "POST, PATCH, PUT or DELETE one path through the captain's GitHub sign-in; body is JSON text. The integration approval rule decides when it runs. Merges and default-branch moves are refused; they use the merge card.",
    input: z.strictObject({
      method: z.enum(["POST", "PATCH", "PUT", "DELETE"]),
      path: pathSchema,
      body: z
        .string()
        .max(256 * 1024)
        .optional(),
    }),
  },
];

/**
 * Each kind's own REST API in the actions' words, and whether its runs are
 * the events an Automation rule looks at: GitHub's runs API, which GitLab's
 * pipelines are not, nor Bitbucket's (`docs/integrations.md`, "Bitbucket").
 * A Bitbucket Data Center server speaks its own API, whose paths start with
 * `/rest/` after the server's address.
 */
const KIND_API: Record<
  ApiDialect,
  {
    description: (action: IntegrationActionSpec, label: string) => string;
    runEvents: boolean;
  } | null
> = {
  github: {
    description: (action, label) => action.description.replaceAll("GitHub", label),
    runEvents: true,
  },
  gitlab: {
    description: (action) =>
      restDescription(action, "GitLab", "/api/v4", "/projects?membership=true"),
    runEvents: false,
  },
  bitbucket: {
    description: (action) =>
      // i18n-exempt: the product's name
      restDescription(action, "Bitbucket Cloud", "/2.0", "/repositories/{workspace}?role=member"),
    runEvents: false,
  },
  "bitbucket-data-center": {
    description: (action) =>
      restDescription(
        action,
        // i18n-exempt: the product's name
        "Bitbucket Data Center",
        // i18n-exempt: served to the model in the action's description
        "the server's address, starting with /rest/",
        "/rest/api/latest/repos?permission=REPO_WRITE",
        "/rest/api/latest/dashboard/pull-requests",
      ),
    runEvents: false,
  },
};

function restDescription(
  action: IntegrationActionSpec,
  name: string,
  after: string,
  example: string,
  another = "/user",
): string {
  return action.name === "read"
    ? `GET or HEAD one relative ${name} REST API path (the part after ${after}), such as ${example} or ${another}. JSON only; nextPath reads the next page.`
    : `POST, PATCH, PUT or DELETE one relative ${name} REST API path, with body as JSON text. The integration approval rule decides when it runs. Merges and default-branch moves require the merge card.`;
}

/**
 * A read's description tells the model to name fields. A saved yes binds the
 * description's text, so the text from before reads took fields stays as
 * `earlier`, or an Always allow kept then would ask again.
 */
function describedAction(
  action: IntegrationActionSpec,
  description: string,
): Pick<IntegrationActionSpec, "description" | "earlier"> {
  return action.name === "read"
    ? { description: `${description} ${NAME_FIELDS}`, earlier: description }
    : { description };
}

/**
 * The connection id of the sign-in `key` on `host`: the first account keeps
 * the kind's fixed `id`, each further one adds its key's own id.
 */
export function accountConnectionId(id: string, host: string, key: string): string {
  return key === host ? id : `${id}-${key.slice(host.length + 1)}`;
}

export function githubIntegration(
  options: GithubIntegrationOptions,
  target: {
    host: string;
    id: string;
    name: string;
    label: string;
    kind: SignInKind;
    /** The one sign-in this binding serves, by its key; absent, every account on the host. */
    key?: string;
  } = {
    host: INTEGRATIONS_SIGN_IN_HOST,
    id: GITHUB_ID,
    name: INTEGRATION_KIND_NAMES.github,
    label: "GitHub",
    kind: "github",
  },
): IntegrationBinding {
  const { host, id, name, label, kind } = target;
  // A server running another product than the kind's public host (Bitbucket
  // Data Center) speaks its own REST API.
  const dialect = apiDialectAt(kind, host) ?? kind;
  const api = KIND_API[dialect];
  // Allow for this task covers adds and changes in one repository or project; removals and the project itself ask apart.
  const scope = api ? forgeScope(dialect) : undefined;
  const actions =
    api && scope
      ? ACTIONS.map((action) => ({
          ...action,
          scope,
          label: action.label.replaceAll("GitHub", label),
          ...describedAction(action, api.description(action, label)),
        }))
      : [];
  const readForLook = api?.runEvents ? options.gateway.readForLook : undefined;
  // Every forge with an API can be watched through the host's own read
  // (docs/integrations.md, "A watch"); Bitbucket counts every read against
  // its hourly allowance, so its watches look every five minutes.
  const watchRead = api ? options.gateway.readForLook : undefined;
  const watch = watchRead
    ? answerChangedEvent({
        every: dialect === "bitbucket" || dialect === "bitbucket-data-center" ? 5 : 1,
        // i18n-exempt: served to the first mate in English
        reads: `path is one GET path of ${label}'s REST API, as the read action takes it; fields names the dot paths each answer keeps, comma-separated, such as number,title,state.`,
        filters: forgeWatchFilters,
        read: forgeWatchRead,
      })
    : undefined;
  const moved = new Map<string, MovedRepositories>();
  // Each account on the host is a connection of its own (docs/integrations.md,
  // "Several accounts"): the first keeps the kind's fixed id, each further
  // one that id and its key's own id.
  const keys = (): string[] =>
    target.key
      ? [target.key]
      : (options.signIns.accounts?.(host).map((account) => account.key) ?? [host]);
  const idOf = (key: string): string => (target.key ? id : accountConnectionId(id, host, key));
  const keyOf = (connection: string): string => {
    const key = keys().find((each) => idOf(each) === connection);
    if (key) return key;
    // A call by the fixed id while its account is gone reaches nothing: it never picks another.
    if (connection === id) return target.key ?? host;
    throw new Error("This account is no longer signed in.");
  };
  // The host's first account keeps the calls it made before several accounts.
  const through = (key: string): "account" | { host: string } =>
    key === host && !target.key ? "account" : { host: key };
  const signIn = (key: string): string | undefined =>
    key === host && !target.key ? undefined : key;
  return {
    kind: "github",
    identity: { id, name, several: true },
    connections: () =>
      keys().flatMap((key) => {
        const health = options.signIns.stateOf(key);
        if (health === undefined) return [];
        return [
          {
            id: idOf(key),
            forgeSignIn: forgeSignInKey(key),
            account: options.signIns.loginOf(key),
            health,
            actions,
            ...(readForLook || watch
              ? {
                  events: [
                    ...(readForLook ? [...GITHUB_RUN_EVENTS, ...GITHUB_RELEASE_EVENTS] : []),
                    ...(watch ? [watch] : []),
                  ],
                }
              : {}),
          },
        ];
      }),
    ...(watchRead
      ? {
          look: async (
            connection: string,
            event: string,
            cursor: string | null,
            filter?: Record<string, string>,
          ) => {
            const now = (options.now ?? Date.now)();
            const key = keyOf(connection);
            if (event === ANSWER_CHANGED) {
              const read = forgeWatchRead(filter);
              if (typeof read === "string") throw new Error(read);
              const answer = forgeWatchAnswer(
                await watchRead({ path: read.input.path, ...read.fields }, signIn(key)),
                label,
                now,
              );
              return { ...lookAtAnswer(answer.text, cursor, filter), reading: answer.reading };
            }
            if (!readForLook) throw new Error(`${label} tells no event "${event}".`);
            const read = (input: GithubReadInput) => readForLook(input, signIn(key));
            const seen = moved.get(key) ?? new Map();
            moved.set(key, seen);
            return event === RELEASE_PUBLISHED
              ? lookForReleases(read, cursor, filter, now, seen)
              : lookForRuns(read, event, cursor, filter, now, seen);
          },
        }
      : {}),
    ...(options.signIns.present
      ? { saved: () => keys().some((key) => options.signIns.present?.(key) ?? false) }
      : {}),
    check: (connection) => options.signIns.checkNow(keyOf(connection)),
    remove: (connection) => options.signIns.signOut(keyOf(connection)),
    hearsClicks: true,
    insteadOfAsking: async (connection, _action, input, taskId) =>
      options.gateway.ownCall?.(
        taskId,
        input as GithubReadInput | GithubWriteInput,
        through(keyOf(connection)),
      ),
    call: async (connection, action, input, caller) => {
      if (!api) throw new Error(`${label} offers no actions yet.`);
      const key = keyOf(connection);
      if (caller.kind === "panel") {
        const { readAsPanel, writeAsPanel } = options.gateway;
        if (!readAsPanel || !writeAsPanel) throw new Error("panels cannot reach GitHub here.");
        return {
          text:
            action === "read"
              ? await readAsPanel(caller.panel.key, input as GithubReadInput, signIn(key))
              : await writeAsPanel(caller.panel.key, input as GithubWriteInput, signIn(key)),
        };
      }
      if (action === "read") {
        const read = input as GithubReadInput;
        return {
          text:
            caller.kind === "task"
              ? await options.gateway.read(caller.taskId, read, through(key), caller.clicked)
              : await options.gateway.readAsSeat(read, signIn(key), caller.clicked),
        };
      }
      return {
        text:
          caller.kind === "task"
            ? await options.gateway.write(
                caller.taskId,
                input as GithubWriteInput,
                through(key),
                caller.clicked,
              )
            : await options.gateway.writeAsSeat(
                input as GithubWriteInput,
                signIn(key),
                caller.clicked,
              ),
      };
    },
  };
}
