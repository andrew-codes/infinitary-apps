import type { MergeRepairDeclaration } from "@shared/checkRepair";
import { describe, expect, it } from "vitest";
import { EXPORT, home, PARSER, REPO } from "../../../tests/helpers/ownBatchesHome";
import {
  candidateHead,
  declareMergeRepair,
  type LineageFacts,
  REPAIR_WHILE_BATCH_RUNS,
} from "./mergeAuthorization";

// Intent: the captain's checked fix "keep a batch's carried version approved until it lands".
// A rebuild declared while its batch's checks ran moved the approval off the version the batch
// carried, so the rest were combined again and a run that passed could not land. While a batch
// whose checks run carries a change's version, its repair waits until the batch lands or sends
// the change back, and the refusal says so.

const REBUILT = "9c8b7a6f5e4d3c2b1a0918273645f5e4d3c2b1a0";
const NEW_BASE = "3a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d";

/** A rebuild onto a newer base that leaves the approved change's one file as it was. */
const LINEAGE: LineageFacts = {
  known: true,
  toHeadHere: true,
  baseInTo: true,
  approvedPaths: ["src/parse.ts"],
  repairedPaths: ["src/parse.ts"],
};

function rebuildOf(
  from: string,
  impact: MergeRepairDeclaration["impact"] = "none",
): MergeRepairDeclaration {
  return {
    fromHead: from,
    toHead: REBUILT,
    newBase: NEW_BASE,
    impact,
    changedPaths: [],
    evidence: "range-diff shows the same change on the newer base",
    validation: "the parser's unit tests at the rebuilt version",
  };
}

function declare(at: ReturnType<typeof home>, taskId: string, impact?: "none" | "changed-work") {
  const from = at.tasks.get(taskId)?.delivery?.mergeAuthorization?.approvedHead ?? "";
  return declareMergeRepair(
    at.tasks,
    taskId,
    rebuildOf(from, impact),
    LINEAGE,
    50_000,
    at.repos.get(REPO)?.batch,
  );
}

const approvedHead = (at: ReturnType<typeof home>, taskId: string) => {
  const kept = at.tasks.get(taskId)?.delivery?.mergeAuthorization;
  return kept ? candidateHead(kept) : undefined;
};

describe("a repair of a version its running batch carries", () => {
  it("is refused, keeps the approval on the carried version and keeps the change in its batch", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id, EXPORT.id]);
    const version = at.record().open?.head;

    const answer = declare(at, PARSER.id);

    expect(answer).toEqual({ read: false, text: REPAIR_WHILE_BATCH_RUNS(PARSER.head, REBUILT) });
    expect(answer.text).toContain("until the batch lands or sends the change back");
    expect(approvedHead(at, PARSER.id)).toBe(PARSER.head);
    await at.pass();
    expect(at.members()).toEqual([PARSER.id, EXPORT.id]);
    expect(at.record().open?.head).toBe(version);
  });

  it("still ends the approval when the crewmate declares the work changed", async () => {
    const at = home();
    at.approve(PARSER);
    at.approve(EXPORT);
    await at.pass();

    const answer = declare(at, PARSER.id, "changed-work");

    expect(answer.read).toBe(true);
    expect(at.tasks.get(PARSER.id)?.delivery?.mergeAuthorization?.status).toBe("invalidated");
  });

  it("is accepted for a change still waiting in line, which no batch carries yet", async () => {
    const at = home();
    at.approve(PARSER);
    await at.pass();
    at.approve(EXPORT);
    expect(at.members()).toEqual([PARSER.id]);

    const answer = declare(at, EXPORT.id);

    expect(answer.read).toBe(true);
    expect(answer.text.startsWith("Repair accepted")).toBe(true);
    expect(approvedHead(at, EXPORT.id)).toBe(REBUILT);
  });
});
