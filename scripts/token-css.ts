/**
 * The token stylesheets as they draw with no look: each look input (`LOOK_INPUTS`, src/shared/themeLook.ts) replaced
 * by the fallback written beside it. A reader that takes a token's number needs this, since a browser resolves the
 * fallback and a script does not.
 */
export function withoutLookInputs(css: string): string {
  const input =
    /var\(--(?:corners-pill|corners|edge-light|halo|field-line|focus-line|bar-width|bar-color-hover|bar-color), ((?:[^()]|\([^()]*\))+)\)/g;
  return css
    .replace(input, "$1")
    .replace(/calc\(\s*(-?[\d.]+(?:px)?)\s*\*\s*1\s*\)/g, "$1");
}
