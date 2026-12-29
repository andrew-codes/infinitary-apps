import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { baseReferences, fileProblems, scan } from "../scripts/main-thread-waits";
import { scratchDir } from "./helpers/scratchDirs";

function project() {
  const root = scratchDir("infinitary-main-thread-files-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const now = (...files: string[]) =>
    files.flatMap((file) => scan(file, readFileSync(join(root, file), "utf8")).files);
  git("init", "-q", "-b", "main");
  return { root, git, write, now };
}

const copies = "src/core/placed/copies.ts";
const moves = "src/core/placed/moves.ts";
const writes = "src/core/placed/writes.ts";

// INF-16581: a held batch's version holds more references than any one change
// counted, so its fix is measured from the base's code.
it("reads the base's references from its code, with uncommitted, new and deleted files", () => {
  const { root, git, write, now } = project();
  write(
    copies,
    'import { mkdirSync, statSync } from "node:fs";\nmkdirSync(pack);\nexport const size = statSync(file).size;\n',
  );
  write(writes, 'import { rmSync } from "node:fs";\nrmSync(old);\n');
  git("add", "--all");
  git("commit", "-q", "-m", "a held batch: copies.ts holds 2");
  const held = git("rev-parse", "HEAD");
  const fixed = now(copies, writes);
  const base = baseReferences(root, held, fixed);
  expect(base.map(({ path, line, call }) => `${path}:${line}:${call}`).sort()).toEqual([
    `${copies}:2:mkdirSync`,
    `${copies}:3:statSync`,
    `${writes}:2:rmSync`,
  ]);
  expect(fileProblems(fixed, base)).toEqual([]);

  // Uncommitted: the split moves statSync into a new file git does not track
  // yet, and folds writes.ts into it, deleting the file.
  write(copies, 'import { mkdirSync } from "node:fs";\nmkdirSync(pack);\n');
  write(
    moves,
    'import { rmSync, statSync } from "node:fs";\nrmSync(old);\nexport const size = statSync(file).size;\n',
  );
  rmSync(join(root, writes));
  const split = now(copies, moves);
  const splitBase = baseReferences(root, held, split);
  expect(splitBase.map(({ path, call }) => `${path}:${call}`).sort()).toEqual([
    `${copies}:mkdirSync`,
    `${copies}:statSync`,
    `${writes}:rmSync`,
  ]);
  expect(fileProblems(split, splitBase)).toEqual([]);

  write(moves, `${readFileSync(join(root, moves), "utf8")}export const again = statSync(file);\n`);
  const added = now(copies, moves);
  expect(fileProblems(added, baseReferences(root, held, added))).toEqual([
    `the change adds synchronous file references, 3 at its base and 4 now; moving references between files, as a split does, adds none, so use asynchronous I/O or a worker for the new ones. Check ${moves} from 0 to 3 (2:rmSync, 3:statSync, 4:statSync)`,
  ]);
});

// INF-16913: batch #2477 held because a change counted its file's references
// before main split that file, and the combined version read out of step with
// the committed per-file list. A change built before the split and combined
// after it passes when it adds no reference, and is refused when it adds one.
it("passes a change counted before main split its file, once combined with the split", () => {
  const { root, git, write, now } = project();
  const pad = "\n\n\n\n";
  write(
    copies,
    `import { mkdirSync, rmSync, statSync } from "node:fs";\nmkdirSync(pack);${pad}export const size = statSync(file).size;${pad}rmSync(old);\n`,
  );
  git("add", "--all");
  git("commit", "-q", "-m", "copies.ts holds 3");
  git("checkout", "-q", "-b", "change");
  write(
    copies,
    `import { mkdirSync, rmSync, statSync } from "node:fs";\nmkdirSync(pack);${pad}export const size = statSync(file).size;${pad}await rm(old);\n`,
  );
  git("commit", "-q", "-am", "the change drops one reference in copies.ts");
  git("checkout", "-q", "main");
  write(
    copies,
    `import { mkdirSync, rmSync } from "node:fs";\nmkdirSync(pack);${pad}export { size } from "./moves";${pad}rmSync(old);\n`,
  );
  write(moves, 'import { statSync } from "node:fs";\nexport const size = statSync(file).size;\n');
  git("add", "--all");
  git("commit", "-q", "-m", "main splits statSync out into moves.ts");
  const main = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "batch");
  git("merge", "-q", "--no-edit", "change");
  const combined = now(copies, moves);
  expect(combined.map(({ path, call }) => `${path}:${call}`).sort()).toEqual([
    `${copies}:mkdirSync`,
    `${moves}:statSync`,
  ]);
  expect(fileProblems(combined, baseReferences(root, main, combined))).toEqual([]);

  write(copies, `${readFileSync(join(root, copies), "utf8")}rmSync(again);\nrmSync(more);\n`);
  const grown = now(copies, moves);
  expect(fileProblems(grown, baseReferences(root, main, grown))).toEqual([
    `the change adds synchronous file references, 3 at its base and 4 now; moving references between files, as a split does, adds none, so use asynchronous I/O or a worker for the new ones. Check ${copies} from 2 to 3 (2:mkdirSync, 11:rmSync, 12:rmSync)`,
  ]);
});
