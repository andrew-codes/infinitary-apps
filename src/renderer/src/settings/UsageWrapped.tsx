import * as m from "@shared/i18n/messages.generated";
import { USAGE_WRAPPED_PERIODS, type UsageWrappedQuery } from "@shared/usageWrapped";
import { wrappedDay } from "@shared/wrappedDoor";
import {
  drawnDays,
  LOOK_ROOM,
  placeChoices,
  presentNumbers,
  shownNumbers,
  swapNumbers,
  type UsageWrappedSaved,
  WRAPPED_COLORS,
  WRAPPED_DEFAULTS,
  WRAPPED_LOOKS,
  WRAPPED_NUMBERS,
  type WrappedColors,
  type WrappedLook,
  type WrappedNumber,
  wrappedChoices,
} from "@shared/wrappedPicture";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { base64Of } from "../cards/markedPictures";
import { Button, GroupedPills } from "../design";
import { useWrappedRead } from "./useWrappedRead";
import "./wrapped.css";
import { drawWrapped, PICTURE_HEIGHT, PICTURE_WIDTH, type WrappedPlace } from "./wrappedDraw";
import {
  COLOR_WORDS,
  figurePhrase,
  LOOK_WORDS,
  numberLabel,
  REFUSAL_WORDS,
  WRAPPED_PERIOD_WORDS,
  type WrappedFigure,
  wrappedFigure,
  wrappedFileName,
} from "./wrappedWords";

/** The longest name the picture takes; past it the words would shrink too small to read in a feed. */
const NAME_MAX = 40;

/** How long the options wait after the last change before they are saved, so typing a name saves once. */
const SAVE_AFTER_MS = 400;

/** The faces the picture draws in, loaded before the first drawing so it never falls back mid-way. */
// i18n-exempt: font names, not words
const FACES = [
  '500 40px "Space Grotesk"',
  '600 40px "Space Grotesk"',
  '700 40px "Space Grotesk"',
  '500 40px "JetBrains Mono"',
  '700 40px "JetBrains Mono"',
];

function fontStacks(): { ui: string; mono: string } {
  const style = getComputedStyle(document.documentElement);
  const script = (name: string) => style.getPropertyValue(name).trim();
  const ui = script("--font-script-ui");
  const mono = script("--font-script-mono");
  // i18n-exempt: font names, not words
  return {
    ui: `"Space Grotesk", ${ui ? `${ui}, ` : ""}system-ui, sans-serif`,
    mono: `"JetBrains Mono", ${mono ? `${mono}, ` : ""}ui-monospace, monospace`,
  };
}

async function pictureBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The picture did not draw");
  return blob;
}

/**
 * Usage's Wrapped view (docs/usage.md, "Wrapped"; the design skill's
 * `components/usage/Wrapped.prompt.md`): the picture on the left, drawn by
 * this computer from the `usage.wrapped` read, and its options on the right.
 * Each number on the picture is a button that opens a menu of the numbers
 * that can take its place. It opens on the options last saved with the
 * look, or the approved plan's look, colors and order before any; nothing is
 * uploaded or posted for the person.
 */
