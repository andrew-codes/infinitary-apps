import { Type } from "typebox";
import { type SecretAskAnswer, type SecretAskInput, secretAskHowProblem } from "../secrets/asks";
import { SECRET_GIVE_COMMAND_WORDS } from "../secrets/commandWords";
import { type SecretGiveCommand, type SecretGiveRequest, validSecretGive } from "../secrets/give";
import { boundTool } from "../session/tools";

/**
 * The first mate's ask to keep a secret (docs/secrets.md, "Asking to keep a
 * secret"): the same ask a crewmate makes with `infinitary-secrets-axi ask`.
 * The first mate names each secret and why, never a value; Infinitary raises
 * its own card with a masked field per secret, and the first mate hears
 * once, as a wake, the references kept or that the captain did not keep them.
 */

export const ASK_SECRET_TOOL_NAME = "ask_secret";

export const ASK_SECRET_TOOL_DESCRIPTION =
  "Ask the captain to keep a key, token or password in Secrets: name each short (place only tells two of one name apart) or a reference to replace, and why; never a value. Give how when the captain must make or find it. The app raises its masked card; emit none. You hear once what was kept; cancel withdraws. Never ask for one in another tool: a crewmate moves it (bring-secrets skill).";

export const GIVE_SECRET_TOOL_NAME = "give_secret";

export const GIVE_SECRET_TOOL_DESCRIPTION =
  "Give a kept secret, by reference, to what uses it; never ask the captain to paste one. A connection that runs a program (an MCP server): connection and the variable it reads; runs adds it too. Any other key field: place, and its name, field and with; place list says what each takes. The app checks first, then raises its one card; emit none. You hear once how it ended; cancel withdraws.";

/** What the first mate's ask and give reach: the Secrets owner's, for the first mate. */
export type SecretAskReach = Partial<Pick<SecretGiveCommand, "give" | "cancelGive">> & {
  restartLocked?: () => boolean;
  ask: (input: SecretAskInput) => Promise<SecretAskAnswer>;
  cancel: (id: string) => boolean;
  /** The card a waiting give stands on. */
  giveCard?: (id: string) => string | undefined;
};

/** `raised` hears the ask's or give's id when it waits for the captain, so the turn counts its card. */
export function createSecretTools(
  reach: SecretAskReach,
  raised?: (id: string, tool: typeof ASK_SECRET_TOOL_NAME | typeof GIVE_SECRET_TOOL_NAME) => void,
) {
  const { give, cancelGive } = reach;
  return [
    boundTool({
      name: ASK_SECRET_TOOL_NAME,
      label: "Ask to keep a secret",
      description: ASK_SECRET_TOOL_DESCRIPTION,
      parameters: Type.Object({
        id: Type.String({ minLength: 1, maxLength: 64 }),
        reason: Type.Optional(Type.String()),
        secrets: Type.Optional(
          Type.Array(
            Type.Object({
              name: Type.Optional(Type.String()),
              place: Type.Optional(Type.String()),
              replace: Type.Optional(Type.String()),
            }),
          ),
        ),
        how: Type.Optional(
          Type.String({
            description:
              "How to get it, an HTML fragment: <ol> steps, <code> names, <table>, <details>. No script, style or field; each link a full https:// address shown as its text.",
          }),
        ),
        cancel: Type.Optional(Type.Boolean()),
      }),
      run: async (params) => {
        if (params.cancel === true) {
          const cancelled = reach.cancel(params.id);
          return { text: JSON.stringify({ ask: params.id, cancelled }) };
        }
        const secrets = (params.secrets ?? []).map((secret) => ({
          ...(secret.name !== undefined ? { name: secret.name } : {}),
          ...(secret.place !== undefined ? { place: secret.place } : {}),
          ...(secret.replace !== undefined ? { replace: secret.replace } : {}),
        }));
        const input: SecretAskInput = {
          id: params.id,
          reason: params.reason ?? "",
          secrets,
          ...(params.how !== undefined ? { how: params.how } : {}),
        };
        const problem = secretAskHowProblem(input);
        if (problem) return { text: `Refused: nothing was asked. ${problem}` };
        const answer = await reach.ask(input).catch(() => undefined);
        if (!answer)
          return {
            text: "Refused: give an id, a reason and at least one secret, each by name (and place) or by replace with a kept reference, each once.",
          };
        if (answer.state === "waiting") raised?.(answer.ask, ASK_SECRET_TOOL_NAME);
        return { text: JSON.stringify(answer) };
      },
    }),
    ...(give && cancelGive ? [giveTool(give, cancelGive, raised)] : []),
  ];
}

/** What was named of these, so a mix of the two shapes is refused rather than half read. */
function named<K extends string>(params: Partial<Record<K, unknown>>, keys: readonly K[]) {
  return Object.fromEntries(
    keys.flatMap((key) => (params[key] === undefined ? [] : [[key, params[key]]])),
  );
}

function giveTool(
  give: SecretGiveCommand["give"],
  cancelGive: SecretGiveCommand["cancelGive"],
  raised?: (id: string, tool: typeof GIVE_SECRET_TOOL_NAME) => void,
) {
  return boundTool({
    name: GIVE_SECRET_TOOL_NAME,
    label: "Give a kept secret",
    description: GIVE_SECRET_TOOL_DESCRIPTION,
    parameters: Type.Object({
      id: Type.String({ minLength: 1, maxLength: 64 }),
      reason: Type.Optional(Type.String()),
      secret: Type.Optional(Type.String()),
      connection: Type.Optional(Type.String()),
      variable: Type.Optional(Type.String()),
      runs: Type.Optional(Type.String()),
      place: Type.Optional(Type.String()),
      name: Type.Optional(Type.String()),
      field: Type.Optional(Type.String()),
      with: Type.Optional(Type.Unsafe<Record<string, string>>({ type: "object" })),
      cancel: Type.Optional(Type.Boolean()),
    }),
    run: async (params) => {
      if (params.cancel === true)
        return {
          text: JSON.stringify({ give: params.id, cancelled: await cancelGive(params.id) }),
        };
      const input = {
        id: params.id,
        reason: params.reason,
        secret: params.secret,
        to: named(params, ["connection", "variable", "runs", "place", "name", "field", "with"]),
      } as SecretGiveRequest;
      if (!validSecretGive(input))
        return {
          text: "Refused: nothing was asked. Give an id, a reason, the kept secret's reference, and either connection and variable or place.",
        };
      const answer = await give(input).catch(() => undefined);
      if (!answer) return { text: "Refused: Secrets cannot answer now, so nothing was asked." };
      if (answer.state !== "waiting") return { text: JSON.stringify(answer) };
      raised?.(answer.give, GIVE_SECRET_TOOL_NAME);
      return {
        text: JSON.stringify({ ...answer, help: SECRET_GIVE_COMMAND_WORDS.waitingFirstMate }),
      };
    },
  });
}
