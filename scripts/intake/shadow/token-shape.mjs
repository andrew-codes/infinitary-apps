/**
 * Token-shaped strings, which no output of GitHub's intake shadow may hold (docs/outside-intake.md,
 * "On GitHub"). A match refuses the whole output before anything stores or prints it, so
 * a steered agent cannot carry a sign-in out through a digest, a draft or a verdict.
 */

/**
 * Each shape a sign-in or key takes in this project's reach. The Claude plan's own token is
 * `sk-ant-oat01-...`; the rest are the keys a runner, a contributor or a planted report could hold.
 * No shape starts at a word boundary: an agent can glue a token to the word before it.
 */
export const TOKEN_SHAPES = [
  { name: "anthropic", pattern: /sk-ant-[A-Za-z0-9_-]{16,}/ },
  // A key holds a digit and a capital, which keeps a lowercase slug such as "task-..." out.
  { name: "openai", pattern: /sk-(?!ant-)(?:proj-|svcacct-|admin-)?(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{32,}/ },
  { name: "github", pattern: /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/ },
  { name: "aws", pattern: /(?:AKIA|ASIA)[0-9A-Z]{16}/ },
  { name: "google", pattern: /AIza[0-9A-Za-z_-]{35}/ },
  { name: "slack", pattern: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "jwt", pattern: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./ },
  { name: "private-key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

/** The names of the shapes `text` holds, never the matched text itself. */
export function tokenShapes(text) {
  const value = String(text ?? "");
  return TOKEN_SHAPES.filter((shape) => shape.pattern.test(value)).map((shape) => shape.name);
}
