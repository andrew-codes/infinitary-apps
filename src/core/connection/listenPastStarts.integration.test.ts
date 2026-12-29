import { createServer } from "node:net";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { describe, expect, it, onTestFinished } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { home } from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserPairing } from "../browsers/browserPairing";
import { hostEnv } from "../hostEnv";
import { startProgram } from "../programThread";
import { startBrowserDoor } from "./browserDoor";

/** The programs each case closes and listens beside: a fixed count of listens can end before many start. */
const PROGRAMS = 100;

/** Keeps the programs' thread starting one program after another until the test ends. */
function keepProgramsStarting(): { ended: number } {
  const programs = { ended: 0 };
  let going = true;
  const loops = [1, 2, 3, 4].map(async () => {
    while (going) {
      await startProgram({
        file: "git",
        args: ["--version"],
        env: hostEnv(),
        maxBuffer: 1024,
      }).ended;
      programs.ended += 1;
    }
  });
  onTestFinished(async () => {
    going = false;
    await Promise.all(loops);
  });
  return programs;
}

/**
 * A program the programs' thread is starting holds a copy of the listener the
 * home just closed, so a listen that does not wait for it is refused as in
 * use, and devices find no home until pairing next changes (INF-20327).
 */
describe("a port the home closes and listens on again while programs start", () => {
  it("is where paired devices still find it, every time", async () => {
    const problems: string[] = [];
    const at = await home({ onProblem: (text) => problems.push(text) });
    const programs = keepProgramsStarting();
    let rounds = 0;
    let listened = 0;
    while (programs.ended < PROGRAMS) {
      rounds += 1;
      const { id } = at.pairing.invite({ kind: "view", at: at.at });
      await at.connection.settled();
      if (at.connection.listening().includes(at.at)) listened += 1;
      // Listening and closing alone never end this turn, so no program's end would be heard and the loop would never end.
      await turn();
      at.pairing.stop(id);
      await at.connection.settled();
      expect(at.connection.listening()).toEqual([]);
    }
    expect({ listened, problems }).toEqual({ listened: rounds, problems: [] });
  });

  it("is where a browser still finds the browser door, every time", async () => {
    const root = scratchDir("reopened-door-");
    const port = await claimedPort();
    const problems: string[] = [];
    const browsers = new BrowserPairing({ dir: join(root, "browsers") });
    const door = startBrowserDoor({
      browsers,
      files: () => ({ renderer: root, web: root }),
      accept: (_request, socket) => socket.destroy(),
      allows: () => true,
      tailscale: () => null,
      facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.23" }),
      port,
      onProblem: (text) => problems.push(text),
    });
    onTestFinished(async () => {
      await door.close();
      browsers.close();
    });
    const programs = keepProgramsStarting();
    let rounds = 0;
    let listened = 0;
    while (programs.ended < PROGRAMS) {
      rounds += 1;
      const { handle } = browsers.invite();
      await door.reconcile();
      if (door.listening().includes(`127.0.0.1:${port}`)) listened += 1;
      await turn();
      browsers.stop(handle);
      await door.reconcile();
      expect(door.listening()).toEqual([]);
    }
    expect({ listened, problems }).toEqual({ listened: rounds, problems: [] });
  });

  it("is still refused, and said, while something else holds it", async () => {
    const problems: string[] = [];
    const at = await home({ onProblem: (text) => problems.push(text) });
    const other = createServer();
    await new Promise<void>((resolve) => other.listen(at.port, "127.0.0.1", resolve));
    onTestFinished(() => void other.close());
    keepProgramsStarting();
    const { id } = at.pairing.invite({ kind: "view", at: at.at });
    await at.connection.settled();
    expect(at.connection.listening()).toEqual([]);
    expect(problems).toEqual([expect.stringMatching(/^could not listen: .*EADDRINUSE/)]);
    at.pairing.stop(id);
  });
});
