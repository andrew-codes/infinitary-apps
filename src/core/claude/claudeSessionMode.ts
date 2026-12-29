import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { FULL_ACCESS } from "@shared/approvalMode";
import type { SessionSpec } from "../session/session";
import { CLAUDE_BYPASS_TURNED_OFF_TEXT, CLAUDE_BYPASS_WITHHELD_TEXT } from "./claudeAccess";
import {
  type ClaudeModePolicy,
  type ClaudePermissionRead,
  claudeModeVerdict,
  claudeRequestedMode,
  OPEN_CLAUDE_MODE_POLICY,
} from "./claudePermissionMode";
import { autoModeSettings } from "./claudeSessionOptions";

/** What the mode reads of its session, and what it asks of it. */
type ModeSession = {
  connection: () => { query: Query; closing: boolean } | undefined;
  /** The next prompt starts a new client. */
  reopen: () => void;
  /** Cut the running turn, which reports `failure`. */
  interrupt: (failure: string, withheld?: "policy") => void;
  /** The account's policy leaves its sessions in a mode their work stops in. */
  withheld: () => void;
  note: (line: string) => void;
};

/**
 * The permission mode a rolling session's clients run in: what each is asked
 * for, and what the session does when one says it runs in another.
 */
export class ClaudeSessionMode {
  /**
   * The mode the newest client was asked for, from the policy read before it
   * started, which its init message confirms (`notePermissionMode`).
   */
  private permission: ClaudePermissionRead | undefined;
  /**
   * A client of this session turned bypass off although the policy read
   * before it started allowed it (`bypassTurnedOff`): every later client is
   * asked for the mode a policy turning bypass off allows (`sessionPolicy`).
   */
  private refused = false;

  constructor(
    private readonly spec: SessionSpec,
    private readonly session: ModeSession,
  ) {}

  get bypassRefused(): boolean {
    return this.refused;
  }

  /** What the client about to start is asked for, under the policy just read. */
  ask(policy: ClaudeModePolicy): ClaudePermissionRead {
    const role = this.spec.builtins === "coding" ? "crew" : "app-tools";
    const permission: ClaudePermissionRead = {
      requested: claudeRequestedMode(policy, role),
      role,
      policy,
    };
    this.permission = permission;
    return permission;
  }

  /**
   * The mode the client says it runs in, from its init message or when it
   * moves, against the mode the session asked for (`claudeRequestedMode`).
   * A Claude Code policy can put the session in another mode with no word
   * on the client's error output, and a client that does not run auto mode
   * on its model drops to ask-first mode the same way (docs/claude-client.md,
   * "A policy that turns bypass off"). A crewmate works in bypass, auto and
   * ask-first mode, since its action gate answers each prompt, unless it
   * asked for bypass, which hands the client no prompt answerer. A session
   * that asked for bypass and runs in another mode met a policy the read
   * before its start did not hold (`bypassTurnedOff`). In any other mode a
   * crewmate's turn stops with the reason, and its next prompt starts a
   * client that reads the mode again. The app's own tools carry an allow
   * rule (`CLAUDE_TOOL_SERVER_RULE`), so the first mate goes on in
   * ask-first mode unless the policy ignores that rule, and then reports
   * the policy.
   */
  notePermissionMode(mode: unknown): void {
    if (typeof mode !== "string") return;
    // Each init and status repeats the mode; the client's first report of it was judged.
    if (this.permission?.reported === mode) return;
    if (this.permission) this.permission.reported = mode;
    if (mode === "bypassPermissions") return;
    const permission = this.permission ?? {
      requested: "bypassPermissions" as const,
      role: this.spec.builtins === "coding" ? ("crew" as const) : ("app-tools" as const),
      policy: OPEN_CLAUDE_MODE_POLICY,
    };
    // i18n-exempt: a line of the session's log, never shown.
    this.session.note(
      `the client runs in permission mode ${mode}; it was asked for ${permission.requested}`,
    );
    const verdict = claudeModeVerdict(
      mode,
      permission.requested,
      permission.role,
      permission.policy,
    );
    if (verdict === "works") return;
    if (verdict === "bypass-turned-off") {
      this.bypassTurnedOff(permission);
      return;
    }
    this.session.withheld();
    if (this.spec.builtins !== "coding" || this.spec.fenced) return;
    this.session.reopen();
    this.session.interrupt(CLAUDE_BYPASS_WITHHELD_TEXT, "policy");
  }

  /**
   * The client turned bypass off although the policy read before it started
   * allowed it: a policy that reached the client after that read did, such
   * as a server-managed one it fetched as it started and kept no copy of
   * (docs/claude-client.md, "A policy that turns bypass off"). Every later
   * client of this session asks for what a policy turning bypass off
   * allows, from the next prompt. A crewmate's client has no prompt
   * answerer, so it moves to auto mode now and the turn goes on; a client
   * that will not move, or leaves auto mode again, stops the turn, and the
   * crewmate's retry starts a client whose prompts the action gate answers.
   * A fenced crewmate's reads and the app's own tools run in ask-first mode
   * as they are.
   */
  private bypassTurnedOff(permission: ClaudePermissionRead): void {
    this.refused = true;
    this.session.reopen();
    if (this.spec.builtins !== "coding" || this.spec.fenced) return;
    if (permission.movedToAuto) {
      this.session.interrupt(CLAUDE_BYPASS_TURNED_OFF_TEXT);
      return;
    }
    permission.movedToAuto = true;
    void this.moveToAuto();
  }

  private async moveToAuto(): Promise<void> {
    const connection = this.session.connection();
    if (!connection || connection.closing) return;
    // i18n-exempt: a line of the session's log, never shown.
    this.session.note(
      "a policy turned permission bypass off after the client started; asking it for auto",
    );
    const rules = (this.spec.approval?.() ?? FULL_ACCESS).autoReview;
    try {
      if (rules) await connection.query.applyFlagSettings(autoModeSettings(rules));
      await connection.query.setPermissionMode("auto");
    } catch (caught) {
      // i18n-exempt: a line of the session's log, never shown.
      this.session.note(`the client did not move to auto mode: ${String(caught)}`);
      if (this.session.connection() === connection)
        this.session.interrupt(CLAUDE_BYPASS_TURNED_OFF_TEXT);
    }
  }
}
