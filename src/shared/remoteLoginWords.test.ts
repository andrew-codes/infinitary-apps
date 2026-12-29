import { describe, expect, it } from "vitest";
import { deviceJoinedSaid } from "./deviceJoined";
import { HERE_IN, placesAs } from "./deviceNames";
import { feedLineFrom } from "./feed";
import { inLanguage } from "./i18n/current";
import { type Said, wordedLine, wordSaid } from "./i18n/said";
import {
  englishRemoteLoginLine,
  type RemoteLoginLine,
  type RemoteLoginRefusal,
  remoteLoginLineFacts,
  remoteLoginSaid,
  wordedRemoteLoginLine,
} from "./remoteLogin";

const LANGUAGES = Object.keys(HERE_IN);
const mini = { name: "Mac mini", user: "sam", onThisMac: false };
const builder = { name: "Mac mini", user: "builder", onThisMac: true };
const linux = { ...mini, system: "linux" as const };
const REFUSALS: RemoteLoginRefusal[] = [
  "key-locked",
  "agent-declined",
  "agent-not-running",
  "key-refused",
  "password-off",
  "password-wrong",
  "key-not-taken",
  "remote-login-off",
  "unreachable",
  "host-unknown",
  "host-changed",
  "other-system",
  "needs-tools",
  "sandbox-off",
  "cannot-install",
  "no-build",
  "build-unverified",
  "already-joined",
  "still-answers",
  "in-reach",
  "same-user",
  "cannot-send",
  "not-set-up",
  "busy",
  "forwarding-refused",
  "another-computer",
  "out-of-reach",
  "not-updatable",
  "current",
  "failed",
];

/** Every line the words can say, each way they can say it. */
function everyLine(): RemoteLoginLine[] {
  const s = remoteLoginSaid;
  const lines: (RemoteLoginLine | readonly RemoteLoginLine[])[] = [
    s.reaching("sam@mini.local"),
    s.confirmQuestion("sam@mini.local"),
    s.passwordQuestion("sam@mini.local"),
    s.passwordInstallQuestion("sam@mini.local"),
    s.passwordUpdateQuestion("sam@mini.local"),
    s.passwordField("sam"),
    s.passwordField(undefined),
    s.lettingIn("sam@mini.local"),
    s.settingUp("Mac mini"),
    s.gettingBuild("Mac mini"),
    s.sending("Mac mini", 2048),
    s.downloading("Mac mini", 2048),
    s.downloading("Mac mini", 2048, 4096),
    s.downloadFallback("Mac mini", true),
    s.downloadFallback("Mac mini", false),
    ...(["add", "update"] as const).flatMap((doing) =>
      (["inactive", "timeout"] as const).map((why) => s.stopped("Mac mini", doing, why)),
    ),
    s.uncertain("Mac mini"),
    s.starting("Mac mini"),
    s.installing("Mac mini"),
    s.finding(builder),
    s.updateLocalCopyOffer(),
    s.updateDownloadOffer(),
    s.updateConnectionDownloadOffer(),
    s.updating(builder),
    s.removing(mini),
    s.removing(linux),
    s.reachingRow("sam@mini.local"),
    s.lettingInRow("sam@mini.local"),
    s.settingUpRow("Mac mini"),
    s.sendingRow("Mac mini", 2048),
    s.startingRow("Mac mini"),
    s.findingRow(mini),
    s.updatingRow(mini),
    s.startup(mini, "unavailable"),
    s.startup(mini, "unknown"),
    s.atLogin(mini),
    s.atLogin(builder),
    s.atLogin({ name: "Mac mini" }),
    ...(["at-login", "failed", "running"] as const).map((state) => s.updated(mini, state)),
    s.updatedByHand(mini),
    s.wentBack(mini, "1.4.2"),
    s.failedHere(mini, "1.4.2"),
    s.policyStable("Mac mini", "1.4.2-alpha.1"),
    s.mountLimit("Mac mini"),
    ...(["waiting", "refused", "no-run"] as const).map((state) => s.localYes("Mac mini", state)),
    s.packageAddressRefused("Mac mini"),
    s.packageUpdateAddress(mini),
    s.packageUpdateThere(mini),
    s.packageCopyMissing("Mac mini"),
    s.packageCopyMissing("Mac mini", true),
    s.stillOnVersion(mini, "1.4.2"),
    s.stillOnVersion(mini),
    s.notBack(mini),
    s.notInBackground(mini, "add"),
    s.notInBackground(mini, "update"),
    s.afterLogout(linux, "sam"),
    s.leaveQuestion({ address: "sam@mini.local" }),
    s.leaveQuestion({ address: "sam@mini.local", name: "Mac mini" }),
    s.leftOther(mini, { kept: 0, unremoved: 1 }),
    s.leftOther(mini, { kept: 2, unremoved: 0 }),
    s.removedThere(mini, 0),
    s.removedThere(mini, 2),
    s.nothingThere(mini),
    s.notAllRemovedThere(mini, 0),
    s.notAllRemovedThere(mini, 1),
    ...REFUSALS.flatMap((refusal) =>
      (["add", "update", "remove", "address"] as const).map((doing) =>
        s.refused(refusal, {
          address: "sam@mini.local",
          name: "Mac mini",
          doing,
          missing: ["git", "xvfb"],
          installs: { installer: "apt" },
        }),
      ),
    ),
    ...[
      { step: "key" as const, port: 22, answered: true },
      { step: "key" as const, port: 22, answered: false },
      { step: "key" as const, port: 22 },
      { step: "sign-in" as const },
      { step: "sign-in" as const, port: 2222 },
      { step: "send" as const },
    ].map((reach) => s.refused("unreachable", { address: "sam@mini.local", doing: "add", reach })),
    s.refused("needs-tools", { address: "sam@mini.local", missing: ["git"] }),
  ];
  return lines.flat();
}

