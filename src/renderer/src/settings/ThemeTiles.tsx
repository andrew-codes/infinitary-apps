import {
  BUILT_IN_THEME_IDS,
  BUILT_IN_THEMES,
  builtInTheme,
  shippedTokens,
  shownTheme,
  themeOf,
} from "@shared/colorThemes";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { LOOK_VALUES, type ThemeLook } from "@shared/themeLook";
import { type CSSProperties, useState } from "react";
import { mainMessageRefusal } from "../app/composer";
import { useShellStore } from "../app/store";
import { Button } from "../design";

/** How many tiles fill one row of the widest Settings page. */
const ONE_ROW = 7;

type Tile = { value: string; label: string; tokens: Record<string, string>; corners?: string };

/** A corner of the small window, in the theme's own proportion whatever the window wears. */
const swatchCorner = (px: number, corners = "1") => `calc(${px}px * ${corners})`;

const LOOK_WORDS: Record<keyof ThemeLook, () => string> = {
  corners: m.settingsAppearanceThemeLookCorners,
  lines: m.settingsAppearanceThemeLookLines,
  glow: m.settingsAppearanceThemeLookGlow,
  quietText: m.settingsAppearanceThemeLookQuietText,
  scrollBar: m.settingsAppearanceThemeLookScrollBar,
};

/** The unseen radio a tile holds; the tile draws its focus (design/styles.css). */
const UNSEEN: CSSProperties = {
  position: "absolute",
  inset: 0,
  opacity: 0,
  margin: 0,
  cursor: "inherit",
  appearance: "none",
};

function tileStyle(checked: boolean): CSSProperties {
  return {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: "var(--space-2)",
    padding: "var(--space-2)",
    borderRadius: "var(--radius-m)",
    border: `1px solid ${checked ? "var(--accent)" : "var(--line-1)"}`,
    background: checked ? "var(--accent-dim)" : "transparent",
    cursor: "pointer",
    minWidth: 0,
  };
}

/**
 * A small window in the tile's own colors, corners and lines, drawn whatever
 * the window wears: its background, a card with a line of text, and the calm, working and
 * person's colors (docs/themes.md).
 */
function Swatch({ tokens, corners }: Pick<Tile, "tokens" | "corners">) {
  const dot = (color: string | undefined): CSSProperties => ({
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: color,
  });
  return (
    <span
      aria-hidden="true"
      style={{
        display: "flex",
        alignItems: "flex-end",
        height: 44,
        padding: 6,
        borderRadius: swatchCorner(6, corners),
        background: tokens["--bg-0"],
        border: `1px solid ${tokens["--line-1"]}`,
      }}
    >
      <span
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "5px 6px",
          borderRadius: swatchCorner(4, corners),
          background: tokens["--bg-2"],
        }}
      >
        <span
          style={{
            flex: 1,
            height: 3,
            borderRadius: swatchCorner(2, corners),
            background: tokens["--fg-1"],
          }}
        />
        <span style={dot(tokens["--accent"])} />
        <span style={dot(tokens["--hot"])} />
        <span style={dot(tokens["--captain"])} />
      </span>
    </span>
  );
}

/**
 * Describe your own (docs/themes.md, "Your own themes"): home, with the
 * message box starting the ask to the first mate and the caret after it,
 * for the person to describe the look. Nothing is sent from here. Refused,
 * as Go to the main message is, while the box is held.
 */
function describeOwnTheme(): void {
  const shell = useShellStore.getState();
  if (mainMessageRefusal(shell) !== null) return;
  shell.focusMainMessage();
  shell.beginDraft(m.settingsAppearanceThemeOwnDraft());
}

/**
 * The Theme row's choices as one group of tiles: Dark, Light, each built-in
 * theme under its maker's name, then the person's own under Yours, each
 * under the name they gave it. They are native radios of one name, so the
 * arrow keys move the pick and every pick applies at once. Below them,
 * Remove takes away the own theme the window wears, and Describe your own
 * starts the ask to the first mate. `picksOnly`, as on the phone layout,
 * shows every tile and leaves those buttons out.
 */
