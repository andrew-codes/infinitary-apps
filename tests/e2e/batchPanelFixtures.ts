import type { Page } from "@playwright/test";
import real from "../fixtures/batches/batch-checks-3211.json" with { type: "json" };
import type { StubCheckRun } from "./githubStubTypes";

/**
 * Shared by the Batches panel's journey files. Each spec keeps the launch its
 * own journeys start from, so an edit to one launch runs only that spec.
 */

export const PANEL = "batches-panel";
export const REPO = "repo-meterlab";
export const HEAD = "9f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6";
export const BRANCH = "infinitary-batch/7c41";

export const CHANGES = {
  parser: "fix(parser): read dates with a time zone",
  export: "feat(export): add a CSV export",
  legend: "fix(chart): keep the legend inside the chart",
  axis: "fix(chart): label the time axis in local time",
} as const;

export const RUNNING = [{ name: "unit-tests", status: "in_progress", conclusion: null }];

/** Batch #3211's real red checks: 2 failed, the first two minutes before the other, and 61 cancelled. */
export const REAL_FAILED: readonly string[] = real.failed;
export const REAL_CANCELLED: readonly string[] = real.cancelled;
export const REAL_RED: StubCheckRun[] = [
  ...REAL_FAILED.map((name, at) => ({
    name,
    status: "completed",
    conclusion: "failure",
    started_at: "2026-12-27T20:00:00Z",
    completed_at: `2026-12-27T20:1${at * 2}:00Z`,
  })),
  ...REAL_CANCELLED.map((name) => ({ name, status: "completed", conclusion: "cancelled" })),
];

/** The panel on its rail. */
export function batchesPanel(page: Page) {
  return page.locator(`[data-side-panel="${PANEL}"]`);
}
