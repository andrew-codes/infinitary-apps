import { servedNumber } from "@shared/i18n/format";
import type { SqlAnswer } from "@shared/personal/contracts";
import { isSqlRefusal, SQL_AGENT_VIEWS, SQL_LIMITS } from "@shared/sql";
import { type Static, Type } from "typebox";
import { appTool } from "../axi/appToolWords";
import { boundTool, callWithSignal, crewmateTool } from "../session/tools";
import type { AgentSql, AgentSqlInput } from "../sql/agentSql";
import {
  CELL_CHARACTERS,
  SERVED_CHARACTERS,
  type SqlSeat,
  servedSqlRows,
  writeSqlRows,
} from "../sql/agentSqlAnswers";
import { PUBLISHED_VIEWS } from "../storage/views";

/**
 * `sql`: one read-only SELECT over the record's views, for the first mate and
 * crewmates (docs/ui-plugins.md, "Agents' queries"). It is served only as a
 * command, `infinitary-task-axi sql`, as every bridged tool is. When to call
 * it, rather than the tasks query, is said once, in its description.
 */

export const SQL_TOOL_NAME = "sql";

/** Each view an agent reads, with its columns, as its help's `--full` lists them. */
function viewCatalog(): string {
  const columns = new Map(PUBLISHED_VIEWS.map((view) => [view.name, view.columns]));
  return SQL_AGENT_VIEWS.map((name) => `${name} (${(columns.get(name) ?? []).join(", ")})`).join(
    "; ",
  );
}

/** It is served only as a command, so it names the tasks query as one. */
// i18n-exempt: served to agents in English
const DESCRIPTION = () =>
  [
    "Run one read-only SELECT over the record's views and read its rows as a table.",
    "Call it to count, group, sum or join across many tasks, their events, usage, links or tags, such as merged tasks per project last week, in one call.",
    `For one task's facts use \`${appTool("tasks")} --key\`, and to find tasks by their words \`${appTool("tasks")} --text\`.`,
    `An answer shows at most ${servedNumber(SERVED_CHARACTERS)} characters, cut at a whole row, and each cell at most ${CELL_CHARACTERS}: let SQL do the counting.`,
  ].join(" ");

/** Concise help cuts at the first sentence, so that sentence names every view. */
// i18n-exempt: served to agents in English
const QUERY_DESCRIPTION = () =>
  [
    `One SELECT, each param a ?, over these views: ${SQL_AGENT_VIEWS.join(", ")}.`,
    `It is at most 4 KB, names each view exactly as written below, runs for at most 2 seconds and answers at most ${servedNumber(SQL_LIMITS.rows)} rows or ${SQL_LIMITS.resultBytes / 1024} KB.`,
    "Times are milliseconds since 1970 (closed_at > ? with a param), and a value an unsafe data reader wrote reads (reader words: read <KEY> by key).",
    `The views and their columns: ${viewCatalog()}.`,
  ].join(" ");

const PARAM_DESCRIPTION =
  // i18n-exempt: served to agents in English
  "A value for each ?, in order. One that reads as a plain number with no leading zero, such as 7 or -1.5, binds as a number, and any other as text.";

const OUT_DESCRIPTION =
  // i18n-exempt: served to agents in English
  "A file for every row, as JSON lines. The query writes every row it answered there instead of showing them, at a path inside your working copy or your temporary folder.";

function parameters(files: boolean) {
  return Type.Object({
    query: Type.String({
      minLength: 1,
      maxLength: SQL_LIMITS.textBytes,
      description: QUERY_DESCRIPTION(),
    }),
    param: Type.Optional(
      Type.Array(Type.String({ maxLength: SQL_LIMITS.paramBytes }), {
        maxItems: SQL_LIMITS.params,
        description: PARAM_DESCRIPTION,
      }),
    ),
    ...(files
      ? { out: Type.Optional(Type.String({ minLength: 1, description: OUT_DESCRIPTION })) }
      : {}),
  });
}

const CREWMATE_PARAMETERS = parameters(true);
const FIRSTMATE_PARAMETERS = parameters(false);

/** Where a crewmate's `--out` may write: its working copy and its temporary folder. */
export type SqlOutPlaces = { cwd?: string | undefined; tempDir?: string | undefined };

async function answered(
  ask: (input: AgentSqlInput) => SqlAnswer | Promise<SqlAnswer>,
  input: AgentSqlInput,
  seat: SqlSeat,
  out?: { path: string; places: SqlOutPlaces },
): Promise<string> {
  const answer = await ask(input);
  if (isSqlRefusal(answer)) throw new Error(answer.message);
  if (!out) return servedSqlRows(answer, seat);
  const roots = [out.places.cwd, out.places.tempDir].filter((p): p is string => !!p);
  const cwd = out.places.cwd ?? out.places.tempDir;
  // i18n-exempt: served to agents in English
  if (!cwd)
    throw new Error("--out needs a working copy or a temporary folder, and this task has neither.");
  return writeSqlRows(answer, out.path, { cwd, roots });
}

function inputOf(params: { query: string; param?: string[] | undefined }): AgentSqlInput {
  return { query: params.query, ...(params.param ? { param: params.param } : {}) };
}

/**
 * The crewmate's `sql`, bound where the task has an `onSql`: on this Mac the
 * agents' query, on a computer that runs work the home asked for its rows
 * (`inf:work:sql`), which that computer then shows or writes itself.
 */
export const SQL_TOOL = crewmateTool({
  name: SQL_TOOL_NAME,
  // i18n-exempt: a tool label served to agents
  label: "Query the record",
  description: DESCRIPTION(),
  parameters: CREWMATE_PARAMETERS,
  bind: ({ onSql, cwd, tempDir }) =>
    onSql &&
    (async (params: Static<typeof CREWMATE_PARAMETERS>, signal) => {
      const ask = (input: AgentSqlInput) => callWithSignal(onSql, [input], signal);
      const out =
        typeof params.out === "string" ? { path: params.out, places: { cwd, tempDir } } : undefined;
      return { text: await answered(ask, inputOf(params), "crewmate", out) };
    }),
});

/** The first mate's `sql`, which writes no file: it counts in SQL or hands an export to a crewmate. */
export function createFirstmateSqlTool(sql: Pick<AgentSql, "query">) {
  return boundTool({
    name: SQL_TOOL_NAME,
    // i18n-exempt: a tool label served to agents
    label: "Query the record",
    description: DESCRIPTION(),
    parameters: FIRSTMATE_PARAMETERS,
    run: async (params: Static<typeof FIRSTMATE_PARAMETERS>) => ({
      text: await answered((input) => sql.query(input), inputOf(params), "firstmate"),
    }),
  });
}
