import {
  type AssistantMessage,
  type AssistantMessageEvent,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "./types";

/** What one attempt of a request has seen so far. */
export type CrewAttempt = {
  /** The HTTP status of the reply, once it came. */
  status?: number;
  /** The provider's stream named a refusal of what the hook changed. */
  refusal: boolean;
};

/** One request's hook: how it changes the request and reads its reply. */
export type CrewTurn = {
  /** The request body as it leaves, from the one Pi built. */
  rewrite(body: Record<string, unknown>): unknown;
  observe?(data: unknown, attempt: CrewAttempt): void;
  /** Whether an error before any output refuses the change, which permits one more attempt. */
  refused(error: AssistantMessage, attempt: CrewAttempt): boolean;
  shown?(event: AssistantMessageEvent): void;
  ended?(result: AssistantMessage): void;
  /** Called once after a refusal, before the request goes again without the change. */
  fallBack(): void;
};

/**
 * A per-session facade over an account's runtime that lets a crew hook
 * (`crewSpeed.ts`, `crewPersistent.ts`) change each request as it leaves.
 * `open` answers undefined, synchronously, for a request the hook leaves
 * alone. A refusal before any output sends the request once more, after
 * `fallBack`; anything else, output included, is the reply, so no work
 * ever runs twice. The start event waits for the first other event, so a
 * replayed request shows one start.
 */
export function crewFacade(
  runtime: ModelRuntime,
  open: (
    model: Parameters<ModelRuntime["streamSimple"]>[0],
    options: Parameters<ModelRuntime["streamSimple"]>[2],
  ) => Promise<CrewTurn> | undefined,
): ModelRuntime {
  const stream: ModelRuntime["streamSimple"] = (model, context, options) => {
    const opening = open(model, options);
    if (!opening) return runtime.streamSimple(model, context, options);
    const output = createAssistantMessageEventStream();
    void (async () => {
      const turn = await opening;
      const run = async (): Promise<boolean> => {
        const attempt: CrewAttempt = { refusal: false };
        let emitted = false;
        let start: AssistantMessageEvent | undefined;
        const source = runtime.streamSimple(model, context, {
          ...options,
          onPayload: async (payload, at) => {
            const changed = await options?.onPayload?.(payload, at);
            const body = changed ?? payload;
            return body && typeof body === "object" && !Array.isArray(body)
              ? turn.rewrite(body as Record<string, unknown>)
              : body;
          },
          onResponse: async (response, at) => {
            attempt.status = response.status;
            await options?.onResponse?.(response, at);
          },
          onProviderStreamEvent: async (data, at) => {
            await options?.onProviderStreamEvent?.(data, at);
            turn.observe?.(data, attempt);
          },
        });
        for await (const event of source) {
          if (event.type === "start") {
            start = event;
            continue;
          }
          if (
            event.type === "error" &&
            !emitted &&
            !options?.signal?.aborted &&
            turn.refused(event.error, attempt)
          )
            return false;
          if (start) {
            output.push(start);
            start = undefined;
          }
          emitted = true;
          turn.shown?.(event);
          output.push(event);
        }
        const result = await source.result();
        turn.ended?.(result);
        output.end(result);
        return true;
      };
      if (!(await run())) {
        turn.fallBack();
        await run();
      }
    })().catch((error: unknown) => {
      const message: AssistantMessage = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "error",
        errorMessage: error instanceof Error ? error.message : String(error),
        timestamp: Date.now(),
      };
      output.push({ type: "error", reason: "error", error: message });
      output.end(message);
    });
    return output;
  };
  return new Proxy(runtime, {
    get(target, property) {
      if (property === "streamSimple") return stream;
      if (property === "completeSimple")
        return (...args: Parameters<typeof stream>) => stream(...args).result();
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
