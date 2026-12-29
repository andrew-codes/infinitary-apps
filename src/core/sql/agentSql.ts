import type { SqlAnswer } from "@shared/personal/contracts";
import { SQL_AGENT_LIMITS, SQL_AGENT_VIEWS, sqlQuerySchema, sqlRefusal } from "@shared/sql";
import { boundParams } from "./agentSqlAnswers";
import type { AgentHolds } from "./sqlProtocol";
import { SqlService } from "./sqlService";

/**
 * The first mate's and crewmates' read-only query over the record's views
 * (docs/ui-plugins.md, "Agents' queries"): one SELECT, run on the agents'
 * own query process (`SqlService`, form "agents"), reaching every view an
 * agent may read (`SQL_AGENT_VIEWS`) and no other. Which tasks' words the
 * views hold back is worked out as each query is sent, by the task graph that
 * owns the rule (`TaskGraph.readerHeld`), with the mark of the record it
 * read (`agentHeldMark`), and goes with the query.
 */
export type AgentSqlInput = {
  /** The one SELECT. */
  query: string;
  /** A value for each `?`, as the command line wrote it (`boundParams`). */
  param?: readonly string[];
};

/**
 * The agents' query process: a `SqlService` of its own beside the panels', so
 * a slow agent query never delays a panel's.
 */
export function newAgentSqlService(
  spawner: ConstructorParameters<typeof SqlService>[0]["spawner"],
  databasePath: string,
): SqlService {
  return new SqlService({
    spawner,
    databasePath,
    form: "agents",
    timeMs: SQL_AGENT_LIMITS.timeMs,
    idleMs: SQL_AGENT_LIMITS.idleMs,
    log: (message) => console.warn(`[infinitary] agent sql: ${message}`),
  });
}

export class AgentSql {
  constructor(
    private readonly options: {
      service: Pick<SqlService, "query">;
      holds: () => AgentHolds;
    },
  ) {}

  async query(input: AgentSqlInput): Promise<SqlAnswer> {
    const parsed = sqlQuerySchema.safeParse({
      sql: input.query,
      params: boundParams(input.param),
    });
    if (!parsed.success) {
      // i18n-exempt: served to agents in English
      return sqlRefusal("sql_invalid", parsed.error.issues[0]?.message ?? "an invalid query");
    }
    return this.options.service.query(
      { sql: parsed.data.sql, params: parsed.data.params ?? [], views: [...SQL_AGENT_VIEWS] },
      this.options.holds,
    );
  }
}
