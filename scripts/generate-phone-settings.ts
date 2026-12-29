import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { REPO_ROOT } from "./moduleRunner.ts";
import { inlineCatalogPlugin } from "./generate-messages.ts";
import { ANDROID_ASSETS, ANDROID_WEBVIEW_TARGET, keepGenerated } from "./phone-android.ts";

/**
 * The phone's Settings pages run the computer's own row rules and words
 * (docs/ios.md, "Settings pages in the computer's words"): this bundles them
 * into the one script the app runs in JavaScriptCore, so no rule or sentence
 * is written a second time in Swift. The bundle stays unminified, as the
 * card bundle does, so parallel changes to the code it carries merge line by
 * line.
 */
export const PHONE_SETTINGS_SCRIPT = "ios/Infinitary/InfinitaryApp/SettingsWords.generated.js";
/** The Android app's copy, built for the Chromium its JavaScript engine runs (docs/android-build.md, "Generated files"). */
export const ANDROID_SETTINGS_SCRIPT = `${ANDROID_ASSETS}/SettingsWords.generated.js`;
const ENTRY = "ios/Infinitary/SettingsRuntime/settingsWords.ts";

/**
 * `led` leads an Arabic line that opens with a Latin word by a right-to-left
 * mark, for iOS, which gives a text the direction of its first letter;
 * Compose lays the same line out in the app's own direction.
 */
export async function phoneSettingsScript(target = "safari18", led = true): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    logLevel: "error",
    // The phone has no module loader for one language at a time, so its
    // Settings words carry every language inline (docs/i18n.md, "The catalog").
    plugins: [inlineCatalogPlugin(REPO_ROOT, led)],
    resolve: { alias: { "@shared": join(REPO_ROOT, "src/shared") } },
    build: {
      write: false,
      minify: false,
      target,
      lib: { entry: join(REPO_ROOT, ENTRY), name: "PhoneSettingsWords", formats: ["iife"] },
    },
  });
  const chunk = Array.isArray(result) ? result[0]?.output[0] : undefined;
  if (chunk?.type !== "chunk") throw new Error("The phone Settings bundle produced no script");
  return chunk.code;
}

if (process.argv[1] && process.argv[1].endsWith("generate-phone-settings.ts")) {
  const path = join(REPO_ROOT, PHONE_SETTINGS_SCRIPT);
  const script = await phoneSettingsScript();
  writeFileSync(path, script);
  keepGenerated(ANDROID_SETTINGS_SCRIPT, await phoneSettingsScript(ANDROID_WEBVIEW_TARGET, false));
}
