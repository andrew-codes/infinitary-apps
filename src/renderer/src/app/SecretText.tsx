import type { SecretMark } from "@shared/hiddenSecrets";
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { labelEnter } from "../design/core/iconLabel";
import { useRestLabelWith } from "../design/core/restLabel";
import {
  drawsSecretBars,
  privateVersion,
  type SecretSpot,
  secretDrawn,
  secretState,
  showSecret,
  subscribePrivate,
} from "./privateOnScreen";
import { PRIVATE_WORDS } from "./privateWords";

/**
 * One secret hidden in a crewmate's words, as a bar (docs/private-details.md, "Hidden secrets"). The mark the words
 * hold stays in it for copying, Find and screen readers; a press asks for the value, which then takes its place in
 * the same element, so the keyboard's focus stays.
 */
function SecretBar({
  mark,
  kind,
  spot,
}: {
  mark: string;
  kind: SecretMark["kind"];
  spot: SecretSpot;
}) {
  useSyncExternalStore(subscribePrivate, privateVersion, privateVersion);
  const now = secretState(spot);
  const { state } = now;
  const own = useRef<HTMLSpanElement>(null);
  const rest = useRestLabelWith<HTMLSpanElement>(
    state === "hidden"
      ? PRIVATE_WORDS.secretPoint(kind)
      : state === "gone"
        ? PRIVATE_WORDS.secretGone()
        : undefined,
    { fact: true },
    { ref: own },
  );
  useEffect(() => (state === "shown" ? secretDrawn() : undefined), [state]);
  // The press that found it gone took the label away: what the pointer or the keyboard still rests on says so at once.
  useEffect(() => {
    if (state === "gone" && own.current?.matches(":hover, :focus-visible"))
      labelEnter(own.current, PRIVATE_WORDS.secretGone());
  }, [state]);
  const hidden = state === "hidden";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a button while the secret is hidden; once shown it is words that keep the focus.
    <span
      {...rest}
      data-inf-secret={state}
      role={hidden ? "button" : undefined}
      // A shown value is plain text: the focus may stay on it, and Tab passes it by.
      tabIndex={state === "shown" ? -1 : 0}
      onFocus={(event) => {
        if (state !== "shown" && event.currentTarget.matches(":focus-visible"))
          labelEnter(
            event.currentTarget,
            hidden ? PRIVATE_WORDS.secretFocus(kind) : PRIVATE_WORDS.secretGone(),
          );
      }}
      onClick={hidden ? () => void showSecret(spot) : undefined}
      onKeyDown={(event) => {
        rest.onKeyDown(event);
        if (!hidden || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        event.stopPropagation();
        void showSecret(spot);
      }}
    >
      {now.state === "shown" ? now.value : mark}
    </span>
  );
}

/** Where a text's marks are asked about: the task, the text's own name in the window, and the result it opened from. */
export type SecretSource = { taskId: string; id: string; result?: string };

/** `text` with each hidden secret as a bar. Without marks, as an older home sends it, or in a paired browser, the text as it is. */
export function SecretText({
  text,
  hidden,
  from,
}: {
  text: string;
  hidden: readonly SecretMark[] | undefined;
  from: SecretSource;
}) {
  if (!hidden?.length || !drawsSecretBars()) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { start, end, kind, ref } of hidden) {
    if (start < at || end > text.length) continue;
    parts.push(
      text.slice(at, start),
      <SecretBar
        key={start}
        mark={text.slice(start, end)}
        kind={kind}
        spot={{
          taskId: from.taskId,
          ask: ref
            ? { ref, ...(from.result ? { result: from.result } : {}) }
            : { unnamed: `${from.id}:${start}` },
        }}
      />,
    );
    at = end;
  }
  return (
    <>
      {parts}
      {text.slice(at)}
    </>
  );
}
