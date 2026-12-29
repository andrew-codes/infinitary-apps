import type { AppDatabase } from "../storage/db";
import { agentHeldMark } from "../storage/views";
import type { TaskService } from "../tasks/taskService";
import { AgentSql, newAgentSqlService } from "./agentSql";
import { SqlService } from "./sqlService";

/**
 * The home's two query processes, one for panels and one for agents, each
 * with its own read-only connection, started on its first query. The database
 * path goes to them and to no plugin.
 */
export function startHomeSql(options: {
  sqlProcess: ConstructorParameters<typeof SqlService>[0]["spawner"];
  databasePath: string;
  db: AppDatabase;
  tasks: TaskService;
}): { sql: SqlService; agentSqlService: SqlService; agentSql: AgentSql } {
  const { sqlProcess, databasePath, db, tasks } = options;
  const sql = new SqlService({
    spawner: sqlProcess,
    databasePath,
    log: (message) => console.warn(`[infinitary] sql: ${message}`),
  });
  const agentSqlService = newAgentSqlService(sqlProcess, databasePath);
  const agentSql = new AgentSql({
    service: agentSqlService,
    holds: () => ({ held: tasks.graph.readerHeld(), mark: agentHeldMark(db) }),
  });
  return { sql, agentSqlService, agentSql };
}
