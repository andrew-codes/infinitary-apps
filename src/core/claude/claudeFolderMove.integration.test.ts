import { chmodSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerText, type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import { claudeSeatBox, seatBoxesFlushed } from "../../../tests/helpers/claudeSeatHarness";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { seatSpec } from "../../../tests/helpers/seatSession";
import { appPathsFor } from "../paths";
import type { ModelSession, SessionEvent, SessionSpec } from "../session/session";
import { boundTool } from "../session/tools";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { locateClaudeTranscriptAsync } from "./claudeTranscript";
import { createClaudeSessionFactory } from "./session";

/**
 * Intent (INF-8535, the captain's report "claude as first mate no longer
 * works ... retry doesn't work either"): after an existing user's update, the
 * own-folder sign-in moves their Claude account out of the Terminal's folder
 * while the first mate's session, or a crewmate's, stays open; the next turn
 * on that session continues the conversation, and a turn whose carry failed
 * is recovered by that session's next turn, without a restart or a model
 * switch. Retry on the first mate's problem card reopens the session; the
 * seat test and tests/e2e/claude-folder-move.spec.ts own that.
 *
 * The SDK's co-released client runs boxed (`claudeSeatBox`: a throwaway
 * HOME, a dummy subscription token, a Keychain shim) against a local stub of
 * the Anthropic API, so what the client resumes is read off the requests it
 * sends. No real sign-in, credential or account is used; the sign-in's
 * folder move is the account's folder record changing, as `claudeAuth.ts`
 * writes it.
 */

const INSTRUCTION = "Answer in one line.";
let api: StubApi;
beforeEach(async () => {
  api = await startStubApi((body) => JSON.stringify(body.system ?? "").includes(INSTRUCTION));
  api.answer((request, res) => answerText(request, res, "Noted."));
});
afterEach(async () => {
  try {
    await seatBoxesFlushed();
  } finally {
    await api.close();
  }
  resetStoreLeasesForTest();
});

const crewStatus = boundTool({
  name: "crew_status",
  label: "Crew status",
  description: "What the crew is doing.",
  parameters: Type.Object({}),
  run: () => ({ text: "all idle" }),
});

function movingAccount() {
  const box = claudeSeatBox(api);
  const terminal = box.configDir;
  const own = join(box.home, ".claude-infinitary-acct");
  mkdirSync(own, { recursive: true });
  const account = { folder: terminal };
  const upkeep = new Set<(now: number) => void>();
  const factory = createClaudeSessionFactory({
    configDir: terminal,
    configDirOf: () => account.folder,
    loginFolders: () => [terminal, own],
    records: () => box.store,
    clock: {
      now: () => Date.now(),
      register: (_name, _period, tick) => {
        upkeep.add(tick);
        return () => upkeep.delete(tick);
      },
    },
    log: (line) => box.logs.push(line),
    env: () => box.env,
  });
  const open = async (spec: SessionSpec) => {
    const session = await factory.open(spec);
    const failures: string[] = [];
    session.subscribe((event: SessionEvent) => {
      if (event.type === "turn_failed") failures.push(event.error);
    });
    return { session, failures };
  };
  const close = async (session: ModelSession) => {
    session.dispose();
    for (const tick of upkeep) tick(Date.now() + 60_000);
    await session.closed();
  };
  return { box, terminal, own, account, open, close };
}

function seat(m: ReturnType<typeof movingAccount>): SessionSpec {
  return seatSpec({
    cwd: m.box.cwd,
    sessionsDir: join(m.box.home, "firstmate", "sessions"),
    claudeDir: appPathsFor(m.box.home).firstmateClaudeDir,
    binding: { backend: "claude", accountId: "acct" },
    model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    tools: [crewStatus],
    instructions: { text: INSTRUCTION, sha: "sha-instructions" },
  });
}

function crewmate(m: ReturnType<typeof movingAccount>): SessionSpec {
  return codingSpec({
    binding: { backend: "claude", accountId: "acct" },
    cwd: m.box.cwd,
    instructions: INSTRUCTION,
    model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    recordDir: join(m.box.home, "crewmates", "task", "sessions"),
  });
}

/** Each user message's text in the last request the client sent for the app. */
function lastRequestUserTexts(): string[] {
  const messages = api.requests.at(-1)?.body.messages ?? [];
  return messages
    .filter((message) => message.role === "user")
    .map((message) => JSON.stringify(message.content));
}

async function transcriptLanded(folder: string, cwd: string, sessionId: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await locateClaudeTranscriptAsync({ configDir: folder, cwd, sessionId })) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`the client wrote no transcript of ${sessionId} in ${folder}`);
}

