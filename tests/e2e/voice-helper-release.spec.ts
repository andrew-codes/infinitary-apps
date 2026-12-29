import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { DICTATION_KEY, holdPastTheHold, voiceSettled } from "./dictation";
import { launchApp } from "./launch";
import { provideSpeech, waitForSpeechCapture } from "./speech";

// #1686: a voice pass that never ended kept the message box on "transcribing what you said",
// and turning Dictation off cleared the box but left the voice helper running, so the next
// hold went back to transcribing and the processor stayed busy. Dictation off now ends the
// helper, and the next hold with Dictation on gets its words from a fresh one.

const TRANSCRIPT = "a fresh helper heard this";

/** The voice helper processes the stand-in recorded, oldest first. */
const helperPids = (folder: string): number[] =>
  readFileSync(join(folder, "pids"), "utf8").trim().split("\n").map(Number);

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function holdAndSpeak(page: Page): Promise<void> {
  await page.keyboard.down(DICTATION_KEY);
  await expect(page.getByRole("button", { name: "Abandon", exact: true })).toBeVisible();
  await waitForSpeechCapture(page);
  await holdPastTheHold(page);
  await page.keyboard.up(DICTATION_KEY);
}

test("Dictation off ends a voice helper stuck on a recording, and the next hold answers in a fresh one", async () => {
  const stuck = scratchDir("infinitary-voice-stuck-");
  const app = await launchApp({
    withMockProvider: true,
    voiceTranscript: TRANSCRIPT,
    voiceHelperStuckOnce: stuck,
  });
  try {
    const { page } = app;
    await provideSpeech(page);
    await voiceSettled(page);
    const input = page.getByRole("textbox", { name: "Task prompt" });
    await expect(input).toBeEnabled();

    await holdAndSpeak(page);
    await expect(page.getByPlaceholder(m.shellPromptTranscribing())).toBeVisible();
    const stuckHelper = helperPids(stuck).at(-1) ?? 0;
    expect(running(stuckHelper)).toBe(true);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dictation = page.getByRole("switch", { name: "Dictation", exact: true });
    await dictation.click();
    await expect
      .poll(() => page.evaluate(() => window.infinitary.settings.getDictation()))
      .toMatchObject({ enabled: false });
    await expect.poll(() => running(stuckHelper), { timeout: 20_000 }).toBe(false);

    await dictation.click();
    await expect
      .poll(() => page.evaluate(() => window.infinitary.settings.getDictation()))
      .toMatchObject({ enabled: true });
    await page.keyboard.press("Escape");
    await expect(input).toBeVisible();
    await holdAndSpeak(page);
    await expect(input).toHaveValue(`${TRANSCRIPT} `);
    const freshHelper = helperPids(stuck).at(-1) ?? 0;
    expect(freshHelper).not.toBe(stuckHelper);
    if (process.env.INFINITARY_TASK_EVIDENCE_DIR) {
      await page.screenshot({
        path: join(process.env.INFINITARY_TASK_EVIDENCE_DIR, "fresh-helper-transcript.png"),
        animations: "disabled",
      });
    }
  } finally {
    await app.close();
  }
});
