import {
  digestsFrom,
  type PersonalResourceDigests,
  personalPluginSource,
  personalResources,
} from "../session/personalResources";
import { projectSkillNames } from "../session/projectResources";
import type { SessionSpec } from "../session/session";
import { claimStagingFolder, type StagingFolder } from "../session/stagingFolders";
import {
  type ClaudeProjectResources,
  claudePersonalHome,
  claudeProjectResources,
} from "./claudeProjectResources";

type OpeningInstructions = {
  id: string;
  kept: Pick<ClaudeProjectResources, "instructions" | "skippedText" | "personalInstructions">;
};

/**
 * The instructions and skills a rolling coding session's conversation opened
 * with, and the folder its attaches stage the skills in: a client attached
 * later under the same id is served the same instructions.
 */
export class ClaudeOpeningResources {
  /** The person's own resources the last attach read in full, for the record's stamp. */
  private digests: PersonalResourceDigests | undefined;
  /**
   * The instructions the session id opened with; a renewal's new id takes
   * fresh ones. An attach's reading becomes the opening only once the client
   * took a prompt with it, so a start that failed leaves a retry reading anew.
   */
  private opening: OpeningInstructions | undefined;
  private candidate: OpeningInstructions | undefined;
  /** This session's own folder for the skills its attaches stage, held until it retires. */
  private staging: StagingFolder | undefined;

  constructor(
    private readonly spec: SessionSpec,
    private readonly env: NodeJS.ProcessEnv,
    private readonly note: (line: string) => void,
  ) {}

  get personalDigests(): PersonalResourceDigests | undefined {
    return this.digests;
  }

  /** What an attach serves the conversation `id` answers, read again after each wait. */
  async read(id: () => string): Promise<ClaudeProjectResources | undefined> {
    const shape = this.spec.shape;
    if (this.spec.builtins !== "coding" || shape.turns !== "rolling") return undefined;
    // Attaches take turns, so this session's own folder is rebuilt by one at a time.
    this.staging ??= await claimStagingFolder(shape.record.dir);
    const { project, personalDigests } = await claudeProjectResources(
      this.spec,
      claudePersonalHome(this.spec, this.env),
      this.staging.dir,
      this.note,
    );
    const opening = this.opening;
    if (opening?.id === id()) {
      // A reattach under the same id serves the instructions the conversation
      // opened with, as the installed client restores its recorded opening
      // prompt; the SDK's client takes what this attach sends, and a changed
      // file would otherwise rewrite a prompt the cache and history depend on.
      const {
        instructions: _instructions,
        skippedText: _skipped,
        personalInstructions: _personal,
        ...staged
      } = project;
      return { ...staged, ...opening.kept };
    }
    const { instructions, skippedText, personalInstructions } = project;
    this.candidate = {
      id: id(),
      kept: {
        ...(instructions ? { instructions } : {}),
        ...(skippedText ? { skippedText } : {}),
        ...(personalInstructions !== undefined ? { personalInstructions } : {}),
      },
    };
    this.digests = personalDigests;
    return project;
  }

  /** The client took a prompt under `id`: what its attach read is the conversation's opening. */
  tookPrompt(id: string): void {
    if (this.candidate?.id === id) this.opening = this.candidate;
    this.candidate = undefined;
  }

  /** The person's own resources as they stand now; none when the session is not served them. */
  async currentPersonal(): Promise<PersonalResourceDigests | undefined> {
    if (!this.spec.personalResources) return undefined;
    const { names, partial } = await projectSkillNames(this.spec);
    const { digests } = personalResources(
      claudePersonalHome(this.spec, this.env),
      names,
      await personalPluginSource(this.spec),
    );
    return digestsFrom(digests, partial);
  }

  /** The session's client has exited: the next session of the task removes the folder. */
  release(): void {
    this.staging?.release();
  }
}
