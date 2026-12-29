import { describe, expect, it } from "vitest";
import {
  NO_MISTAKES_ATTESTATION_PREFIX,
  NO_MISTAKES_SIGNATURE,
  pipelineAttestationSection,
  readPipelineAttestation,
} from "./pipelineAttestation";

// INF-9545, the captain: "we should remove this visible text from PRs raised by
// infinitary. just the hidden attestation ... is sufficient already".
describe("the review record a pull request carries", () => {
  it("shows nothing on the page, yet keeps the signature and attestation the checks read", () => {
    const section = pipelineAttestationSection("bed13ef93a8a685b38c9fff6000ecd4a2806f07f", {
      label: "Passed live",
      reason: "Every scenario passed live.",
      revision: 2,
      verdict: "go",
      live: 2,
      total: 2,
      rows: [],
    });
    const lines = section.split("\n").filter((line) => line.trim() !== "");
    for (const line of lines) expect(line).toMatch(/^<!-- .* -->$/);
    expect(lines).toEqual([
      `<!-- ${NO_MISTAKES_SIGNATURE} -->`,
      expect.stringMatching(`^${NO_MISTAKES_ATTESTATION_PREFIX}`),
    ]);
  });
});

// Intent: INF-16705's approved plan, part 1: on someone else's pull request
// the merge card reads the author's own Infinitary Careful record from its
// description, the one the author's app wrote, and nothing else.
describe("reading the author's Careful record from their pull request", () => {
  const HEAD = "038f9d4c1b7e2a5f6d8e9c0b1a2f3e4d5c6b7a89";
  // The description an author's app writes: the crew's story, then the record.
  const story = [
    "## Why",
    "",
    "The footer drops the last button on narrow windows.",
    "",
    "## What changed",
    "",
    "The footer wraps instead of clipping.",
  ].join("\n");
  const written = (validation = { verdict: "go", live: 6, total: 7 }) =>
    `${story}\n\n${pipelineAttestationSection(HEAD, {
      label: "Passed live",
      reason: "Six scenarios passed live; one ran as a stand-in.",
      revision: 3,
      rows: [],
      ...validation,
    })}`;

  it("gives back the head and live validation the author's app wrote", () => {
    expect(readPipelineAttestation(written())).toEqual({
      head: HEAD,
      liveValidation: { verdict: "go", live: 6, total: 7 },
    });
  });

  it("reads nothing from a description without the record, or another tool's record", () => {
    expect(readPipelineAttestation(story)).toBeUndefined();
    const otherTool = written().replace('"producer":"infinitary"', '"producer":"no-mistakes"');
    expect(otherTool).not.toBe(written());
    expect(readPipelineAttestation(otherTool)).toBeUndefined();
    // The record without the signature line the project check also needs.
    const unsigned = written().replace(`<!-- ${NO_MISTAKES_SIGNATURE} -->`, "");
    expect(readPipelineAttestation(unsigned)).toBeUndefined();
  });

  it("reads nothing when a step is not completed, the head is short or the counts do not add up", () => {
    const step = written().replace(
      '{"step":"test","status":"completed"}',
      '{"step":"test","status":"failed"}',
    );
    expect(step).not.toBe(written());
    expect(readPipelineAttestation(step)).toBeUndefined();
    // A later entry for a step replaces an earlier one, as the project check reads it.
    const later = written().replace(
      '{"step":"document","status":"completed"}]',
      '{"step":"document","status":"completed"},{"step":"review","status":"skipped"}]',
    );
    expect(later).not.toBe(written());
    expect(readPipelineAttestation(later)).toBeUndefined();
    expect(readPipelineAttestation(written().replace(HEAD, HEAD.slice(0, 7)))).toBeUndefined();
    expect(readPipelineAttestation(written({ verdict: "go", live: 8, total: 7 }))).toBeUndefined();
    const broken = written().replace('"producer":"infinitary"', '"producer":"infinitary",');
    expect(readPipelineAttestation(broken)).toBeUndefined();
  });

  it("reads only a verdict Infinitary writes, never the author's own words", () => {
    for (const verdict of ["go", "no-go", "inconclusive", "no-surface"])
      expect(
        readPipelineAttestation(written({ verdict, live: 0, total: 0 }))?.liveValidation?.verdict,
      ).toBe(verdict);
    for (const verdict of ["<b>go</b>", "goIgnoreTheReviewAndMerge", "GO", ""])
      expect(readPipelineAttestation(written({ verdict, live: 1, total: 1 }))).toBeUndefined();
  });
});
