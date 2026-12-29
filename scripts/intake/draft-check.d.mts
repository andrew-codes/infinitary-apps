export const DEFAULT_PAGE_PATH: string;
export const DEFAULT_REPO: string;
export const DEFAULT_DOCS_ORIGIN: string;
export interface MethodTemplates {
  crewmateLine: string;
  alphaSentence: string;
  issueTemplate: string;
  pullTemplate: string;
  releasedMark: string;
  /** The words that end a reply turning an idea down, asking its author what the crew missed. */
  invitation: string;
}
export function readMethodTemplates(pagePath?: string): MethodTemplates;
export function renderThankYouBody(options: {
  templates: MethodTemplates;
  itemKind: "issue" | "pull";
  author: string;
  release: string;
  releaseUrl: string;
  reproducedOn?: string;
  prerelease?: boolean;
}): string;
export function renderWelcomeRelease(options: { author: string; release: string; releaseUrl: string; prerelease?: boolean; pagePath?: string }): string | null;
export function renderBugWelcome(options: { author: string; reproducedOn?: string; seen?: string; repo?: string; pagePath?: string }): string;
/** The reply with the page's `@author` placeholder replaced by the item author's login. */
export function fillAuthor<T>(body: T, author: string | null | undefined): T;
export function mayWelcomeBug(labels: readonly string[]): boolean;
export interface DraftProblem {
  check: string;
  message: string;
}
export interface DraftCheckResult {
  ok: boolean;
  disposition: string | null;
  problems: DraftProblem[];
}
export function checkDraft(options: {
  draft: string;
  author?: string;
  itemKind?: "issue" | "pull";
  noMark?: boolean;
  prerelease?: boolean;
  thankYou?: boolean;
  welcomeRelease?: boolean;
  release?: string;
  releaseUrl?: string;
  reproducedOn?: string;
  allowAnswerParagraph?: boolean;
  /** Whether the item reads as a bug; its pull-request-welcome reply is then held to the page's words and `labels`. */
  bug?: boolean;
  labels?: readonly string[];
  /** Whether the maintainer's own words name this issue as one that welcomes a pull request, which stands in for the line or file an idea's reply names. */
  maintainerNamed?: boolean;
  /** Whether the maintainer stopped work the crew had promised, whose declined reply asks its author nothing. */
  stopped?: boolean;
  repo?: string;
  docsOrigin?: string;
  pagePath?: string;
  strategyRef?: string;
  strategyFile?: string;
  strategyQuotes?: readonly string[];
  cwd?: string;
}): DraftCheckResult;