export function UsageWrapped({
  onClose,
}: {
  /** `escape` when Escape left the view, `back` for Back to Usage. */
  onClose: (by: "escape" | "back") => void;
}) {
  // Read once on opening: the view owns its options while open and saves them as they change.
  const [saved] = useState(() => wrappedChoices(useShellStore.getState().usageWrapped));
  const saveChoices = useShellStore((s) => s.setUsageWrapped);
  const [query, setQuery] = useState<UsageWrappedQuery>({ period: saved.period });
  const { read: shownRead, failure, tryAgain } = useWrappedRead(query);
  const [look, setLook] = useState<WrappedLook>(saved.look);
  const [colors, setColors] = useState<WrappedColors>(saved.colors);
  const [order, setOrder] = useState<readonly WrappedNumber[]>(saved.order);
  const [name, setName] = useState(saved.name);
  const [open, setOpen] = useState<number | null>(null);
  const [status, setStatus] = useState<{ words: string; tone?: "warn" } | null>(null);
  const [places, setPlaces] = useState<WrappedPlace[]>([]);
  const [faces, setFaces] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLElement>(null);
  const first = useRef<HTMLDivElement>(null);
  // The place whose control takes focus back after a menu closes.
  const refocus = useRef<number | null>(null);

  const focusOptions = () =>
    first.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  useEffect(focusOptions, []);

  // Opening by any door quiets the top bar's December door for the rest of the month.
  useEffect(() => {
    useShellStore.getState().markWrappedOpened(wrappedDay(Date.now()));
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all(FACES.map((face) => document.fonts.load(face)))
      .catch(() => undefined)
      .then(() => live && setFaces(true));
    return () => {
      live = false;
    };
  }, []);

  // The options not yet saved: a change waits SAVE_AFTER_MS, and leaving the view saves at once.
  const pending = useRef<UsageWrappedSaved | null>(null);
  const opened = useRef(true);
  useEffect(() => {
    if (opened.current) {
      opened.current = false;
      return;
    }
    const choices = { look, colors, period: query.period, name, order: [...order] };
    pending.current = choices;
    const timer = setTimeout(() => {
      pending.current = null;
      saveChoices(choices);
    }, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [look, colors, query.period, name, order, saveChoices]);
  useEffect(
    () => () => {
      if (pending.current) saveChoices(pending.current);
    },
    [saveChoices],
  );

  const present = useMemo(
    () => (shownRead ? presentNumbers(shownRead) : new Set<WrappedNumber>()),
    [shownRead],
  );
  const figures = useMemo(
    () =>
      shownRead
        ? shownNumbers(look, order, present).flatMap(
            (number) => wrappedFigure(number, shownRead) ?? [],
          )
        : [],
    [shownRead, look, order, present],
  );
  const ready = shownRead !== null && faces && figures.length > 0;
  // Every number the period has, drawn or not, for the list screen readers read beside the picture.
  const everyFigure = useMemo(
    () =>
      shownRead
        ? WRAPPED_NUMBERS.filter((number) => present.has(number)).flatMap(
            (number) => wrappedFigure(number, shownRead) ?? [],
          )
        : [],
    [shownRead, present],
  );

  useLayoutEffect(() => {
    if (!ready || !canvas.current || !shownRead) return;
    setPlaces(
      drawWrapped(canvas.current, {
        look,
        colors,
        read: shownRead,
        figures,
        name: name.trim(),
        fonts: fontStacks(),
        lang: document.documentElement.lang || "en",
      }),
    );
  }, [ready, look, colors, shownRead, figures, name]);

  useEffect(() => {
    const place = refocus.current;
    if (place === null || open !== null) return;
    refocus.current = null;
    root.current?.querySelector<HTMLElement>(`[data-wrapped-place="${place}"]`)?.focus();
  });

  const pick = (place: number, number: WrappedNumber) => {
    const here = figures[place]?.number;
    if (here) setOrder((current) => swapNumbers(current, here, number));
    refocus.current = place;
    setOpen(null);
  };

  const closeMenu = () => {
    refocus.current = open;
    setOpen(null);
  };

  const copy = async () => {
    const drawn = canvas.current;
    if (!drawn) return;
    try {
      // The clipboard takes the item while the press still counts; the PNG follows.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pictureBlob(drawn) })]);
      setStatus({ words: m.settingsUsageWrappedCopied() });
    } catch {
      setStatus({ words: m.settingsUsageWrappedCopyFailed(), tone: "warn" });
    }
  };

  const save = async () => {
    const drawn = canvas.current;
    if (!drawn || !shownRead) return;
    try {
      const png = await base64Of(await pictureBlob(drawn));
      const saved = await window.infinitary.app.savePicture(wrappedFileName(shownRead), png);
      setStatus(saved ? { words: m.settingsUsageWrappedSaved({ name: saved.savedAs }) } : null);
    } catch {
      setStatus({ words: m.settingsUsageWrappedSaveFailed(), tone: "warn" });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    // Escape closes the open menu, else the view, never Settings around it.
    event.stopPropagation();
    if (open !== null) closeMenu();
    else onClose("escape");
  };

  const room = LOOK_ROOM[look];
  return (
    <section
      ref={root}
      className="fm-wrapped"
      data-wrapped-view=""
      aria-label={m.settingsUsageWrappedHeading()}
      onKeyDown={onKeyDown}
    >
      <div className="fm-wrapped-head">
        <div>
          <h3>{m.settingsUsageWrappedHeading()}</h3>
          <p className="fm-usage-muted">{m.settingsUsageWrappedLead()}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => onClose("back")} data-wrapped-back="">
          {m.settingsUsageWrappedBack()}
        </Button>
      </div>
      <div className="fm-wrapped-body">
        <div className="fm-wrapped-stage">
          {failure && !shownRead ? (
            <div className="fm-wrapped-failed" data-wrapped-failed={failure.reason ?? ""}>
              <div role="alert">
                <p className="fm-usage-muted" data-tone="warn">
                  {m.settingsUsageWrappedReadFailed()}
                </p>
                {failure.reason && (
                  <p className="fm-usage-muted" data-wrapped-reason="">
                    {REFUSAL_WORDS[failure.reason]}
                  </p>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                data-wrapped-retry=""
                onClick={() => {
                  tryAgain();
                  // The button leaves with the failure, and focus with it would leave the view's keys.
                  focusOptions();
                }}
              >
                {m.settingsUsageTryAgain()}
              </Button>
            </div>
          ) : !shownRead || !faces ? (
            <p className="fm-usage-muted">{m.settingsUsageWrappedReading()}</p>
          ) : figures.length === 0 ? (
            <p className="fm-usage-muted fm-wrapped-empty" data-wrapped-empty="">
              {m.settingsUsageWrappedEmpty()}
            </p>
          ) : null}
          <div className="fm-wrapped-picture" hidden={!ready}>
            <canvas
              ref={canvas}
              width={PICTURE_WIDTH}
              height={PICTURE_HEIGHT}
              role="img"
              aria-label={m.settingsUsageWrappedPicture({
                look: LOOK_WORDS[look],
                numbers: figures.map(figurePhrase).join(", "),
              })}
              data-wrapped-picture=""
              data-wrapped-ready={ready ? "" : undefined}
              data-wrapped-look={look}
              data-wrapped-colors={colors}
              data-wrapped-shown={figures.map((figure) => figure.number).join(",")}
              data-wrapped-days={shownRead ? drawnDays(shownRead).length : 0}
            />
            <ul
              className="fm-wrapped-visually-hidden"
              aria-label={m.settingsUsageWrappedNumbersList()}
              data-wrapped-list=""
            >
              {everyFigure.map((figure) => (
                <li key={figure.number}>{figurePhrase(figure)}</li>
              ))}
            </ul>
            {ready &&
              places.map((place) => (
                <Place
                  key={place.place}
                  place={place}
                  figure={figures[place.place]}
                  choices={placeChoices(look, order, present, place.place)}
                  open={open === place.place}
                  onOpen={() => setOpen(open === place.place ? null : place.place)}
                  onPick={(number) => pick(place.place, number)}
                  onClose={closeMenu}
                  onLeave={() => setOpen(null)}
                />
              ))}
          </div>
        </div>
        <div className="fm-wrapped-options">
          <div className="fm-wrapped-option" ref={first}>
            <span className="fm-wrapped-option-label">{m.settingsUsageWrappedLook()}</span>
            <GroupedPills<WrappedLook>
              name={m.settingsUsageWrappedLook()}
              htmlName="wrapped-look"
              value={look}
              options={WRAPPED_LOOKS.map((value) => ({ value, label: LOOK_WORDS[value] }))}
              onChange={(value) => {
                setOpen(null);
                setLook(value);
              }}
            />
          </div>
          <div className="fm-wrapped-option">
            <span className="fm-wrapped-option-label">{m.settingsUsageWrappedColors()}</span>
            <GroupedPills<WrappedColors>
              name={m.settingsUsageWrappedColors()}
              htmlName="wrapped-colors"
              value={colors}
              options={WRAPPED_COLORS.map((value) => ({ value, label: COLOR_WORDS[value] }))}
              onChange={setColors}
            />
          </div>
          <div className="fm-wrapped-option">
            <span className="fm-wrapped-option-label">{m.settingsUsageWrappedPeriod()}</span>
            <GroupedPills<UsageWrappedQuery["period"]>
              name={m.settingsUsageWrappedPeriod()}
              htmlName="wrapped-period"
              value={query.period}
              options={USAGE_WRAPPED_PERIODS.map((value) => ({
                value,
                label: WRAPPED_PERIOD_WORDS[value],
              }))}
              onChange={(period) => {
                setOpen(null);
                setQuery({ period });
              }}
            />
          </div>
          <label className="fm-wrapped-option">
            <span className="fm-wrapped-option-label">{m.settingsUsageWrappedName()}</span>
            <input
              type="text"
              className="fm-wrapped-name"
              data-wrapped-name=""
              value={name}
              maxLength={NAME_MAX}
              placeholder={m.settingsUsageWrappedNameHint()}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="fm-wrapped-option">
            <span className="fm-wrapped-option-label">{m.settingsUsageWrappedNumbers()}</span>
            <p className="fm-usage-muted" data-wrapped-room={room}>
              {look === "orbit"
                ? m.settingsUsageWrappedRoomOrbit({ look: LOOK_WORDS[look], count: room })
                : m.settingsUsageWrappedRoom({ look: LOOK_WORDS[look], count: room })}
            </p>
            <div>
              <Button
                variant="secondary"
                size="sm"
                data-wrapped-reset=""
                onClick={() => {
                  setOpen(null);
                  setOrder(WRAPPED_DEFAULTS.order);
                }}
              >
                {m.settingsUsageWrappedReset()}
              </Button>
            </div>
          </div>
          <div className="fm-wrapped-actions">
            <Button
              variant="primary"
              size="sm"
              disabled={!ready}
              data-wrapped-save=""
              onClick={() => void save()}
            >
              {m.settingsUsageWrappedSave()}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!ready}
              data-wrapped-copy=""
              onClick={() => void copy()}
            >
              {m.settingsUsageWrappedCopy()}
            </Button>
          </div>
          <p
            className="fm-usage-muted"
            data-wrapped-status=""
            aria-live="polite"
            {...(status?.tone ? { "data-tone": status.tone } : {})}
          >
            {status?.words ?? ""}
          </p>
        </div>
      </div>
    </section>
  );
}

/**
 * One number's place on the picture: a button over it, and while open a
 * menu under it of the numbers that can go there, the current one checked.
 * Arrow keys move through the menu, Enter or Space picks, Escape closes it
 * onto the button and Tab past it closes it.
 */
function Place({
  place,
  figure,
  choices,
  open,
  onOpen,
  onPick,
  onClose,
  onLeave,
}: {
  place: WrappedPlace;
  figure: WrappedFigure | undefined;
  choices: readonly WrappedNumber[];
  open: boolean;
  onOpen: () => void;
  onPick: (number: WrappedNumber) => void;
  onClose: () => void;
  /** Focus moved past the menu: it closes and focus stays where it went. */
  onLeave: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[role=menuitemradio]")?.focus();
  }, [open]);
  if (!figure || choices.length === 0) return null;
  const percent = (value: number, of: number) => `${(value / of) * 100}%`;
  const items = [place.number, ...choices];
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      buttons[(to + buttons.length) % buttons.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(buttons.length - 1);
  };
  return (
    <>
      <button
        type="button"
        className="fm-wrapped-place"
        data-wrapped-place={place.place}
        data-wrapped-number={place.number}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={m.settingsUsageWrappedChange({ number: figurePhrase(figure) })}
        style={{
          left: percent(place.x, PICTURE_WIDTH),
          top: percent(place.y, PICTURE_HEIGHT),
          width: percent(place.w, PICTURE_WIDTH),
          height: percent(place.h, PICTURE_HEIGHT),
        }}
        onClick={onOpen}
      />
      {open && (
        <div
          ref={menu}
          className="fm-wrapped-menu"
          role="menu"
          aria-label={m.settingsUsageWrappedShowHere()}
          data-wrapped-menu={place.place}
          style={{
            left: percent(Math.min(place.x, PICTURE_WIDTH - 420), PICTURE_WIDTH),
            // A place in the picture's lower half opens its menu upward, so the list stays over the picture.
            ...(place.y + place.h / 2 > PICTURE_HEIGHT / 2
              ? { bottom: percent(PICTURE_HEIGHT - place.y, PICTURE_HEIGHT) }
              : { top: percent(place.y + place.h, PICTURE_HEIGHT) }),
          }}
          onKeyDown={onMenuKey}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onLeave();
          }}
        >
          <span className="fm-wrapped-menu-head" aria-hidden="true">
            {m.settingsUsageWrappedShowHere()}
          </span>
          {items.map((number) => (
            <button
              key={number}
              type="button"
              role="menuitemradio"
              aria-checked={number === place.number}
              data-wrapped-choice={number}
              onClick={() => (number === place.number ? onClose() : onPick(number))}
            >
              {numberLabel(number)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
