import { CLAUDE_PROVIDER_ID } from "@shared/providers";

/**
 * Infinitary's shipped Claude catalog: what a Claude account serves until the
 * installed client's own catalog has been read, and again whenever that
 * read fails (docs/model-lists.md). Claude's client resolves aliases to the
 * current build, so the list names families rather than dated snapshots.
 *
 * It names the newest generation of every family the subscription serves,
 * and the live probe (claudeModelProbe.test.ts, docs/claude-model-probe.md)
 * holds it to that: a family whose newest generation is missing here fails
 * (Fable's absence was FI3-74), as does an id the client no longer serves
 * (Fable 5.1 replacing Fable 5 on Claude Code 2.1.278; Opus 5.5 replacing
 * Opus 5 on 2.1.280). It also names every Claude starter, since seeding
 * runs only over the models served: Opus 5.5 and Sonnet 5.5 stay here
 * beside Opus 5.6 and Sonnet 5.6 (Claude Code 2.1.356) while HELD_BACK keeps
 * them the high and medium starters. Earlier generations the client
 * re-lists are not named: they are reachable by name once the runtime read
 * has them, and never listed on their own.
 */
export const CLAUDE_MODELS: ReadonlyArray<{ id: string; name: string }> = [
  { id: "claude-fable-5-2", name: "Claude Fable 5.2" },
  // i18n-exempt: a model's own name
  { id: "claude-opus-5-6", name: "Claude Opus 5.6" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  // i18n-exempt: a model's own name
  { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
];

export function claudeModelName(id: string | undefined): string | undefined {
  return CLAUDE_MODELS.find((model) => model.id === id)?.name;
}

/** Availability contributed by a connected Claude account, each model by its name. */
export function claudeAvailableModels(): { provider: string; id: string; name: string }[] {
  return CLAUDE_MODELS.map((model) => ({
    provider: CLAUDE_PROVIDER_ID,
    id: model.id,
    name: model.name,
  }));
}
