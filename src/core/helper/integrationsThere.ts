import { HOME } from "@shared/deviceNames";
import { workRequests } from "@shared/work";
import type { TaskIntegrations } from "../integrations";

const integrationAnswerSchema = workRequests["inf:work:use-integration"].response;
type IntegrationWireAnswer = ReturnType<typeof integrationAnswerSchema.parse>;

/** Why a change of a waiting call never went to an older home. */
export const CALL_REPLACES_REFUSAL =
  // i18n-exempt: served to the crewmate as a tool answer
  "Refused: the home app is too old to change a waiting call, so nothing was kept or run. Update Infinitary on the home computer, or leave the call as it is.";

/** What a computer that runs work asks its home for the integrations command, by work request. */
export type AskHomeForIntegrations = (
  channel: "inf:work:integrations" | "inf:work:use-integration" | "inf:work:ask-integrations-ahead",
  input: object,
  signal?: AbortSignal,
) => Promise<unknown>;

/**
 * The integrations a task's command reaches on a computer that runs work
 * (docs/integrations.md, "On a computer that runs work"): each list and show
 * is asked of the home (`inf:work:integrations`), and each call too
 * (`inf:work:use-integration`). The home answers it with its own integrations
 * and sign-ins under the task's rules, and keeps the answer, so one asked
 * again after a drop is answered once. Nothing of a sign-in is here. The
 * command's `signal` ends a wait it could no longer answer: one never sent
 * then is not sent when the home returns.
 */
export function integrationsAskedOfHome(
  ask: AskHomeForIntegrations,
  homeAsksAhead: () => boolean = () => false,
  homeReplaces: () => boolean = () => false,
): TaskIntegrations {
  const asked = async (
    channel:
      | "inf:work:integrations"
      | "inf:work:use-integration"
      | "inf:work:ask-integrations-ahead",
    input: object,
    signal?: AbortSignal,
  ): Promise<IntegrationWireAnswer> =>
    integrationAnswerSchema.parse(await ask(channel, input, signal));
  const words = (answer: IntegrationWireAnswer) => ({
    text: answer.text ?? `${HOME.The} answered nothing.`,
    ...(answer.refused ? { refused: answer.refused } : {}),
  });
  return {
    list: async (signal) => {
      const answer = await asked("inf:work:integrations", {}, signal);
      const rows = answer.data?.integrations;
      if (!Array.isArray(rows)) throw new Error(words(answer).text);
      return rows as Record<string, unknown>[];
    },
    show: async (name, signal) => {
      const answer = await asked("inf:work:integrations", { name }, signal);
      return answer.data ?? words(answer);
    },
    // A change of a waiting call is asked only of a home that reads `replaces`
    // (`integration-call-replaces.md`): an older one would keep both versions.
    call: async (name, action, input, signal, reason, replaces) => {
      if (replaces !== undefined && !homeReplaces())
        return { text: CALL_REPLACES_REFUSAL, refused: "refused" };
      return words(
        await asked(
          "inf:work:use-integration",
          {
            name,
            action,
            input,
            ...(reason !== undefined ? { reason } : {}),
            ...(replaces !== undefined ? { replaces } : {}),
          },
          signal,
        ),
      );
    },
    // Asked only of a home that keeps rows asked ahead (`integrations-ask-ahead.md`).
    ahead: async (rows, signal) => {
      if (!homeAsksAhead())
        return {
          text: `Refused: ${HOME.the} runs an older Infinitary that cannot ask ahead. Call each action when it is needed; nothing was kept.`,
          refused: "refused",
        };
      const answer = await asked("inf:work:ask-integrations-ahead", { rows }, signal);
      return { ...words(answer), ...(answer.data ? { data: answer.data } : {}) };
    },
  };
}
