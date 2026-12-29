import { join } from "node:path";
import { claimLink, dialHome } from "@core/devices/dial";
import { HomeLink } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import { expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { otherMac, stopEachTest } from "../../tests/helpers/shellStandIns";
import { viewShell as shell } from "../../tests/helpers/viewShell";

/**
 * Two rules of a computer that joined, over every order its first mate's
 * computer can answer its dials in (docs/view.md, "Setting its work up
 * again"; outside request #3018, and the review pick "Wait for the first
 * connection, then set the work up"):
 *
 * 1. It sets its work up once that computer answered it this launch as one
 *    on its list, by a welcome or by refusing its window for Can control
 *    alone; never before, whoever asks, and never after it was removed.
 * 2. A read asked while a dial is under way is answered once that dial
 *    ends, whatever way it ends.
 *
 * Bound: every order of up to three answers of `ANSWERS`, each with and
 * without a removal after it, on the real shell, link and pairing.
 */

stopEachTest();

/** How a dial can end while this computer is on the list. */
const ANSWERS = ["away", "welcomed", "refused"] as const;
type Answer = (typeof ANSWERS)[number] | "removed";
const LONGEST = 3;
const AT_ONCE = 8;

function orders(): Answer[][] {
  const kept: Answer[][] = [[]];
  let last: Answer[][] = [[]];
  for (let length = 1; length <= LONGEST; length++) {
    last = last.flatMap((order) => ANSWERS.map((answer) => [...order, answer]));
    kept.push(...last);
  }
  return [
    ...kept.filter((order) => order.length > 0),
    ...kept.map((o) => [...o, "removed" as const]),
  ];
}

type Home = Awaited<ReturnType<typeof otherMac>>;

/** Runs one order on a computer of its own, and says every step where a rule broke. */
async function broken(home: Home, order: Answer[]): Promise<string[]> {
  const grant = await claimLink(await home.link("mac"), {
    kind: "mac",
    name: "Studio",
    user: { name: "sam", uid: 501 },
  });
  const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
  new JoinedHome(joinedDir).join(grant, Date.UTC(2026, 9, 3, 14, 6));
  // Refused each time, so no run holds the folder and every check asks the system again.
  const background = vi.fn(async () => "failed" as const);
  const dataDir = join(scratchDir("infinitary-shell-work-"), "work");
  /** The dial under way, which ends only as the order says. */
  let dialing: { end: (answer: Answer) => void } | null = null;
  let open: WebSocket | null = null;
  let checksAtRemoval = -1;
  const air = shell(
    joinedDir,
    { dataDir, background },
    {
      view: {
        link: (options) =>
          new HomeLink({
            ...options,
            onState: (state) => {
              options.onState?.(state);
              // Try again pressed in the moment between a removal and the window that follows it.
              if (!state.removed) return;
              checksAtRemoval = background.mock.calls.length;
              void air.shell.checkWork();
            },
            retryMs: [1],
            dial: (to) =>
              new Promise((resolve, reject) => {
                dialing = {
                  end: (answer) => {
                    dialing = null;
                    if (answer === "away") reject(new Error("connect ETIMEDOUT"));
                    else
                      dialHome(to).then((socket) => {
                        open = socket;
                        resolve(socket);
                      }, reject);
                  },
                };
              }),
          }),
      },
    },
  );
  await air.shell.start();
  const wrong: string[] = [];
  let listed = false;
  for (const [step, answer] of order.entries()) {
    const at = `${order.join(", ")}: at ${step + 1}`;
    await air.until(() => dialing !== null);
    let read = "waiting";
    void air.shell.dispatch("inf:app:healthcheck", []).then(
      () => (read = "answered"),
      () => (read = "refused"),
    );
    if (answer === "removed") home.pairing.remove(grant.deviceId, { farewell: true });
    else if (answer !== "away")
      home.pairing.setAbility(grant.deviceId, "control", answer === "welcomed");
    const before = background.mock.calls.length;
    open = null;
    (dialing as { end: (answer: Answer) => void } | null)?.end(answer);
    // The next dial starts only once the link has settled this one, and none starts while it is welcomed.
    await air.until(() => {
      const mac = air.shell.thisMac();
      if (mac.role !== "view") return answer === "removed";
      if (answer === "removed") {
        // Refused outright, it dials again before it takes that for a removal.
        dialing?.end(answer);
        return false;
      }
      if (answer === "welcomed") return mac.contact === "in-reach" && open !== null;
      return dialing !== null && mac.contact === "lost";
    });
    await air.until(() => read !== "waiting").catch(() => wrong.push(`${at}, a read still waits`));

    const first: boolean = !listed && (answer === "welcomed" || answer === "refused");
    listed ||= first;
    // The first answer as one on the list sets the work up with no press.
    if (first)
      await air
        .until(() => background.mock.calls.length > before)
        .catch(() => wrong.push(`${at}, nothing set its work up`));
    const pressed = background.mock.calls.length;
    await air.shell.checkWork();
    const setUp = background.mock.calls.length > pressed;
    if (answer === "removed" && background.mock.calls.length !== checksAtRemoval)
      wrong.push(`${at}, set up after the removal`);
    if (answer !== "removed" && setUp !== listed)
      wrong.push(`${at}, Try again ${setUp ? "set its work up" : "did nothing"}`);
    if (!listed && background.mock.calls.length > 0) wrong.push(`${at}, set up before any answer`);
    if (answer === "welcomed") (open as WebSocket | null)?.terminate();
  }
  await air.shell.dispose();
  return wrong;
}

it("sets work up only for a computer on the list, and leaves no read waiting, in every order of answers", async () => {
  const home = await otherMac({}, { joinsFromAnotherMac: true });
  const all = orders();
  // 3 + 9 + 27 orders of answers, and a removal after each of them and after none.
  expect(all).toHaveLength(39 + 40);
  const wrong: string[] = [];
  const left = [...all];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let order = left.shift(); order; order = left.shift())
        wrong.push(
          ...(await broken(home, order).catch((error) => [`${order?.join(", ")}: ${error}`])),
        );
    }),
  );
  expect(wrong).toEqual([]);
}, 60_000);
