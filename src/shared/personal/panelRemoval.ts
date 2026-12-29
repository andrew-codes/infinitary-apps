import { z } from "zod";
import { personalIdSchema } from "./manifest";

export const removablePanelSourceSchema = z.enum(["yours", "installed"]);
export const offPanelSchema = z.object({
  id: personalIdSchema,
  identity: z.string().max(128),
  title: z.string(),
  by: z.string().nullable(),
  source: removablePanelSourceSchema,
  sharedData: z.literal(true).optional(),
  /**
   * An added panel the organization's policy keeps from serving, since it no
   * longer allows the place it came from (`allowedInstallSources`): listed
   * with Remove whether or not your panels are on.
   */
  blocked: z.literal(true).optional(),
  /**
   * An added panel withdrawn from the public list as harmful, which serves
   * nothing until its owner turns it back on: listed as a blocked one is.
   */
  stopped: z.literal(true).optional(),
  /**
   * A panel from a project's own folder (docs/project-files.md, "Panels"),
   * by its project's name: listed without Remove, since it leaves with its
   * folder or its switch in Settings, Panels.
   */
  project: z.string().max(100).optional(),
});

export type OffPanel = z.infer<typeof offPanelSchema>;
export function sameOffPanel(a: OffPanel, b: OffPanel): boolean {
  return (
    a.id === b.id &&
    a.source === b.source &&
    a.identity === b.identity &&
    a.title === b.title &&
    a.by === b.by &&
    a.sharedData === b.sharedData &&
    a.blocked === b.blocked &&
    a.stopped === b.stopped &&
    a.project === b.project
  );
}

export type RemovablePanelSource = z.infer<typeof removablePanelSourceSchema>;

/**
 * What removing one of the captain's panels answered (`inf:plugins:remove`,
 * src/core/personal/panelRemoval.ts): removed, or why not. `unknown` is a
 * panel the core does not serve now, `runbook` one that leaves with its
 * runbook, and `building` one a crewmate's live turn is building, named by
 * its task.
 */
export const panelRemoveAnswerSchema = z.discriminatedUnion("removed", [
  z.object({
    removed: z.literal(true),
    title: z.string(),
    /** A panel of the workspace left it in one commit its history keeps. */
    committed: z.boolean(),
    keptSharedState: z.literal(true).optional(),
  }),
  z.discriminatedUnion("why", [
    z.object({ removed: z.literal(false), why: z.literal("unknown") }),
    z.object({ removed: z.literal(false), why: z.literal("runbook") }),
    z.object({
      removed: z.literal(false),
      why: z.literal("building"),
      title: z.string(),
      task: z.object({
        id: z.string(),
        key: z.string().optional(),
        title: z.string().optional(),
      }),
    }),
  ]),
]);

export type PanelRemoveAnswer = z.infer<typeof panelRemoveAnswerSchema>;
