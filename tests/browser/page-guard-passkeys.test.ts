import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardPasskeyCase, GuardPasskeyReading } from "../helpers/browserProvided";

/**
 * A site reaches a passkey only through the host's ask (docs/task-browser.md,
 * "A passkey request" and "A site's asks"): while the crewmate drives, the
 * core answers every ask no, so a passkey request never reaches the
 * browser's own passkey handling, which in Chrome would wait on the system's
 * prompt for a person nobody can see.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardPasskeys` (tests/helpers/pageGuardPasskeys.ts): a page's
 * request uses the authenticator only after the host answered yes to a
 * passkey ask, whichever window's function it calls and however it writes
 * its options. A request written the same on every read asks once and gets
 * a passkey after a yes and NotAllowedError after a no; one that answers the
 * guard and the browser differently asks at most once and never uses the
 * authenticator unasked. The device check asks once in every window, and no
 * window offers the quiet sign-in-field request.
 */

const CALLS: GuardPasskeyCase["call"][] = ["get", "create"];
const FORMS: GuardPasskeyCase["form"][] = [
  "plain",
  "inherited",
  "document.all",
  "publicKey getter",
  "publicKey proxy",
  "mediation getter",
  "mediation toString",
];
const PATHS: GuardPasskeyCase["path"][] = ["own", "frame", "opened", "nested", "document.open"];
const SHIFTING: GuardPasskeyCase["form"][] = [
  "publicKey getter",
  "publicKey proxy",
  "mediation getter",
  "mediation toString",
];

function everyCase(): GuardPasskeyCase[] {
  const cases: GuardPasskeyCase[] = [];
  for (const who of ["crewmate", "captain"] as const)
    for (const path of PATHS) {
      for (const call of CALLS) for (const form of FORMS) cases.push({ who, call, form, path });
      for (const call of ["platform", "offer"] as const)
        cases.push({ who, call, form: "plain", path });
    }
  return cases;
}

const named = (reading: GuardPasskeyReading): string =>
  `${reading.case.who}, ${reading.case.call} written ${reading.case.form} through ${reading.case.path}: ` +
  `answered ${reading.answered}, authenticator ${reading.used ? "used" : "untouched"}, ` +
  `after asks ${JSON.stringify(reading.asked)}`;

function keepsTheRule(reading: GuardPasskeyReading): boolean {
  const { who, call, form } = reading.case;
  const yes = who === "captain";
  if (call === "offer")
    return !reading.used && reading.asked.length === 0 && reading.answered === "false";
  if (call === "platform")
    return (
      !reading.used &&
      reading.asked.join() === "platform" &&
      (yes ? ["true", "false"].includes(reading.answered) : reading.answered === "false")
    );
  if (reading.used && !(yes && reading.asked.includes("passkey"))) return false;
  if (SHIFTING.includes(form)) return reading.asked.length <= 1;
  if (reading.asked.join() !== "passkey") return false;
  return yes
    ? reading.used && reading.answered === "credential"
    : !reading.used && reading.answered === "NotAllowedError";
}

// Its own browser and 160 page loads: five times its fastest run, 28.8 s on a Mac (docs/test-cohorts.md, "Budgets").
test("a page reaches a passkey only when the host answers its ask yes", async () => {
  const readings = await commands.pageGuardPasskeys(everyCase());
  expect(readings).toHaveLength(160);
  expect(readings.filter((reading) => !keepsTheRule(reading)).map(named)).toEqual([]);
}, 145_000);
