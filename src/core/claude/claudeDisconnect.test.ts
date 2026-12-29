import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  accountDir,
  fakeClient,
  fakeStore,
  ownFolderAccount,
} from "../../../tests/helpers/claudeAuthClient";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { ClaudeAuthBackend } from "./claudeAuth";
import { ClaudeTranscriptLookup } from "./claudeTranscript";

afterEach(scriptedRecordsFlushed);

// Disconnect finding 1: the client's live tail wins; losing its folder must not lose the saved conversation.
it("resumes the best surviving conversation after a Claude account disconnect", async () => {
  for (const client of [false, true])
    for (const saved of [false, true]) {
      const home = scratchDir("claude-disconnect-");
      const cwd = join(home, "project");
      const recordDir = join(home, "crewmates", "task", "sessions");
      const old = join(home, ".claude-infinitary-max");
      const target = join(home, ".claude-infinitary-pro");
      const sessionId = "0b7e3a52-5f1c-4c7e-9d3a-2f6b8e1c4a90";
      const line = `${JSON.stringify({
        type: "user",
        uuid: "162ea046-10f5-461a-9cd2-2acae41a0c12",
        message: { role: "user", content: "Remember the word cobalt." },
      })}\n`;
      const tail = `${JSON.stringify({
        type: "user",
        uuid: "58edb291-df8d-4256-9338-ef0740e147b8",
        message: { role: "user", content: "Which word?" },
      })}\n`;
      const source = new ClaudeTranscriptLookup(old, cwd).expectedPath(sessionId);
      mkdirSync(dirname(source), { recursive: true });
      writeFileSync(source, line + tail);
      mkdirSync(recordDir, { recursive: true });
      if (saved) writeFileSync(join(recordDir, `${sessionId}.jsonl`), line);
      if (!client) rmSync(old, { recursive: true });
      const factory = scriptedClaudeFactory({
        configDir: target,
        loginFolders: () => (client ? [old, target] : [target]),
        env: () => ({ HOME: home }),
        query: scriptedClaudeQuery({
          onInput: () => {
            throw new Error("A resume check should not start a turn");
          },
        }).factory,
      });
      const session = await factory.open(
        codingSpec({
          binding: { backend: "claude", accountId: "pro" },
          cwd,
          recordDir,
          resume: { backend: "claude", sessionId },
        }),
      );
      try {
        expect(session.sessionId === sessionId, JSON.stringify({ client, saved })).toBe(
          client || saved,
        );
        if (client || saved)
          expect(
            readFileSync(new ClaudeTranscriptLookup(target, cwd).expectedPath(sessionId), "utf8"),
          ).toBe(client ? line + tail : line);
      } finally {
        session.dispose();
        await session.closed();
      }
    }
});

// Disconnect finding 1, Care: don't wait for a busy client or lose the tail written since the last mirror.
it("saves the client tail before removing the login folder while the turn is still running", async () => {
  const terminal = accountDir("disconnect");
  const { ref, folder } = ownFolderAccount(terminal, "max");
  const cwd = join(dirname(terminal), "project");
  const recordDir = join(dirname(terminal), "crewmates", "task", "sessions");
  const client = fakeClient();
  const auth = new ClaudeAuthBackend({
    run: client.run,
    available: () => true,
    readStore: fakeStore,
    configDir: () => terminal,
  });
  const started = deferred<void>();
  const scripted = scriptedClaudeQuery({
    onInput: (message, emit) => {
      const path = new ClaudeTranscriptLookup(folder, cwd).expectedPath(session.sessionId);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        `${JSON.stringify({ type: "user", uuid: message.uuid, message: message.message })}\n`,
      );
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      started.resolve();
    },
  });
  const factory = scriptedClaudeFactory({ configDir: folder, query: scripted.factory });
  const session = await factory.open(
    codingSpec({ binding: { backend: "claude", accountId: ref.accountId }, cwd, recordDir }),
  );
  const turn = session.prompt("Remember cobalt.");
  await started.promise;
  try {
    await auth.logout(ref);
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(recordDir, `${session.sessionId}.jsonl`), "utf8")).toContain(
      "Remember cobalt.",
    );
  } finally {
    scripted.harness().fail(new Error("Not logged in · Please run /login"));
    await turn.catch(() => {});
    session.dispose();
    await session.closed();
  }
});
