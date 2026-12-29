import { afterEach, describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { SecretBroker } from "./brokers";
import { canonical, sha256 } from "./custody";
import { ProtectedSecrets } from "./protected";
import { SecretRequests } from "./requests";
import { SecretVault } from "./vault";

// Intent: INF-16725's approved fix 1, its formal verification: "a prepared
// service use ends when one of its own secrets is written or removed; another
// secret's write leaves it" (docs/secrets.md, "The vault").
// A bounded check on the real owner, vault files, journal and requests.
//
// Bound: a use naming 1 or 2 of 3 kept secrets, and one change to any of the 3
// (replaced, removed, or removed and added again with the same value) at every
// moment from the use's first look at its records to its send: just before and
// just after each record or value it reads, and while it waits to start.
const SECRETS = ["calendar-sign-in", "notes-sign-in", "studio-sign-in"] as const;
const CHANGES = ["replaced", "removed", "added again"] as const;
const BUDGET = { timeout: 15_000 };
const keptValue = (ref: string) => `invented-lasting-key-${ref}`;

afterEach(() => vi.restoreAllMocks());

type Moment = "at the start" | { read: number; side: "before" | "after" };

async function world() {
  const sent: string[][] = [];
  const broker: SecretBroker = {
    id: "sign-in",
    signIn: true,
    prepare: async (input) => {
      const { refs } = input as { refs: string[] };
      return {
        facts: {
          broker: "sign-in",
          label: "MCP sign-in",
          destination: "https://notes.example.test/revoke",
          operation: "Revoke a sign-in",
          inputDigest: sha256(canonical(input)),
          read: false,
          result: "Nothing",
          secrets: Object.fromEntries(refs.map((ref) => [ref, ref])),
        },
        run: async (values) => {
          sent.push(refs.map((ref) => values[ref]?.toString() ?? ""));
          return {};
        },
      };
    },
  };
  const owner = await ProtectedSecrets.open({
    dir: scratchDir("secrets-service-use-"),
    custody: disposableCustody(),
    initialize: true,
    environment: () => ({}),
    authentication: { available: async () => true, confirm: async () => true },
    brokers: [broker],
  });
  const put = (ref: string, value = keptValue(ref)) =>
    owner.putSecret(ref, ref, Buffer.from(value), { discoverable: false });
  for (const ref of SECRETS) await put(ref);

  let act: ((moment: Moment) => Promise<void>) | undefined;
  let acting = false;
  let reads = 0;
  const at = async (moment: Moment) => {
    // The change's own reads of the vault are not the use's.
    if (acting || !act) return;
    acting = true;
    await act(moment).finally(() => {
      acting = false;
    });
  };
  for (const method of ["entry", "open"] as const) {
    const real = SecretVault.prototype[method] as (ref: string) => Promise<unknown>;
    vi.spyOn(SecretVault.prototype, method).mockImplementation(async function (
      this: SecretVault,
      ref: string,
    ) {
      if (acting || !act) return real.call(this, ref) as never;
      const read = reads++;
      await at({ read, side: "before" });
      const result = await real.call(this, ref);
      await at({ read, side: "after" });
      return result as never;
    });
  }
  const ends = new Map<string, () => void>();
  const requests = new SecretRequests(
    owner,
    undefined,
    ({ request, state }) => {
      if (state !== "executing") ends.get(request)?.();
    },
    () => at("at the start"),
  );

  let asked = 0;
  /** One use from ask to end, with `change` made at the moment `when` names. */
  const use = async (refs: readonly string[], when: (moment: Moment) => Promise<void>) => {
    sent.length = 0;
    reads = 0;
    act = when;
    const receipt = await requests.broker({
      id: `use-${asked++}`,
      reason: "Tell the service to forget a cancelled sign-in",
      broker: "sign-in",
      input: { refs: [...refs] },
    });
    await new Promise<void>((resolve) => {
      ends.set(receipt.request, resolve);
      if (requests.status(receipt.request)?.state !== "executing") resolve();
    });
    act = undefined;
    const state = requests.status(receipt.request)?.state;
    owner.takeBrokerResult(receipt.request);
    return { state, sent: structuredClone(sent) };
  };
  return { owner, put, use };
}

describe("a service use is sent exactly when none of its own secrets changed", () => {
  // Each half of the moments is a test of its own, so none nears BUDGET, which
  // leaves room for a computer whose disk is slow to sync.
  const named = [1, 2].flatMap((secrets) =>
    SECRETS.flatMap((changed) =>
      CHANGES.flatMap((change) =>
        (["before", "after"] as const).map((side) => ({ secrets, changed, change, side })),
      ),
    ),
  );
  it.each(named)(
    "naming $secrets of them, with $changed $change just $side each read",
    BUDGET,
    async ({ secrets, changed, change, side }) => {
      const w = await world();
      const refs: readonly string[] = SECRETS.slice(0, secrets);
      const moments: Moment[] = [];
      const whole = await w.use(refs, async (moment) => {
        moments.push(moment);
      });
      expect(whole).toEqual({ state: "completed", sent: [refs.map(keptValue)] });
      // Each secret is read as the use is prepared, as it starts, as its value
      // is opened and once more before the send.
      expect(moments).toHaveLength(secrets * 4 * 2 + 1);

      const own = refs.includes(changed);
      const half = moments.filter((moment) =>
        moment === "at the start" ? side === "before" : moment.side === side,
      );
      expect(half).toHaveLength(secrets * 4 + (side === "before" ? 1 : 0));
      for (const moment of half) {
        let made = false;
        const outcome = await w.use(refs, async (now) => {
          if (canonical(now) !== canonical(moment)) return;
          made = true;
          if (change === "replaced") await w.put(changed, `${keptValue(changed)}-new`);
          else expect(await w.owner.forgetSecret(changed)).toBe(true);
          if (change === "added again") await w.put(changed);
        });
        expect({
          moment,
          made,
          completed: outcome.state === "completed",
          sent: outcome.sent,
        }).toEqual({
          moment,
          made: true,
          completed: !own,
          sent: own ? [] : [refs.map(keptValue)],
        });
        await w.put(changed);
      }
    },
  );
});
