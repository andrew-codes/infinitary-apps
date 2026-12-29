import type { FmUsage } from "@shared/events";
import type { SessionEvent, SessionSpec, ThinkingLevel, WritingModel } from "../session/session";
import { canonicalClaudeModelId } from "./claudeModelCatalog";
import { claudeModelName } from "./claudeModels";
import { CLAUDE_MODEL_PROVIDER } from "./claudeQueryCore";
import { claudeReasoningCapabilities } from "./reasoning";

/** The model a rolling session asks its clients for, and the one that answers. */
export class ClaudeServedModel {
  /**
   * The model every attachment asks the client for: the spec's, else the
   * one a resumed session ran on before the client swapped it, else the
   * first one the client reported. Never what the client swapped in, so a
   * reattach or a resume does not keep a refusal fallback on its own.
   */
  private asked: string | undefined;
  /** The model the client last said answers, as Infinitary names it; what the session reports. */
  private answering: string | undefined;
  /** The model that wrote the newest reply of this client's. */
  private replyModel: string | undefined;

  /** `effort` is the level the attached client serves at, none without one. */
  constructor(
    private readonly spec: SessionSpec,
    private readonly effort: () => ThinkingLevel | "off" | undefined,
    private readonly emit: (event: SessionEvent) => void,
  ) {
    this.asked = spec.model?.id;
  }

  /** The model the next client is asked for. */
  get wanted(): string | undefined {
    return this.asked;
  }

  /** The model that answers, else the one asked for. */
  get current(): string | undefined {
    return this.answering ?? this.asked;
  }

  /** A session that named no model keeps the first one it learns. */
  want(id: string | undefined): void {
    this.asked ??= id;
  }

  /** A new client has written no reply yet. */
  clientStarted(): void {
    this.replyModel = undefined;
  }

  /** The client says `raw` writes the conversation's reply. */
  replying(raw: string): void {
    this.replyModel = this.named(raw);
  }

  writing(): WritingModel | undefined {
    const id = this.replyModel;
    if (!id) return undefined;
    const effort = this.effort();
    const caps = claudeReasoningCapabilities(id);
    // A rejected flag change leaves this connection at its last accepted effort. When
    // the answering model does not offer that level, the applied level is unknown.
    const modelEffort =
      caps.fixed === "default" && /^claude-haiku-4-5(?:-|$)/.test(id)
        ? "default"
        : effort && (effort === "off" || caps.levels.includes(effort))
          ? effort
          : undefined;
    return { model: claudeModelName(id) ?? id, ...(modelEffort ? { modelEffort } : {}) };
  }

  /**
   * A usage reading with the level the client runs its conversation at
   * (`writing`), where every model share in it is that conversation's
   * model: a subagent's own model may run at another level.
   */
  withEffort(usage: FmUsage): FmUsage {
    const effort = this.writing()?.modelEffort;
    const main = this.replyModel && canonicalClaudeModelId({ value: this.replyModel });
    if (!effort || !main || usage.models?.some((part) => part.model !== main)) return usage;
    return { ...usage, effort };
  }

  /**
   * The model the client answers on now, said to the owner when it is news:
   * its first report, and every change after it.
   */
  serve(raw: string, fallback?: { from: string; category?: string }): void {
    const id = this.named(raw);
    this.replyModel = id;
    if (!id || id === this.answering) return;
    this.answering = id;
    this.emit({
      type: "model_served",
      model: { provider: CLAUDE_MODEL_PROVIDER, id },
      ...(fallback
        ? {
            fallback: {
              from: { provider: CLAUDE_MODEL_PROVIDER, id: this.named(fallback.from) },
              ...(fallback.category ? { category: fallback.category } : {}),
            },
          }
        : {}),
    });
  }

  /**
   * A model the client reported, as Infinitary names it: the client's own
   * variant and snapshot marks (`[1m]`, a date) name the same model, and the
   * spec's model keeps the id the spec gave it.
   */
  private named(raw: string): string {
    const id = canonicalClaudeModelId({ value: raw });
    const spec = this.spec.model?.id;
    return spec && canonicalClaudeModelId({ value: spec }) === id ? spec : id;
  }
}
