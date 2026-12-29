import { z } from "zod";
import { feedLineSchema } from "../feed";
import type { PanelSummaryPart } from "../personal/contracts";

/**
 * What a collapsed panel says it holds (`rail.summarize`), checked like any input from a panel. The
 * window's rail and a phone's panel page read it here, so a part one takes the other takes too.
 */

/**
 * At most four parts, each at most 32 characters: the header is a rail wide
 * and leaves out whole each part that does not fit. Four holds the Tasks
 * panel's waiting, failed-start, working and idle counts (INF-9261).
 */
export const PANEL_SUMMARY_PARTS_MAX = 4;
export const PANEL_SUMMARY_TEXT_MAX = 32;
/** A line part's words: the header cuts them, and resting the pointer reads them whole. */
export const PANEL_SUMMARY_LINE_MAX = 500;

const summarySchema = z
  .array(
    z.union([
      z.strictObject({
        text: z.string().min(1).max(PANEL_SUMMARY_TEXT_MAX),
        strong: z.boolean().optional(),
        onRest: z.boolean().optional(),
      }),
      z.strictObject({ since: z.number().int().nonnegative() }),
      z.strictObject({
        line: z.string().min(1).max(PANEL_SUMMARY_LINE_MAX),
        lead: z.string().min(1).max(PANEL_SUMMARY_TEXT_MAX).optional(),
        tone: z.enum(["info", "ok", "warn", "danger", "you"]).optional(),
        feed: feedLineSchema.strict().optional(),
      }),
    ]),
  )
  .max(PANEL_SUMMARY_PARTS_MAX)
  .refine((parts) => parts.filter((part) => "line" in part).length <= 1)
  .nullable();

/** The parts a panel handed `rail.summarize`, or a refusal in the words its author reads. */
export function panelSummaryOf(parts: unknown): PanelSummaryPart[] | null {
  const parsed = summarySchema.safeParse(parts);
  if (!parsed.success) {
    throw new Error(
      `rail.summarize: at most ${PANEL_SUMMARY_PARTS_MAX} parts of at most ${PANEL_SUMMARY_TEXT_MAX} characters, one of them may be a line of at most ${PANEL_SUMMARY_LINE_MAX}, any may be an age ({ since: ms }), or null`,
    );
  }
  return parsed.data;
}
