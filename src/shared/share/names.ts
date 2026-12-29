/**
 * A name someone typed for themselves, the author's on the card or a viewer's on a note, as the page draws it
 * (docs/card-links.md, "Votes"): without Unicode's direction controls (the Bidi_Control property: embeddings,
 * overrides, isolates and marks), and with control characters and line and paragraph separators as spaces.
 * A stray isolate end or a paragraph separator would end the isolate the page draws a name in, and an override after
 * it would turn the words beside the name around (INF-15133). Undefined when nothing else is left.
 */
export function typedName(name: string | undefined): string | undefined {
  const kept = name
    ?.replace(/\p{Bidi_Control}/gu, "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .trim();
  return kept || undefined;
}
