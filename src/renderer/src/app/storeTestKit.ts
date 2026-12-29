import type { Card } from "@shared/cards";
import { expect } from "vitest";
import { useShellStore } from "./store";

// The store loads first: it and the look import each other, and reached through the look
// it would build itself from slices that have not loaded yet.

import { appearanceSlice } from "./appearance";

/**
 * What the window store's test files share (store.test.ts and one file per
 * slice beside its module): a card and its gesture, a picture, and the one
 * reset back to the store's first state, and the wait for its answers to
 * run through. Tests only; no app code imports it.
 */

/** The metadata every card gesture carries beside it: a fresh id of its own. */
export const gesture = (extra: Record<string, unknown> = {}) =>
  expect.objectContaining({ id: expect.stringMatching(/^[0-9a-f]{32}$/), ...extra });

/** A card with an action is a decision; the store collapses only action-less notes. */
export const DECIDE: Card["actions"] = [{ id: "go", label: "Go", default: true }]; // i18n-exempt: not shown, test data

export function card(overrides: Partial<Card> & Pick<Card, "id" | "status">): Card {
  return {
    author: "firstmate",
    priority: 10,
    title: "Card", // i18n-exempt: not shown, test data
    meta: "firstmate",
    body: "",
    actions: [],
    createdAt: 0,
    ...overrides,
  };
}

/** A pasted or dropped picture, named by its id. */
export const picture = (id: string) => ({
  id,
  preview: `data:image/png;base64,${id}`,
  mimeType: "image/png" as const,
  data: id,
});

/**
 * This window as a view whose home's welcome did not list `message-picture-sets`, so a
 * message from it keeps the count of four pictures (docs/composer.md, "Paste and limits").
 */
export const viewOfOlderHome = {
  thisMac: {
    role: "view" as const,
    // i18n-exempt: a test's stand-in computer name, never drawn for a person
    name: "Studio",
    address: "studio.local",
    joinedAt: 1_000,
    contact: "in-reach" as const,
    readOnly: null,
    heardAt: 2_000,
    caughtUp: 0,
  },
};

/**
 * Puts the whole store back as it was created: every slice's state and actions. The look's
 * slice is made anew, since its saver holds the last saved look outside the store's state,
 * and unit files share a worker: a kept saver hands one file's look to the next.
 */
export function resetShell(): void {
  useShellStore.setState(
    {
      ...useShellStore.getInitialState(),
      ...appearanceSlice(useShellStore.setState, useShellStore.getState),
    },
    true,
  );
}

/** Lets every answer the store waits on, and what it does with each, run through. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
