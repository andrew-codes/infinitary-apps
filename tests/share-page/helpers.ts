import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { REPO_ROOT } from "../../scripts/moduleRunner.ts";
import { base64url, newShareKey, seal, sealJson, shareKeys } from "../../src/shared/share/sealing";
import type { SharedCard } from "../../src/shared/share/sharedCard";
import { SHARE_TEST } from "./server";
import { SHARE_TEST_DIR } from "./setup";
import { STAND_IN_TURNSTILE_TOKEN } from "./standIn";

/** The saved cards' envelopes, as the setup made them, in `cards/cards.json`'s order. */
export function envelopes(): SharedCard[] {
  return JSON.parse(readFileSync(join(SHARE_TEST_DIR, "envelopes.json"), "utf8")) as SharedCard[];
}

/** One saved card's envelope, by its place in `cards/cards.json`. */
export function envelope(index: number): SharedCard {
  const card = envelopes()[index];
  if (!card) throw new Error(`cards.json has no card ${index}`);
  return card;
}

export type Shared = { id: string; key: string; owner: string; url: string };

/** An app's install fingerprint: 32 random bytes, so each test's links count apart. */
const fingerprint = base64url(newShareKey());

/**
 * Who shares a link. The service itself allows a new install three open links and a network five new installs a day
 * (docs/share-service.md there, "Limits"), far fewer than the suite shares, so against it each link comes from a
 * new install on its own network in 198.18.0.0/15, the range kept for tests, which `wrangler dev` reads from
 * `CF-Connecting-IP` as it does for `pause`.
 */
function sharer(): Record<string, string> {
  if (!process.env.SHARE_SERVICE) return { "Share-Fingerprint": fingerprint };
  const [a = 0, b = 0, c = 0] = newShareKey();
  return {
    "Share-Fingerprint": base64url(newShareKey()),
    "CF-Connecting-IP": `198.${18 + (a & 1)}.${b}.${c}`,
  };
}

/** Shares a card as the app does: sealed with a new link key, sent to the service, opened at `/c/<id>#<key>`. */
export async function share(card: SharedCard): Promise<Shared> {
  const linkKey = newShareKey();
  const keys = await shareKeys(linkKey);
  const sealed = await seal(keys.card, new TextEncoder().encode(JSON.stringify(card)));
  const answer = await fetch(`${SHARE_TEST.page}/v1/links`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", ...sharer() },
    body: sealed,
  });
  expect(answer.status, await answer.clone().text()).toBe(201);
  const made = (await answer.json()) as { id: string; owner: string };
  const key = base64url(linkKey);
  return { id: made.id, key, owner: made.owner, url: `${SHARE_TEST.page}/c/${made.id}#${key}` };
}

/** The author's Update link: the same link key seals the card's new version. */
export async function update(shared: Shared, card: SharedCard): Promise<void> {
  const keys = await shareKeys(Buffer.from(shared.key, "base64url"));
  const sealed = await seal(keys.card, new TextEncoder().encode(JSON.stringify(card)));
  const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}/card`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      Authorization: `Bearer ${shared.owner}`,
    },
    body: sealed,
  });
  expect(answer.status).toBe(200);
}

/** The author decided; `said`, when given, is shown to everyone, sealed. */
export async function decide(shared: Shared, said?: string): Promise<void> {
  const keys = await shareKeys(Buffer.from(shared.key, "base64url"));
  const decision = said ? await sealJson(keys.decision, { said }) : undefined;
  const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${shared.owner}` },
    body: JSON.stringify(decision ? { decision } : {}),
  });
  expect(answer.status).toBe(204);
}

