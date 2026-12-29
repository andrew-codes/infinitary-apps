// Written by `node scripts/migration-order.ts --write` from src/core/storage/migration-steps/. Never edit it by hand.
import type { Migration } from "./migration";
import { migration as cardRowEndingsStep } from "./migration-steps/card-row-endings";
import { migration as cardLinkUnlimitedStep } from "./migration-steps/card-link-unlimited";
import { migration as usageEffortStep } from "./migration-steps/usage-effort";
import { migration as taskMarkersStep } from "./migration-steps/task-markers";
import { migration as projectBatchAsksStep } from "./migration-steps/project-batch-asks";
import { migration as taskStayStateStep } from "./migration-steps/task-stay-state";
import { migration as cardAppNoteStep } from "./migration-steps/card-app-note";
import { migration as pluginListingStep } from "./migration-steps/plugin-listing";
import { migration as repoMergeNotesStep } from "./migration-steps/repo-merge-notes";
import { migration as pluginListingStateStep } from "./migration-steps/plugin-listing-state";
import { migration as heartbeatAnswersStep } from "./migration-steps/heartbeat-answers";
import { migration as taskSearchIndexStep } from "./migration-steps/task-search-index";
import { migration as placeQuestionsStep } from "./migration-steps/place-questions";
import { migration as projectRunsInStep } from "./migration-steps/project-runs-in";
import { migration as cardLinkPreviewStep } from "./migration-steps/card-link-preview";

export const MIGRATION_STEPS: readonly Migration[] = [
  cardRowEndingsStep,
  cardLinkUnlimitedStep,
  usageEffortStep,
  taskMarkersStep,
  projectBatchAsksStep,
  taskStayStateStep,
  cardAppNoteStep,
  pluginListingStep,
  repoMergeNotesStep,
  pluginListingStateStep,
  heartbeatAnswersStep,
  taskSearchIndexStep,
  placeQuestionsStep,
  projectRunsInStep,
  cardLinkPreviewStep,
];
