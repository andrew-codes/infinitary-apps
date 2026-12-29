import { describe, expect, it } from "vitest";
import { abilityFormOffer, addressOffer } from "./deviceInvite";
import { deviceJoinedSaid } from "./deviceJoined";
import { hereWords, PLACE_SAID } from "./deviceNames";
import { feedLineFrom } from "./feed";
import { inLanguage } from "./i18n/current";
import { PSEUDO_LANGUAGES } from "./i18n/languages";
import * as m from "./i18n/messages.generated.ts";
import { type Said, said, wordSaid } from "./i18n/said";
import { remoteLoginSaid } from "./remoteLogin";
import { runsOnSaid } from "./repos";

/**
 * Lines whose blank holds this computer, worded in the languages whose form
 * of it, the nominative, misreads after a preposition or a noun that asks for
 * another case (docs/i18n.md, "This computer by its name"). Each pattern is
 * the form right after such a word, as in "na počítači tento počítač".
 * "Na" itself stays out: before a move's goal it takes the accusative, which
 * the form already is, as in "Na tento počítač se dostal". Letters are
 * matched as Unicode, since `\w` stops at the first Cyrillic one.
 */
const MISREAD: Record<"cs" | "pl" | "ru" | "pt-BR", RegExp> = {
  cs: /(^|[\s(„])(z|ze|k|ke|v|ve|u|od|do|o|po|při|počítač\p{L}*|zařízení)\s+tento počítač/iu,
  pl: /(^|[\s(„])(z|ze|w|we|do|od|przy|dla|u|o|komputer\p{L}*|urządzeni\p{L}*)\s+ten komputer/iu,
  ru: /(^|[\s(«])(с|со|в|во|о|об|от|для|у|к|при|из|компьютер\p{L}*|устройств\p{L}*)\s+этот компьютер/iu,
  "pt-BR": /(^|[\s(“])(de|em|computador)\s+este computador/iu,
};
const LANGUAGES = Object.keys(MISREAD) as (keyof typeof MISREAD)[];
const here = PLACE_SAID.this;

/** The facts the app saves with this computer in a blank, from the code that saves them. */
function facts(): Said[] {
  const joined: Said[] = [];
  for (const reachedOn of [undefined, "local", "private"] as const) {
    for (const kind of ["mac", "view", "work"] as const)
      for (const again of [false, true])
        joined.push(deviceJoinedSaid({ name: "Kun's Mac mini", kind, again, reachedOn }));
    for (const found of [
      { git: true, claudeCode: true },
      { git: true, claudeCode: false },
      { git: false, claudeCode: true },
      { git: false, claudeCode: false },
    ])
      joined.push(deviceJoinedSaid({ name: "Kun's Mac mini", kind: "work", found, reachedOn }));
    for (const can of ["work", "control"] as const)
      joined.push(deviceJoinedSaid({ name: "Kun's Mac mini", kind: "work", can, reachedOn }));
  }
  const silent = (["woken", "restarted"] as const).flatMap((outcome) => {
    const line = feedLineFrom({ type: "server_silent", outcome, silentMs: 4 * 60_000 } as never);
    return line?.said ? [line.said] : [];
  });
  const device = { id: "d-mini", name: "Kun's Mac mini", kind: "work" } as never;
  return [
    ...joined,
    ...silent,
    ...addressOffer("kun@mini.local").said.paragraphs,
    ...addressOffer("mini.local").said.paragraphs,
    ...abilityFormOffer(null, "work").said.paragraphs,
    ...abilityFormOffer(null, "control").said.paragraphs,
    runsOnSaid("ledger", null, false),
    remoteLoginSaid.updatedByHand(device),
    said("feedRunTaskHereInstead", {
      task: '"Fix the ledger"',
      computer: here,
      here: PLACE_SAID.here,
    }),
    said("feedRunProjectHereInstead", { project: "ledger", computer: here, here: PLACE_SAID.here }),
    said("devicesCarriedOn", { to: here }),
    said("recordNoteCrewPersonalRead", { version: "0123456789ab", computer: here }),
    said("cardConsentPanelNote", { here }),
    said("cardConsentPanelNoteThrough", { here }),
    said("cardConsentRunbookPanels", { count: 2, here }),
    said("cardConsentRunbookPanelsThrough", { count: 1, here }),
    said("remoteLoginBackOnOtherVersion", { device: "Kun's Mac mini", computer: here }),
    said("remoteLoginCurrent", { name: "Kun's Mac mini", computer: here }),
    said("remoteLoginUpdatedAtLogin", { device: "Kun's Mac mini", computer: here, when: "" }),
    said("remoteLoginSameUser", { address: "kun@mini.local", computer: here }),
    said("remoteLoginSameUserNext", { computer: here }),
    said("crewmateMoveSourceConfirms", { computer: here }),
  ];
}

/** The lines the window words with this computer as plain words, as Settings does. */
function windowLines(): string[] {
  const computer = m.placeThisComputer();
  return [
    m.accountsClaudeLoginUnfinished({ here: computer }),
    m.accountsClaudeLoginUnreadable({ here: computer }),
    m.accountsClaudeLoginUnreadableReopen({ here: computer }),
    m.settingsIntegrationsCommandIntro({ computer }),
    m.settingsOutsideDataDescription({ what: "web pages", computer, days: "30" }),
    m.settingsWebsiteSignInsRemoveAllHint({ computer }),
    m.settingsWebsiteSignInsOnHere(),
    m.placeOnThisComputer(),
    m.settingsDevicesRunOffAsk({ device: "Kun's Mac mini", home: computer }),
    m.settingsDevicesWorkOffAsk({ device: computer }),
    m.settingsDevicesWorkOffProjects({ projects: "ledger", home: computer }),
    m.settingsDevicesTailscaleOtherTailnet({
      tailnet: "kun.ts.net",
      device: computer,
      home: "Kun's Mac mini",
    }),
    m.settingsDevicesTailscaleGap({ device: computer, home: "Kun's Mac mini" }),
    m.settingsDevicesTailscaleGapHome({ home: computer }),
    m.settingsDevicesTailscalePhoneTurnOn({ device: "Kun's iPhone", home: computer }),
  ];
}

/**
 * The lines whose blank the code fills with this computer as the catalog
 * words it (`hereWords`, `firstMatePlace`), mid-sentence or leading.
 */
function blankLines(): string[] {
  const { this: here, This: lead } = hereWords();
  const name = "Kun's Mac mini";
  return [
    m.accountsAntigravityTooOld({ here, version: "1.5.1" }),
    m.accountsAntigravityNoTools({ here }),
    m.accountsAntigravitySignedOut({ here }),
    m.accountsAntigravitySignedOut({ here: m.placeOtherComputer() }),
    m.accountsAntigravityRepositorySkillsOff({ here }),
    m.accountsAntigravityToolCut({ here, tool: "report" }),
    m.accountsConnectAntigravityAgySignIn({ here }),
    m.devicesTerminalJoinNotSaved({ here: lead, home: name }),
    m.devicesTerminalJoinedControlOnly({ here: lead, home: name }),
    m.devicesTerminalControlOnly({ here }),
    m.updateStartWaits({ handle: "INF-1", name, here }),
    m.settingsGeneralDictationDescription({ place: here }),
    m.settingsAppearanceOwnLook({ place: here, computer: name }),
    m.settingsSubscriptionsClaudeFirstRun({ here }),
    m.accountsCustomApiKeyGoesTo({ who: name, here: lead }),
    m.accountsCustomApiDisconnectRemote({ who: name, here: lead }),
    m.settingsSharingInstallIdNote({ place: here }),
    m.settingsSharingWhatWouldLeave({ place: here }),
    m.settingsDevicesSignInsUnanswered({ who: name, home: here }),
    m.settingsProjectsOriginDescription({ place: here }),
    m.settingsWebsiteSignInsRemoveFailed({ place: lead }),
    m.settingsWebsiteSignInsRemoveAllFailed({ place: lead }),
    m.settingsWebsiteSignInsAutomaticFailed({ place: lead }),
    m.settingsSecretsSitesOnly({ place: lead }),
    m.accountsCustomApiHomeSets({ home: here, who: here }),
    m.accountsCustomApiFileSets({ who: here }),
    m.accountsCustomApiTrustHint({ who: here }),
    m.accountsCustomApiHttp({ who: here }),
    m.accountsCustomApiHttpPublic({ who: here }),
    m.accountsCustomApiHttpPrivate({ who: here }),
    m.accountsCustomApiCommandHint({ who: here }),
    m.accountsCustomApiException({ host: "gateway.example.com", who: here }),
    m.accountsCustomApiDestinationReservedNever({ answered: "127.0.0.1", here }),
    m.accountsCustomApiDestinationMixedNever({ answered: "127.0.0.1", here }),
    m.settingsDevicesSignInsGoesOnce({ who: name, home: lead }),
    m.settingsDevicesSignInsFailed({ who: lead, provider: "GitHub" }),
    m.settingsDevicesSignInsSigningIn({ who: lead, provider: "GitHub" }),
    m.accountsConnectNotSignedInYet({ provider: "Claude", here }),
    m.accountsCustomApiCheckedOnHome({ home: here }),
    m.cardBrowserOpenFailed({ place: lead }),
    m.cardBrowserNone({ place: here }),
    m.cardBrowserHandFailed({ place: lead }),
    m.settingsAddProjectNewProject({ folder: "~/Projects/ledger", place: here }),
  ];
}

/**
 * German's mid-sentence form is the dative, which reads only after a
 * preposition that takes it; its leading form is the nominative subject.
 */
const GERMAN_DATIVE_AFTER =
  /(?<!\b(auf|von|mit|bei|zu|aus|nach|in|vor|seit|außer)) diesem Computer|^diesem Computer/u;

describe("lines that name this computer", () => {
  it("fill a blank with the language's own words for this computer", () => {
    const english = /this computer/i;
    for (const language of m.CATALOG_LANGUAGES.filter(
      (tag) => tag !== "en" && !(PSEUDO_LANGUAGES as readonly string[]).includes(tag),
    ))
      expect(
        inLanguage(language, () => blankLines()).filter((line) => english.test(line)),
        language,
      ).toEqual([]);
    expect(inLanguage("en", () => hereWords())).toEqual({
      this: "this computer",
      This: "This computer",
    });
    expect(inLanguage("de", () => hereWords())).toEqual({
      this: "diesem Computer",
      This: "Dieser Computer",
    });
  });

  it("read in de with this computer in the case its sentence needs", () => {
    const lines = inLanguage("de", () => blankLines());
    expect(lines.filter((line) => GERMAN_DATIVE_AFTER.test(line))).toEqual([]);
    expect(lines).toContain(
      "Er geht einmal an Kun's Mac mini. Dieser Computer behält keine Kopie.",
    );
  });

  for (const language of LANGUAGES)
    it(`read in ${language} with this computer in the case its sentence needs`, () => {
      const lines = inLanguage(language, () => [
        ...facts().map((fact) => wordSaid(fact)),
        ...windowLines(),
        ...blankLines(),
      ]);
      expect(lines).not.toContain(undefined);
      expect(lines.filter((line) => line !== undefined && MISREAD[language].test(line))).toEqual(
        [],
      );
    });

  it("words the joined computer's line in each language", () => {
    const line = deviceJoinedSaid({ name: "Kun's Mac mini", kind: "view", reachedOn: "local" });
    expect(LANGUAGES.map((language) => inLanguage(language, () => wordSaid(line)))).toEqual([
      "Počítač Kun's Mac mini se připojil. Může ovládat vašeho prvního důstojníka. Úkoly a konverzace vašeho prvního důstojníka dál uchovává tento počítač. Na tento počítač se dostal přes tuto síť.",
      "Komputer Kun's Mac mini dołączył. Może sterować twoim pierwszym oficerem. Zadania i rozmowę twojego pierwszego oficera nadal przechowuje ten komputer. Znalazł ten komputer w tej sieci.",
      "Компьютер Kun's Mac mini подключился. Он может управлять старпомом. Задачи и разговор старпома по-прежнему хранит этот компьютер. Он нашёл этот компьютер в этой сети.",
      "Kun's Mac mini entrou. Ele pode controlar seu imediato. As tarefas e a conversa do seu imediato continuam com este computador. Ele chegou a este computador por esta rede.",
    ]);
  });

  it("guards against the misreading it looks for", () => {
    const old = {
      cs: "Úkoly zůstávají na počítači tento počítač.",
      pl: "Wstrzymano na komputerze ten komputer.",
      ru: "Задачи продолжаются на компьютере этот компьютер.",
      "pt-BR": "Passou de este computador para Kun's Mac mini.",
    };
    expect(LANGUAGES.filter((language) => MISREAD[language].test(old[language]))).toEqual(
      LANGUAGES,
    );
  });
});