/** The author ended the link. */
export async function end(shared: Shared): Promise<void> {
  const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${shared.owner}` },
  });
  expect(answer.status).toBe(204);
}

/**
 * Pauses the link with three reports from three networks. The service reads a report's network from the address
 * Cloudflare hands it, which `wrangler dev` takes from the request; the stand-in pauses on its own call.
 */
export async function pause(shared: Shared): Promise<void> {
  if (!process.env.SHARE_SERVICE) {
    expect(
      (await fetch(`${SHARE_TEST.page}/stand-in/pause/${shared.id}`, { method: "POST" })).status,
    ).toBe(204);
    return;
  }
  for (const network of ["192.0.2.1", "198.51.100.1", "203.0.113.1"]) {
    const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": network },
      body: JSON.stringify({
        key: shared.key,
        reason: "scam",
        turnstile: STAND_IN_TURNSTILE_TOKEN,
      }),
    });
    expect(answer.status, await answer.clone().text()).toBe(202);
  }
}

/** Sends the end of each later `frame.html` this many milliseconds after its script, as a slow connection does; 0 sends it whole. */
export async function frameEndLate(milliseconds: number): Promise<void> {
  const answer = await fetch(`${SHARE_TEST.page}/stand-in/frame-end-late/${milliseconds}`, {
    method: "POST",
  });
  expect(answer.status).toBe(204);
}

export type KeptReport = { link: string; key: string; reason: string };

/**
 * The reports kept for operators: the stand-in lists its own, and the service answers its operators' list to the
 * token in SHARE_OPERATOR_TOKEN, which docs/card-links.md says how to set for a local run.
 */
export async function reports(): Promise<KeptReport[]> {
  const service = process.env.SHARE_SERVICE;
  if (!service) {
    const kept = (await (await fetch(`${SHARE_TEST.page}/stand-in/reports`)).json()) as {
      id: string;
      key: string;
      reason: string;
    }[];
    return kept.map(({ id, key, reason }) => ({ link: id, key, reason }));
  }
  const token = process.env.SHARE_OPERATOR_TOKEN;
  if (!token) throw new Error("SHARE_OPERATOR_TOKEN names the local service's operator token");
  const answer = await fetch(`${service}/v1/operator/reports`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(answer.status).toBe(200);
  return ((await answer.json()) as { reports: KeptReport[] }).reports;
}

/** Opens a link and waits for its card to draw in its frame. */
export async function open(page: Page, url: string): Promise<FrameLocator> {
  await page.goto(url);
  await expect(page.locator(".card-body iframe")).toBeVisible();
  await expect(page.locator(".card-body")).not.toHaveAttribute("aria-busy", "true");
  return page.frameLocator(".card-body iframe");
}

/** What reached the collector since the last call, which also clears it. */
export async function collected(): Promise<{ kind: string; what: string }[]> {
  const answer = await fetch(`${SHARE_TEST.page}/stand-in/hits`, { method: "DELETE" });
  return (await answer.json()) as { kind: string; what: string }[];
}

/** Whether the page runs at a phone's width, where the card shows its notes in its body's place. */
export function phone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 760;
}

/** The card: its head with Point at, its body, its notes once it has any, and the note box with the card's buttons. */
export function card(page: Page): Locator {
  return page.locator("article.card");
}

/**
 * Shows the card's notes and gives the card: beside the card on a desktop, and on a phone in the body's place, by the
 * head's switch. A card with no notes has nothing to show.
 */
export async function notes(page: Page): Promise<Locator> {
  const shown = card(page);
  if (phone(page)) {
    const switched = shown.getByRole("button", { name: /^Notes · / });
    if ((await switched.getAttribute("aria-pressed")) !== "true") await switched.click();
  }
  await expect(shown.locator(".notes-column")).toBeVisible();
  return shown;
}

/** Shows the card's body again: on a phone the head's switch turns the card back from its notes. */
export async function body(page: Page): Promise<void> {
  const switched = card(page).getByRole("button", { name: "Card", exact: true });
  if (phone(page) && (await switched.isVisible())) await switched.click();
  await expect(card(page).locator(".card-body")).toBeVisible();
}

/**
 * What a person presses to pick an option: its mark when the question is drawn as a tradeoff chart, which hides the
 * option rows, and otherwise its row. It waits for the vote line a person sees under each question, drawn once the
 * page has its questions: a press before then picks nothing on the page.
 */
export async function option(frame: FrameLocator, name: string, value: string): Promise<Locator> {
  await expect(frame.locator("[data-inf-vote-under]").first()).toBeVisible();
  const control = `input[name="${name}"][value="${value}"]`;
  const mark = frame.locator(`fieldset:has(${control}) [data-inf-tradeoff-pick="${value}"]`);
  return (await mark.count()) ? mark : frame.locator("label", { has: frame.locator(control) });
}

/** The page's words in a language, read from the catalog the page draws them from. */
export function catalog(language: string): (key: string) => string {
  const words = JSON.parse(
    readFileSync(join(REPO_ROOT, `src/shared/i18n/messages/${language}/share.json`), "utf8"),
  ) as Record<string, unknown>;
  return (key) => {
    const word = words[key];
    if (typeof word !== "string") throw new Error(`${language} has no plain ${key}`);
    return word;
  };
}