describe("a live Claude session whose account moves into its own folder, on the real client", () => {
  it.each([
    ["the first mate's", seat],
    ["a crewmate's", crewmate],
  ])(
    "%s session continues its conversation on its next turn",
    async (_role, specOf) => {
      const m = movingAccount();
      const { session, failures } = await m.open(specOf(m));
      const id = session.sessionId;
      await session.prompt("Remember the word cobalt.");
      await session.prompt("And the number 42.");
      await transcriptLanded(m.terminal, m.box.cwd, id);
      await session.detach?.();
      m.account.folder = m.own;

      await session.prompt("Which word and number?");

      expect(failures).toEqual([]);
      expect(session.sessionId).toBe(id);
      const sent = lastRequestUserTexts();
      expect(sent.filter((text) => text.includes("Remember the word cobalt."))).toHaveLength(1);
      expect(sent.filter((text) => text.includes("And the number 42."))).toHaveLength(1);
      expect(sent.filter((text) => text.includes("Which word and number?"))).toHaveLength(1);
      expect(
        await locateClaudeTranscriptAsync({ configDir: m.own, cwd: m.box.cwd, sessionId: id }),
      ).not.toBe(null);
      await m.close(session);
    },
    15_000,
  );

  it("retries the carry, once, on the same open session's next turn when the move's first turn failed", async () => {
    const m = movingAccount();
    const { session, failures } = await m.open(seat(m));
    const id = session.sessionId;
    await session.prompt("Remember the word cobalt.");
    await transcriptLanded(m.terminal, m.box.cwd, id);
    await session.detach?.();
    m.account.folder = m.own;
    // The new folder refuses the carry, so this turn fails as the captain saw it.
    chmodSync(m.own, 0o500);
    let stuck: string;
    try {
      stuck = await session.prompt("Which word?").then(
        () => failures.join("\n"),
        (caught: unknown) => String(caught),
      );
    } finally {
      chmodSync(m.own, 0o700);
    }
    expect(stuck).toContain(`No conversation found with session ID: ${id}`);

    // The same open session's next turn tries the carry again.
    await session.prompt("Which word?");

    const sent = lastRequestUserTexts();
    expect(sent.filter((text) => text.includes("Remember the word cobalt."))).toHaveLength(1);
    expect(sent.filter((text) => text.includes("Which word?"))).toHaveLength(1);
    await m.close(session);
  }, 15_000);
});

/**
 * Intent (#1808): a task that works in the project's folder itself goes on in
 * the same conversation once that folder moved and the project was told where.
 */
it("a crewmate that worked in a folder that moved goes on in its conversation from the new place", async () => {
  const m = movingAccount();
  const folder = join(m.box.home, "code", "meter lab");
  const moved = join(m.box.home, "Work 2027", "meter lab");
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(m.box.home, "Work 2027"));
  const before = await m.open({ ...crewmate(m), cwd: folder });
  const id = before.session.sessionId;
  await before.session.prompt("Remember the word cobalt.");
  await transcriptLanded(m.terminal, folder, id);
  const resume = before.session.resume();
  if (!resume) throw new Error("the conversation has nothing to resume from");
  await m.close(before.session);
  renameSync(folder, moved);

  const spec = crewmate(m);
  if (spec.shape.turns !== "rolling") throw new Error("a crewmate's session rolls");
  const after = await m.open({
    ...spec,
    cwd: moved,
    shape: { ...spec.shape, record: { ...spec.shape.record, resume } },
  });
  await after.session.prompt("Which word?");

  expect(after.failures).toEqual([]);
  expect(after.session.sessionId).toBe(id);
  const sent = lastRequestUserTexts();
  expect(sent.filter((text) => text.includes("Remember the word cobalt."))).toHaveLength(1);
  expect(sent.filter((text) => text.includes("Which word?"))).toHaveLength(1);
  // The client tells the model where it works; the last it said is the new place.
  const told = JSON.stringify(api.requests.at(-1)?.body);
  expect(told.lastIndexOf(moved)).toBeGreaterThan(told.lastIndexOf(folder));
  await m.close(after.session);
}, 15_000);
