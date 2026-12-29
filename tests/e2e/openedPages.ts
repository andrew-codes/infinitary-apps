import type { ElectronApplication } from "@playwright/test";

/** The system browser, replaced by a recorder: nothing opens a page, and the answer reads every address asked for. */
export async function recordOpened(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
  return () => app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);
}
