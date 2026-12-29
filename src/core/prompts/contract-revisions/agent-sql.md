# A read-only query over the record's views

INF-16650's plan, part 1 (`agent-sql`), which the captain approved with "Approve and build": agents count, group and join across the record in one call instead of reading tasks one at a time or hand-running SQLite on the record's file.

What changed for the first mate:

- Where its seat serves commands, `infinitary-task-axi` gains the verb `sql` (`--query`, repeatable `--param`): one read-only SELECT over the record's published views but `v_feed_v1`, answered as a table of at most 8,000 characters cut at a whole row.
  It has no typed tool, so a seat served tools is unchanged.
- Its description says when to call it (counting, grouping, summing or joining across many tasks) and when not to (one task's facts through `tasks --key`, words through `tasks --text`); its `--query` field names the caps, the reader placeholder and each view with its columns, read from `views.ts`, which only `--help --full` gives whole.
- A cut answer's help says to count or sum with GROUP BY, page with LIMIT and OFFSET, or have a crewmate write every row to a file with its `--out`.

Homes: the `sql` tool's description and its `query` and `param` field descriptions (`src/core/pi/sqlTool.ts`), the answer's help (`src/core/sql/agentSqlAnswers.ts`), and the command's line in the commands list (`src/core/axi/appToolRegistry.ts`).
The core is unchanged.
