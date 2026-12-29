/**
 * Generated addresses and Private sites lists for the check that every copy of
 * the card opener agrees on one rule (#660; src/core/openExternal.privateSites.test.ts, and
 * the phone kits' replay of PhoneCardOpens.generated.json): a card opens https
 * to any valid address, and plain http exactly when its host is loopback, a
 * `.localhost` name, or a name - never a written-out address - the list covers.
 *
 * Each host is typed with what it is and which entries cover it, so a case's
 * expected answer is read from this table, never from the code under check.
 * The computer's check takes every case (`cardOpenAllCases`); the phones'
 * fixture takes a seeded sample (`cardOpenCases`), the same on every run.
 */

type Host = {
  host: string;
  /** loopback: this device's own names; name: a name the list may cover; address: a written-out address. */
  kind: "loopback" | "name" | "address";
  /** The list entries that cover it (`ENTRIES`). */
  coveredBy: readonly string[];
  /** False where a web address cannot hold this host at all, so nothing opens it. */
  valid?: false;
};

/** Entries as the captain keeps them (normalized: lower case, a suffix with its leading dot). */
export const ENTRIES = [
  "macbook",
  ".tail1234.ts.net",
  ".corp.example",
  "nas.home.arpa",
  "printer.local",
  "studio",
] as const;

/** Hand-edited entries shaped like an address, which must open nothing either. */
const ADDRESS_SHAPED_ENTRIES = ["192.168.1.20", ".1.20", "10.0.0.5"] as const;

export const HOSTS: readonly Host[] = [
  { host: "localhost", kind: "loopback", coveredBy: [] },
  { host: "127.0.0.1", kind: "loopback", coveredBy: [] },
  { host: "[::1]", kind: "loopback", coveredBy: [] },
  { host: "app.localhost", kind: "loopback", coveredBy: [] },
  { host: "macbook", kind: "name", coveredBy: ["macbook"] },
  { host: "MacBook", kind: "name", coveredBy: ["macbook"] },
  { host: "macbook.", kind: "name", coveredBy: ["macbook"] },
  { host: "studio", kind: "name", coveredBy: ["studio"] },
  { host: "macbook.tail1234.ts.net", kind: "name", coveredBy: [".tail1234.ts.net"] },
  { host: "tail1234.ts.net", kind: "name", coveredBy: [] },
  { host: "build.corp.example", kind: "name", coveredBy: [".corp.example"] },
  { host: "corp.example", kind: "name", coveredBy: [] },
  { host: "evil-corp.example", kind: "name", coveredBy: [] },
  { host: "wiki.corp.example.com", kind: "name", coveredBy: [] },
  { host: "printer.local", kind: "name", coveredBy: ["printer.local"] },
  { host: "nas.home.arpa", kind: "name", coveredBy: ["nas.home.arpa"] },
  { host: "macbook.example.com", kind: "name", coveredBy: [] },
  { host: "192.168.1.20", kind: "address", coveredBy: [] },
  { host: "100.101.102.103", kind: "address", coveredBy: [] },
  { host: "10.0.0.5", kind: "address", coveredBy: [] },
  { host: "[fd00::1]", kind: "address", coveredBy: [] },
  { host: "foo.0x1f", kind: "address", coveredBy: [], valid: false },
];

const SCHEMES = ["http", "https", "HTTP", "ftp"] as const;
const PORTS = ["", ":8300", ":5173", ":80"] as const;
const PATHS = ["", "/", "/preview/", "/a?q=1#top"] as const;

/** mulberry32: a small seeded generator, so the cases never change between runs. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export const CARD_OPEN_SEED = 660;
export const CARD_OPEN_CASES = 400;

export type CardOpenCase = { address: string; sites: string[]; expected: boolean };

/** Whether the rule opens an address made of this scheme and host under this list. */
function expectedOpens(scheme: string, host: Host, sites: readonly string[]): boolean {
  if (host.valid === false) return false;
  const lower = scheme.toLowerCase();
  if (lower === "https") return true;
  if (lower !== "http") return false;
  if (host.kind === "loopback") return true;
  if (host.kind === "address") return false;
  return host.coveredBy.some((entry) => sites.includes(entry));
}

export function cardOpenCases(count = CARD_OPEN_CASES, seed = CARD_OPEN_SEED): CardOpenCase[] {
  const next = seeded(seed);
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
  const cases: CardOpenCase[] = [];
  for (let i = 0; i < count; i++) {
    const scheme = pick(SCHEMES);
    const host = pick(HOSTS);
    const sites: string[] = ENTRIES.filter(() => next() < 0.4);
    // One in five lists holds a hand-edited entry shaped like an address, which must open nothing either.
    if (next() < 0.2) sites.push(pick(ADDRESS_SHAPED_ENTRIES));
    const address = `${scheme}://${host.host}${pick(PORTS)}${pick(PATHS)}`;
    cases.push({ address, sites, expected: expectedOpens(scheme, host, sites) });
  }
  return cases;
}

/**
 * Every case the table holds: each scheme and host under every list made of
 * `ENTRIES` (each subset), alone or with one address-shaped entry. The port
 * and path never change the answer, so they cycle with the case's index.
 */
export function cardOpenAllCases(): CardOpenCase[] {
  const cases: CardOpenCase[] = [];
  const extras: ReadonlyArray<string | undefined> = [undefined, ...ADDRESS_SHAPED_ENTRIES];
  for (const scheme of SCHEMES)
    for (const host of HOSTS)
      for (let subset = 0; subset < 1 << ENTRIES.length; subset++)
        for (const extra of extras) {
          const sites: string[] = ENTRIES.filter((_, bit) => subset & (1 << bit));
          if (extra) sites.push(extra);
          const n = cases.length;
          const address = `${scheme}://${host.host}${PORTS[n % PORTS.length] ?? ""}${PATHS[n % PATHS.length] ?? ""}`;
          cases.push({ address, sites, expected: expectedOpens(scheme, host, sites) });
        }
  return cases;
}

/** The size of `cardOpenAllCases`: schemes x hosts x every subset of the entries x (none or one address-shaped entry). */
export const CARD_OPEN_ALL_CASES =
  SCHEMES.length * HOSTS.length * (1 << ENTRIES.length) * (1 + ADDRESS_SHAPED_ENTRIES.length);
