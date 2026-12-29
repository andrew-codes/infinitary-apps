import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fieldToFlag } from "../../src/core/axi/appToolCommands.ts";
import type { FileWords } from "../../src/core/axi/commandLine.ts";

/**
 * The files of the shell stand-in (docs/account-evaluation.md, "The app's tools as commands"): the folders an
 * evaluated crewmate's messages name exist nowhere, so what its shell writes there is kept in
 * memory for the case, as the files its own shell would keep.
 */

/** The fixed folders a builder's messages name, the same on every preparation, so the run sheet's hash holds. */
export const SERVED_ROOT = "/evaluation";
export const SERVED_FOLDERS = {
  evidenceDir: `${SERVED_ROOT}/evidence`,
  cardBodiesDir: `${SERVED_ROOT}/card-bodies`,
  tempDir: `${SERVED_ROOT}/temp`,
} as const;

/** What a file command printed and its exit code. */
export type FileAnswer = { stdout: string; exitCode: number };

export class ShellFiles {
  readonly #texts = new Map<string, string>();
  readonly #cardBodiesDir: string | undefined;

  /** `cardBodiesDir`: a real folder that also keeps each card body file, for a module whose own tools read one. */
  constructor(cardBodiesDir?: string) {
    this.#cardBodiesDir = cardBodiesDir;
  }

  /** The text of a file the shell wrote, by its whole path. */
  read(path: string): string | undefined {
    return this.#texts.get(posix.normalize(path));
  }

  #write(path: string, text: string): boolean {
    const file = posix.normalize(path);
    if (!file.startsWith(`${SERVED_ROOT}/`) || file.endsWith("/")) return false;
    this.#texts.set(file, text);
    const body = posix.relative(SERVED_FOLDERS.cardBodiesDir, file);
    if (this.#cardBodiesDir && !body.startsWith("..")) {
      const kept = join(this.#cardBodiesDir, body);
      mkdirSync(dirname(kept), { recursive: true });
      writeFileSync(kept, text);
    }
    return true;
  }

  /** `cat` and `mkdir` as a shell runs them on the served folders; undefined for any other program. */
  run(words: readonly string[], { input, output }: FileWords): FileAnswer | undefined {
    const [program, ...args] = words;
    if (program === "mkdir") {
      const outside = args.find(
        (arg) => !arg.startsWith("-") && !`${posix.normalize(arg)}/`.startsWith(`${SERVED_ROOT}/`),
      );
      return outside === undefined
        ? { stdout: "", exitCode: 0 }
        : { stdout: `mkdir: ${outside}: Read-only file system`, exitCode: 1 };
    }
    if (program !== "cat") return undefined;
    const missing = args.find((path) => this.read(path) === undefined);
    if (missing !== undefined)
      return { stdout: `cat: ${missing}: No such file or directory`, exitCode: 1 };
    const text = args.length ? args.map((path) => this.read(path)).join("") : (input ?? "");
    if (!output) return { stdout: text, exitCode: 0 };
    const before = output.append ? (this.read(output.path) ?? "") : "";
    return this.#write(output.path, before + text)
      ? { stdout: "", exitCode: 0 }
      : { stdout: `${output.path}: No such file or directory`, exitCode: 1 };
  }

  /**
   * An app call with the card body its `body_file` names read from these files, as the card tool
   * reads it from the task's card body folder, so the call is recorded and scored with its body. A
   * file the shell never wrote, or one outside that folder, is left for the tool to refuse.
   */
  withCardBody(tool: string, args: Record<string, unknown>): Record<string, unknown> {
    if (tool !== "emit_card" || typeof args.body_file !== "string" || args.body !== undefined)
      return args;
    const file = posix.resolve(SERVED_FOLDERS.cardBodiesDir, args.body_file);
    const body = file.startsWith(`${SERVED_FOLDERS.cardBodiesDir}/`) ? this.read(file) : undefined;
    if (body === undefined) return args;
    const { body_file: _read, ...rest } = args;
    return { ...rest, body };
  }

  /**
   * A task command's words with each file they name (`--<flag>-file F`, `--<flag> @F`, `--input F`)
   * given inline, since the bridge reads files from the real disk. `properties` is the verb's tool's
   * own fields: a flag that is a field ending in `_file` keeps its path, and `@` starts a path only
   * for a field that is not plain text, as the bridge reads it.
   */
  inline(words: readonly string[], properties: Record<string, { type?: unknown }>): string[] {
    const fields = new Map(Object.entries(properties).map(([name, schema]) => [fieldToFlag(name), schema]));
    const out: string[] = [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i]!;
      const eq = word.startsWith("--") ? word.indexOf("=") : -1;
      const flag = (eq > 0 ? word.slice(0, eq) : word).replaceAll("_", "-");
      const value = eq > 0 ? word.slice(eq + 1) : words[i + 1];
      const given = word.startsWith("--") && value !== undefined ? this.#given(flag, value, fields) : undefined;
      out.push(given ?? word);
      if (given !== undefined && eq < 0) i++;
    }
    return out;
  }

  #given(flag: string, value: string, fields: Map<string, { type?: unknown }>): string | undefined {
    const at = value.startsWith("@");
    if (flag === "--input") {
      const text = this.read(at ? value.slice(1) : value);
      return text === undefined ? undefined : `${flag}=${text}`;
    }
    const field = fields.get(flag);
    if (field) {
      const text = at && field.type !== "string" ? this.read(value.slice(1)) : undefined;
      return text === undefined ? undefined : `${flag}=${text}`;
    }
    const base = flag.endsWith("-file") ? flag.slice(0, -"-file".length) : undefined;
    const owner = base === undefined ? undefined : fields.get(base);
    const text = owner ? this.read(value) : undefined;
    if (text === undefined) return undefined;
    // A list read from a file is JSON, which only its -json flag takes inline.
    return `${base}${owner!.type === "array" ? "-json" : ""}=${text}`;
  }
}
