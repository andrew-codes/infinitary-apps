// Intent: the work helper's look at its own private-network address runs on the
// process's one rest clock instead of a timer of its own, so the idle helper wakes
// no more often for it (docs/architecture.md, "The rest clock").
import { afterEach, expect, it, vi } from "vitest";
import { helperHomeFixture, join_, person } from "../../../tests/helpers/helperHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { writeTailscaleStandIn } from "../../../tests/helpers/tailscaleStandIn";
import { restClock } from "../restClock";
import { type ClientTailscaleDialer, createClientTailscaleDialer } from "../tailscale/clientDialer";
import { PRIVATE_NETWORK_LOOK_MS } from "../tailscale/privateNetwork";
import { startHelper } from "./run";

const { home, runs } = helperHomeFixture();
const tailnets: ClientTailscaleDialer[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const tailnet of tailnets.splice(0)) await tailnet.close();
});

it("tells its home of a new private-network address from a look on the rest clock", async () => {
  const onClock: Array<() => void> = [];
  const join = restClock.every;
  vi.spyOn(restClock, "every").mockImplementation((everyMs, run) => {
    if (everyMs === PRIVATE_NETWORK_LOOK_MS) onClock.push(run);
    return join(everyMs, run);
  });
  const at = await home();
  const dataDir = scratchDir("infinitary-helper-");
  const joined = await join_(await at.link(), dataDir, person().io);
  if (!joined.ok) throw new Error(joined.reason);
  // Built-in Tailscale off, as on a Linux box that reaches its home over the Tailscale app.
  const tailscaleDir = scratchDir("infinitary-helper-tailscale-");
  const tailscale = createClientTailscaleDialer({
    userDataDir: tailscaleDir,
    binaryPath: writeTailscaleStandIn(tailscaleDir),
    computerName: () => "Linux Box",
    preferExistingProxy: true,
  });
  tailnets.push(tailscale);
  const reported = vi.spyOn(tailscale, "status");
  let onApp = false;
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [20],
    log: () => {},
    tailscale,
    privateNetwork: () => onApp,
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  // Once in reach it reports its Tailscale standing to the home.
  await vi.waitFor(() => expect(reported).toHaveBeenCalledTimes(1));

  onApp = true;
  for (const look of onClock) look();
  expect(reported).toHaveBeenCalledTimes(2);
});
