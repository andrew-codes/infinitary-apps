/**
 * Which answer a use card's action gives, written at the start of its pass
 * (`allow-once:<id>`), so a window on another computer knows which answer to
 * sign with its own key (docs/secrets.md, "Remote decisions").
 */
export const SECRET_USE_ANSWERS = [
  "allow-once",
  "deny",
  "allow-short",
  "allow-always",
  "allow-task",
  /** Hands the secret to a connection for good; an app that does not know it says where to press. */
  "allow-give",
] as const;
export type SecretUseAnswer = (typeof SECRET_USE_ANSWERS)[number];

export function secretUseAnswerOf(pass: string): SecretUseAnswer | undefined {
  const kind = pass.slice(0, pass.indexOf(":"));
  return (SECRET_USE_ANSWERS as readonly string[]).includes(kind)
    ? (kind as SecretUseAnswer)
    : undefined;
}
