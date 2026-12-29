import { type DriverCommand, execArgs } from "./client.ts";

/**
 * Git's address for a repository inside, reached through a driver's exec face
 * alone. Git starts the driver itself, so its `ext` transport must be allowed
 * for that one command (`protocol.ext.allow=always`). `options` are git's own,
 * for the side that runs inside.
 */
export function gitAddress(
  driver: Pick<DriverCommand, "command" | "args">,
  id: string,
  path: string,
  options: readonly string[] = [],
): string {
  // Git splits the address at its spaces and reads % as the start of a mark of its own.
  const word = (text: string) => text.replaceAll("%", "%%").replaceAll(" ", "% ");
  const words = [driver.command, ...driver.args, ...execArgs(id, ["git", ...options])].map(word);
  return `ext::${[...words, "%s", word(path)].join(" ")}`;
}
