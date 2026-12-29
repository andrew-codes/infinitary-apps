import { encode } from "@toon-format/toon";
import { Type } from "typebox";
import { boundTool } from "../session/tools";
import {
  READ_MAX_LINES,
  readProjectFile,
  SEARCH_MAX_RESULTS,
  SEARCH_SKIPPED_FOLDERS,
  searchProject,
} from "../workspace/projectReads";

/**
 * The first mate's reads of a project's folder (docs/axi-commands.md, "The
 * first mate's commands"). When to read rather than hand the ask on is
 * the first mate's judgment, said once, in the read's own description.
 */

export const READ_PROJECT_FILE_TOOL = "read_project_file";
export const SEARCH_PROJECT_TOOL = "search_project";

/** A registered project's folder on this computer, by its repo id or its name. */
export type ProjectFolderOf = (project: string) => { name: string; path: string } | undefined;

type RepoView = { id: string; name: string; path: string };

/** A project's folder in `repos`, by its repo id or, whatever its case, its name. */
export function projectFolders(repos: {
  get(id: string): RepoView | undefined;
  list(): readonly RepoView[];
}): ProjectFolderOf {
  return (project) => {
    const named = project.trim().toLowerCase();
    return repos.get(project) ?? repos.list().find((repo) => repo.name.toLowerCase() === named);
  };
}

const PROJECT_PARAM = Type.String({
  description: "The project's repo id from the context block, or its name",
});

// i18n-exempt: tool answers served to the first mate
function folderOf(lookup: ProjectFolderOf, project: string): { name: string; path: string } {
  const found = lookup(project);
  if (!found)
    throw new Error(
      `No project "${project}"; name one by its repo id from the context block or its name.`,
    );
  return found;
}

export function createProjectReadTools(lookup: ProjectFolderOf) {
  const read = boundTool({
    name: READ_PROJECT_FILE_TOOL,
    label: "Read a project file",
    // i18n-exempt: served to the first mate in English
    description: [
      "Read a text file in a project's folder yourself.",
      "When the ask names its files, or a few reads settle it, read them and answer it on your own card; a wider survey, anything that changes a file and anything that needs a program run go to a crewmate as before.",
      `It only reads, only inside the project's folder, at most ${READ_MAX_LINES} lines at a time: give from and to for a part of a longer file.`,
      "The project's own instructions file, such as AGENTS.md, is not read for you: read it too when the answer depends on how the project works.",
    ].join(" "),
    parameters: Type.Object({
      project: PROJECT_PARAM,
      path: Type.String({ description: "The file's path in the project's folder" }),
      from: Type.Optional(
        Type.Integer({ minimum: 1, description: "The first line to read; 1 when absent" }),
      ),
      to: Type.Optional(
        Type.Integer({ minimum: 1, description: "The last line to read; the end when absent" }),
      ),
    }),
    run: async ({ project, path, from, to }) => {
      const folder = folderOf(lookup, project);
      const got = await readProjectFile(folder.path, path, {
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
      });
      const width = String(Math.max(got.to, 1)).length;
      const lines = got.lines.map(
        (line, index) => `${String(got.from + index).padStart(width)}\t${line}`,
      );
      const span =
        got.lines.length === 0
          ? `none from ${got.from}`
          : `${got.from}-${got.to}${got.total !== undefined ? ` of ${got.total}` : ""}`;
      const head = encode({ project: folder.name, path: got.path, lines: span });
      // i18n-exempt: served to the first mate in English
      const next =
        got.total === undefined
          ? [
              `help: ${got.capped ? "stopped at this read's cap; " : ""}read on with --from ${got.to + 1}`,
            ]
          : [];
      return { text: [head, ...lines, ...next].join("\n") };
    },
  });
  const search = boundTool({
    name: SEARCH_PROJECT_TOOL,
    label: "Search a project",
    // i18n-exempt: served to the first mate in English
    description: [
      "Search a project's folder for the few files an ask turns on: file names by a glob pattern, file text by a regular expression, or both, for text in the files whose names match.",
      `It only reads, never follows a link, skips ${SEARCH_SKIPPED_FOLDERS.join(" and ")} and lists at most ${SEARCH_MAX_RESULTS} results; give under to search one folder.`,
    ].join(" "),
    parameters: Type.Object({
      project: PROJECT_PARAM,
      names: Type.Optional(
        Type.String({
          description:
            "A glob pattern, such as *.md or src/**/*.ts; with no / it matches a file's own name",
        }),
      ),
      text: Type.Optional(
        Type.String({
          description:
            "A regular expression a matching line holds; start it with (?i) to match in any case",
        }),
      ),
      under: Type.Optional(
        Type.String({
          description: "A folder in the project to search; the whole folder when absent",
        }),
      ),
    }),
    run: async ({ project, names, text, under }) => {
      const folder = folderOf(lookup, project);
      const found = await searchProject(folder.path, {
        ...(names !== undefined ? { names } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(under !== undefined ? { under } : {}),
      });
      const body = text
        ? found.matches.length > 0
          ? encode({ matches: found.matches })
          : // i18n-exempt: served to the first mate in English
            "0 matching lines"
        : found.files.length > 0
          ? encode({ files: found.files })
          : // i18n-exempt: served to the first mate in English
            "0 files";
      // i18n-exempt: served to the first mate in English
      const notes = [
        ...(found.stopped === "results"
          ? [`help: stopped at ${SEARCH_MAX_RESULTS} results; narrow the pattern or give under`]
          : found.stopped === "entries"
            ? ["help: stopped before the end of a large folder; give under to search one part"]
            : found.stopped === "time"
              ? [
                  "help: the expression ran out of time before the search ended; give under or names to search fewer files, or a simpler expression",
                ]
              : []),
        ...(found.skippedLarge.length > 0
          ? [`skipped, too large to search: ${found.skippedLarge.join(", ")}`]
          : []),
      ];
      return { text: [encode({ project: folder.name }), body, ...notes].join("\n") };
    },
  });
  return [read, search] as const;
}
