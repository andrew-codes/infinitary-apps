import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

/** A SKILL.md's own line, from its front matter as a crew session reads it; undefined when it gives none. */
export function skillLine(text: string): string | undefined {
  try {
    const { description } = parseFrontmatter(text).frontmatter;
    return typeof description === "string"
      ? description.replace(/\s+/g, " ").trim() || undefined
      : undefined;
  } catch {
    return undefined;
  }
}