const facts = (): Said[] => everyLine().filter((line): line is Said => typeof line !== "string");

describe("the Remote Login lines in every language", () => {
  it("word each fact as the catalog does, in every shipped language", () => {
    for (const language of LANGUAGES)
      inLanguage(language, () => {
        for (const fact of facts()) {
          const worded = wordedRemoteLoginLine(fact);
          expect(worded, `${language} ${fact.m}`).toBe(wordSaid(fact));
          expect(worded, `${language} ${fact.m}`).not.toMatch(/\{\w+\}/);
        }
      });
  });

  it("say no English this computer or computer in another language", () => {
    for (const language of LANGUAGES.filter((tag) => tag !== "en"))
      inLanguage(language, () => {
        for (const fact of facts()) {
          const worded = wordedRemoteLoginLine(fact);
          expect(worded, `${language} ${fact.m}: ${worded}`).not.toMatch(/\bthis computer\b/i);
          expect(worded, `${language} ${fact.m}: ${worded}`).not.toBe(englishRemoteLoginLine(fact));
        }
      });
  });

  it("keep a line's English for the feed and the first mate whatever the process speaks", () => {
    const fact = remoteLoginSaid.refused("out-of-reach", { address: "mini", name: "Mac mini" })[0];
    const french = inLanguage("fr", () => remoteLoginLineFacts(fact));
    expect(french.text).toBe("Mac mini is out of reach, so this computer cannot update it now.");
    expect(inLanguage("fr", () => wordedLine(french))).toBe(
      inLanguage("fr", () => wordedRemoteLoginLine(fact)),
    );
  });

  it("name the first mate's computer on a computer that controls it", () => {
    const fact = remoteLoginSaid.updated(mini, "running") as Said;
    for (const language of LANGUAGES)
      inLanguage(language, () => {
        const named = wordedRemoteLoginLine(placesAs(fact, "Studio"));
        expect(named, language).toContain("Studio");
        expect(named, language).not.toBe(wordedRemoteLoginLine(fact));
      });
  });

  it("word a step's feed line in the reader's language", () => {
    const line = remoteLoginLineFacts(remoteLoginSaid.reaching("sam@mini.local"));
    const event = {
      type: "device_setup" as const,
      address: "sam@mini.local",
      doing: "add" as const,
      stage: "reaching" as const,
      tone: "info" as const,
      ...line,
    };
    const feed = feedLineFrom(event);
    expect(feed?.text).toBe("Reaching sam@mini.local with your SSH key.");
    expect(inLanguage("ja", () => wordedLine(feed ?? { text: "" }))).toBe(
      inLanguage("ja", () => wordedRemoteLoginLine(remoteLoginSaid.reaching("sam@mini.local"))),
    );
    expect(inLanguage("ja", () => wordedLine(feed ?? { text: "" }))).not.toBe(feed?.text);
  });
});

describe("the joined lines in every language", () => {
  const ways = [undefined, "local", "private"] as const;
  const joins = ways.flatMap((reachedOn) => [
    { name: "iMac", kind: "view" as const, again: true, reachedOn },
    { name: "iMac", kind: "mac" as const, again: true, user: "sam", reachedOn },
    { name: "iMac", kind: "view" as const, reachedOn },
    { name: "iMac", kind: "mac" as const, reachedOn },
    { name: "Box", kind: "work" as const, reachedOn },
    ...[
      { git: true, claudeCode: true },
      { git: true, claudeCode: false },
      { git: false, claudeCode: true },
      { git: false, claudeCode: false },
    ].map((found) => ({ name: "Box", kind: "work" as const, found, reachedOn })),
  ]);
  joins.push({ name: "x", kind: "work", user: "builder", onThisMac: true } as never);

  it("word every way it joined in each language, with no English this computer", () => {
    for (const language of LANGUAGES)
      inLanguage(language, () => {
        for (const joined of joins) {
          const words = wordSaid(deviceJoinedSaid(joined));
          expect(words, `${language} ${JSON.stringify(joined)}`).toBeTruthy();
          if (language !== "en") expect(words).not.toMatch(/\bthis computer\b/i);
        }
      });
  });
});
