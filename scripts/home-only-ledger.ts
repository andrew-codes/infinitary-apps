import type { Reason } from "./second-copies.ts";

export const PARTS = [
  "prompts-reach-you",
] as const;

type Entry = { count: number } & (
  | { kind: "window" | "tool" }
  | { kind: "opens"; part: (typeof PARTS)[number] }
  | { kind: Reason; why: string }
);
export type Ledger = Record<string, Entry[]>;

const windowOnly: Entry[] = [{ count: 1, kind: "window" }];
const tool: Entry[] = [{ count: 1, kind: "tool" }];
const observe: Entry[] = [
  { count: 1, kind: "owns", why: "Observe transcripts stay on the computer that made them." },
];
const policy: Entry[] = [
  {
    count: 1,
    kind: "owns",
    why: "The organization's policy requires the person on the computer running the command.",
  },
];
const olderHandover: Entry[] = [
  {
    count: 1,
    kind: "older",
    why: "A pairing without move-from-a-view still needs the original window for moves, copies and choosing one first mate.",
  },
];

export const LEDGER: Ledger = {
  "inf:observe:enabled": observe,
  "inf:observe:sessions": observe,
  "inf:observe:detail": observe,
  "inf:observe:live": observe,
  "inf:devices:home-at": windowOnly,
  "inf:devices:home-at-cancel": windowOnly,
  "inf:standby:saved-addresses": windowOnly,
  "inf:devices:link-at": windowOnly,
  "inf:own-window:here": windowOnly,
  "inf:own-window:answer": windowOnly,
  "inf:own-window:focused": windowOnly,
  "inf:own-window:secret-copy": windowOnly,
  // Each desktop answers these through its own shell, never the other computer's core.
  "inf:settings:dictation:get": windowOnly,
  "inf:settings:dictation:set": windowOnly,
  "inf:voice:status": windowOnly,
  "inf:voice:ensure-model": windowOnly,
  "inf:voice:primed": windowOnly,
  "inf:settings:keys:get": windowOnly,
  "inf:settings:keys:set": windowOnly,
  "inf:runbooks:folder": windowOnly,
  "inf:update:hold": windowOnly,
  "inf:local-yes:get": policy,
  "inf:local-yes:answer": policy,
  "inf:local-yes:end": policy,
  "inf:secrets:rehearse": tool,
  "inf:settings:show": tool,
  "inf:settings:own-list:set": windowOnly,
  "inf:settings:appearance:set": windowOnly,
  "inf:settings:layout:set": windowOnly,
  "inf:accounts:allowance-reader-offers": tool,
  "inf:accounts:allowance-reader-offer": tool,
  "inf:spent-starts": tool,
  "inf:spent-starts:answer": tool,
  "inf:repos:offer-folder": windowOnly,
  "inf:tasks:show": tool,
  "inf:update:status": windowOnly,
  "inf:update:check": windowOnly,
  "inf:update:channel": windowOnly,
  "inf:update:open-release": windowOnly,
  "inf:update:install": windowOnly,
  "inf:update:password-free-off": windowOnly,
  "inf:update:later": windowOnly,
  "inf:release-notes:list": windowOnly,
  "inf:release-notes:show": windowOnly,
  "inf:presence:get": windowOnly,
  "inf:presence:set": windowOnly,
  "inf:app:reset-prepare": windowOnly,

  "arrival:home-move": olderHandover,
  "arrival:keep-home": olderHandover,
  "arrival:secrets-page": [
    {
      count: 1,
      kind: "older",
      why: "A pairing without secrets-from-a-view cannot open a Secrets page from this window.",
    },
  ],

  "settings/DevicesTabView.tsx": [
    ...olderHandover,
    { count: 7, kind: "window" },
  ],
  // The localhost link names the computer the browser runs on, so only a window on the first mate's own computer shows it.
  "settings/BrowsersSection.tsx": [{ count: 3, kind: "window" }],
  "settings/ownComputerNames.ts": [{ count: 2, kind: "window" }],
};
