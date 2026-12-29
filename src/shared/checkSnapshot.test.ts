import { describe, expect, it } from "vitest";
import { BATCH_CHECK } from "./batches";
import { type CheckSnapshot, checkSnapshotState, checkSnapshotStateSaid } from "./checkSnapshot";
import { inLanguage } from "./i18n/current";
import { wordSaid } from "./i18n/said";

// Intent: a merge card's strip shows its checks' one state in the reader's
// language (INF-16965), while the crew keeps reading it in English: each state
// the checks can read names the same words both ways. The readings are the
// shapes this project's own pull requests read.
describe("the checks' one state as a fact", () => {
  const headSha = "c6e78e76da855688d62ea540d59e785140f4af3a";
  const linux = "Branch push · Code, build, affected tests and critical path (Linux)";
  const reading = (items: CheckSnapshot["items"], more: Partial<CheckSnapshot> = {}) => ({
    headSha,
    items,
    absenceDeclared: false,
    ...more,
  });
  const cases: [CheckSnapshot, string, string][] = [
    [
      reading([
        { name: "typecheck-lint-build", state: "success" },
        { name: linux, state: "failure" },
      ]),
      "failed",
      "fehlgeschlagen",
    ],
    [
      reading([{ name: linux, state: "success" }], { problem: "the host answered 502" }),
      "cannot read all checks",
      "nicht alle Überprüfungen lesbar",
    ],
    [reading([], { absenceDeclared: true }), "no checks", "keine Überprüfungen"],
    [reading([]), "none reported", "keine gemeldet"],
    [reading([], { complete: false }), "reading incomplete", "unvollständig gelesen"],
    [reading([{ name: linux, state: "skipped" }]), "skipped", "übersprungen"],
    [reading([{ name: linux, state: "success" }]), "passed", "erfolgreich"],
    [
      reading([
        { name: linux, state: "success" },
        { name: BATCH_CHECK, state: "pending" },
      ]),
      "waiting for its batch",
      "wartet auf sein Bündel",
    ],
    [reading([{ name: linux, state: "pending" }]), "running", "laufend"],
    [
      reading([{ name: linux, state: "pending", queued: true }]),
      "waiting in its CI's queue",
      "wartet in der Warteschlange seiner CI",
    ],
    [
      reading([{ name: linux, state: "success" }], { complete: false }),
      "reading incomplete",
      "unvollständig gelesen",
    ],
    [
      reading([{ name: linux, state: "neutral", manual: true, expected: true }]),
      "required, not reported",
      "erforderlich, nicht gemeldet",
    ],
    [
      reading([{ name: "Selected app journeys (Mac)", state: "neutral", manual: true }]),
      "waiting to be started",
      "wartet auf Start",
    ],
  ];

  it.each(cases)("words a reading the crew reads as %#: %s", (snapshot, english, german) => {
    expect(checkSnapshotState(snapshot)).toBe(english);
    expect(inLanguage("en", () => wordSaid(checkSnapshotStateSaid(snapshot)))).toBe(english);
    expect(inLanguage("de", () => wordSaid(checkSnapshotStateSaid(snapshot)))).toBe(german);
  });
});