export function ThemeTiles({ picksOnly = false }: { picksOnly?: boolean } = {}) {
  const theme = useShellStore((s) => s.theme);
  const colorTheme = useShellStore((s) => s.colorTheme);
  const own = useShellStore((s) => s.ownColorThemes);
  const setTheme = useShellStore((s) => s.setTheme);
  const setColorTheme = useShellStore((s) => s.setColorTheme);
  const removeOwn = useShellStore((s) => s.removeOwnColorTheme);
  const value = shownTheme(colorTheme, theme, own) ?? theme;
  const ownChosen = own.find((saved) => saved.id === value);
  const ownTiles: Tile[] = own.flatMap((saved) => {
    const worked = themeOf(saved.id, own);
    if (!worked) return [];
    const { "--corners": corners } = worked.look;
    return [
      {
        value: saved.id,
        label: saved.name,
        tokens: { ...worked.tokens, ...worked.look },
        ...(corners === undefined ? {} : { corners }),
      },
    ];
  });
  const look = ownChosen?.look;
  const sets = look ? LOOK_VALUES.filter((value) => look[value] !== undefined) : [];
  const tiles: Tile[] = [
    { value: "dark", label: m.settingsAppearanceThemeDark(), tokens: shippedTokens("dark") },
    { value: "light", label: m.settingsAppearanceThemeLight(), tokens: shippedTokens("light") },
    ...BUILT_IN_THEME_IDS.map((id) => ({
      value: id,
      label: BUILT_IN_THEMES[id].name,
      tokens: builtInTheme(id).tokens,
    })),
  ];
  const [all, setAll] = useState(false);
  // One row at the page's full width: Dark, Light, the worn theme, then the maker's order.
  const capped = !all && !picksOnly;
  const worn = tiles.findIndex((tile) => tile.value === value);
  const shown = capped
    ? tiles.filter((_, index) => index < ONE_ROW - (worn >= ONE_ROW ? 1 : 0) || index === worn)
    : tiles;
  const tile = (tile: Tile) => {
    const checked = tile.value === value;
    return (
      <label key={tile.value} data-theme-tile={tile.value} style={tileStyle(checked)}>
        <input
          type="radio"
          name="appearance-theme"
          value={tile.value}
          checked={checked}
          onChange={() => {
            if (checked) return;
            if (tile.value === "dark" || tile.value === "light") setTheme(tile.value);
            else setColorTheme(tile.value);
          }}
          style={UNSEEN}
        />
        <Swatch tokens={tile.tokens} corners={tile.corners} />
        <span
          style={{
            fontFamily: "var(--font-ui)",
            fontSize: "var(--text-xs)",
            fontWeight: 500,
            color: checked ? "var(--fg-1)" : "var(--fg-2)",
            // A name is never cut short: a long one, or one at a larger Size, wraps.
            overflowWrap: "anywhere",
          }}
        >
          {tile.label}
        </span>
      </label>
    );
  };
  return (
    <>
      <div
        role="radiogroup"
        aria-label={m.settingsAppearanceTheme()}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(124px, 1fr))",
          gap: "var(--space-2)",
          marginTop: "var(--space-3)",
        }}
      >
        {shown.map(tile)}
        {ownTiles.length > 0 && (
          <span
            data-theme-yours=""
            style={{
              gridColumn: "1 / -1",
              marginTop: "var(--space-2)",
              fontFamily: "var(--font-ui)",
              fontSize: "var(--text-xs)",
              fontWeight: 500,
              color: "var(--fg-3)",
            }}
          >
            {m.settingsAppearanceThemeYours()}
          </span>
        )}
        {ownTiles.length > 0 && (
          <span
            data-theme-yours-note=""
            style={{
              gridColumn: "1 / -1",
              fontFamily: "var(--font-ui)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-3)",
            }}
          >
            {m.settingsAppearanceThemeYoursNote()}
          </span>
        )}
        {ownTiles.map(tile)}
        {sets.length > 0 && (
          <span
            data-theme-look=""
            style={{
              gridColumn: "1 / -1",
              fontFamily: "var(--font-ui)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-2)",
            }}
          >
            {m.settingsAppearanceThemeLook({
              values: formatList(sets.map((value) => LOOK_WORDS[value]())),
            })}
          </span>
        )}
      </div>
      {!picksOnly && (
        <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
          {ownChosen && (
            <span data-theme-own-remove="">
              <Button
                variant="secondary"
                aria-description={m.settingsAppearanceThemeOwnRemoveNamed({ name: ownChosen.name })}
                onClick={() => removeOwn(ownChosen.id)}
              >
                {m.settingsAppearanceThemeOwnRemove()}
              </Button>
            </span>
          )}
          <Button
            variant="secondary"
            aria-expanded={all}
            data-theme-all=""
            onClick={() => setAll(!all)}
          >
            {all
              ? m.settingsAppearanceThemeFewer()
              : m.settingsAppearanceThemeAll({ count: tiles.length })}
          </Button>
          <span data-theme-own-describe="">
            <Button variant="secondary" onClick={describeOwnTheme}>
              {m.settingsAppearanceThemeOwnDescribe()}
            </Button>
          </span>
        </div>
      )}
    </>
  );
}
