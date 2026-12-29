import { z } from "zod";
import type { MessageName } from "./i18n/messages.generated";

/**
 * The questions macOS puts to the person at a Mac about a program Infinitary
 * started (docs/macos-privacy.md, "The questions it knows"): the one list the
 * watch, the task's lines and the window read. The key is what a computer
 * sends its home, `service` is macOS's own name for the permission, and
 * `place` is what the question lets Infinitary read.
 */
export const MACOS_QUESTIONS = {
  "app-data": { service: "kTCCServiceSystemPolicyAppData", place: "feedMacosPlaceAppData" },
  desktop: { service: "kTCCServiceSystemPolicyDesktopFolder", place: "feedMacosPlaceDesktop" },
  documents: {
    service: "kTCCServiceSystemPolicyDocumentsFolder",
    place: "feedMacosPlaceDocuments",
  },
  downloads: {
    service: "kTCCServiceSystemPolicyDownloadsFolder",
    place: "feedMacosPlaceDownloads",
  },
  removable: {
    service: "kTCCServiceSystemPolicyRemovableVolumes",
    place: "feedMacosPlaceRemovable",
  },
  network: { service: "kTCCServiceSystemPolicyNetworkVolumes", place: "feedMacosPlaceNetwork" },
  cloud: { service: "kTCCServiceFileProviderDomain", place: "feedMacosPlaceCloud" },
} as const satisfies Record<string, { service: string; place: MessageName }>;

export type MacosQuestion = keyof typeof MACOS_QUESTIONS;

/** The key for a question this list does not name, or one the watch cannot tell apart. */
export const ANY_MACOS_QUESTION = "any";

/**
 * Permissions a question's watch passes over: the microphone and the camera
 * end the program instead, and macOS refuses `AppDataDetailed` without asking.
 */
const NEVER_ASKED: ReadonlySet<string> = new Set([
  "kTCCServiceMicrophone",
  "kTCCServiceCamera",
  "kTCCServiceSystemPolicyAppDataDetailed",
]);

/** A question this build knows; a newer computer may name one it does not. */
export function isMacosQuestion(question: string): question is MacosQuestion {
  return Object.hasOwn(MACOS_QUESTIONS, question);
}

/** The question behind one of macOS's permissions: a listed one, `any`, or none for one the watch passes over. */
export function macosQuestionOf(
  service: string,
): MacosQuestion | typeof ANY_MACOS_QUESTION | undefined {
  if (NEVER_ASKED.has(service)) return undefined;
  return (
    (Object.keys(MACOS_QUESTIONS) as MacosQuestion[]).find(
      (question) => MACOS_QUESTIONS[question].service === service,
    ) ?? ANY_MACOS_QUESTION
  );
}

/**
 * Where a question stands. A program held behind another program's question
 * waits as well. `stopped` is a program that ended before macOS had its
 * answer, `ended` one the app ended because nobody was there to give it, and
 * `unheard` one whose answer the log reader can no longer hear.
 */
export const PRIVACY_WAIT_STATES = [
  "waiting",
  "allowed",
  "refused",
  "other",
  "stopped",
  "ended",
  "unheard",
] as const;
export type PrivacyWaitState = (typeof PRIVACY_WAIT_STATES)[number];

/** A question macOS asks on a Mac, as Settings, Devices and a task's window name it (`load-privacy-waits.md`). */
export const macQuestionSchema = z.strictObject({
  /** The computer's name. */
  computer: z.string(),
  /** A name in `MACOS_QUESTIONS`, or `any`. */
  question: z.string(),
  /** The program's file name; empty when macOS named none. */
  program: z.string(),
  /** Absent for the home. */
  computerId: z.string().optional(),
  /** The home holds an address Screen Sharing reaches that Mac at; never the address itself. */
  screenSharing: z.literal(true).optional(),
});
export type MacQuestion = z.infer<typeof macQuestionSchema>;

/**
 * What a task or Settings, Devices waits for on a Mac. Without a task it is
 * the home's Local Network permission, which names only the computer, as an
 * older home does for a task.
 */
export const macPromptSchema = macQuestionSchema
  .partial({ question: true, program: true })
  .extend({ token: z.string().optional() });
export type MacPrompt = z.infer<typeof macPromptSchema>;
