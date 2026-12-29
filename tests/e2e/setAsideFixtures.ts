import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Folders finished moves left under `moved-away/` in the first mate's own
 * data folder, laid out as a hand-over and a returned home leave them
 * (docs/devices.md, "What a move set aside"), and the computer's own name,
 * which each line of Settings' row opens with.
 * @journey-area src/core/homeMove/setAside.ts
 * @journey-area src/core/homeMove/setAsideHome.ts
 */

const MIB = 1024 * 1024;

export const SET_ASIDE_COMPUTER = "Studio Mac";
/** What a join set aside: the work of the service that ran there before. */
export const JOINED = "joined-1797280290473";
export const JOINED_MIB = 5;
/** What a move back set aside: the first mate's record from before it. */
export const RETURNED = "16bb9d5f-7c1e-4d0a-9d53-0a4f6b1c2e77";
export const RETURNED_MIB = 3;

function put(path: string, bytes: number | string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, typeof bytes === "string" ? bytes : Buffer.alloc(bytes, "x"));
}

/** Seeds both folders and answers where each is. */
export function seedSetAside(userDataDir: string): { joined: string; returned: string } {
  const away = join(userDataDir, "moved-away");
  const returned = join(away, RETURNED);
  put(join(returned, "firstmate.db"), RETURNED_MIB * MIB);
  const joined = join(away, JOINED);
  put(join(joined, "handed-over", "crewmates", "t1", "sessions", "conv.jsonl"), JOINED_MIB * MIB);
  put(
    join(userDataDir, "devices", "names.json"),
    JSON.stringify({ version: 1, devices: {}, own: SET_ASIDE_COMPUTER }),
  );
  return { joined, returned };
}
