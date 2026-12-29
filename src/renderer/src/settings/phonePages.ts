import type { AccountView } from "@shared/accounts";
import type { AddedItem } from "@shared/addedItems";
import { addedFromLine, addedStateLine } from "@shared/addedItemWords";
import type {
  AutomationList,
  AutomationRule,
  AutomationRun,
  AutomationSave,
} from "@shared/automation";
import {
  automationDateWords,
  automationEventWords,
  automationLooksFailingWords,
  automationNextWords,
  automationRuleTitle,
  automationStateTone,
  automationStateWords,
  automationSummary,
  automationWhenWords,
  automationZoneOf,
  automationZoneWords,
} from "@shared/automationWords";
import { COST_LIMIT_DEFAULT_USD, type CostLimit } from "@shared/costLimit";
import { isCustomApiProvider } from "@shared/customApi";
import { DECISION_CARDS, DECISION_CARDS_WORDS, decisionCardsOf } from "@shared/decisionCards";
import { hereAs } from "@shared/deviceNames";
import { joinedRow } from "@shared/i18n/direction";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationsView } from "@shared/integrations";
import type { ListedRefusal, ListingsView } from "@shared/listings";
import { newestListed } from "@shared/newestListed";
import { catalogEntry, isOneActiveProvider, type ProviderView } from "@shared/providers";
import type { AccountSpend, QuotaSnapshotView } from "@shared/quota";
import { hostTakesBatches, projectDeliveryChoices, type RepoView } from "@shared/repos";
import type { ProjectRunbookView, RunbookView } from "@shared/runbooks";
import { runbookName, runbooksSummary } from "@shared/runbookWords";
import { type DeviceSignIns, signInPlace, wordedPlace } from "@shared/signIns";
import type { ProjectView } from "@shared/tasks";
import {
  DEFAULT_USAGE_QUERY,
  type UsagePeriod,
  type UsageSummary,
  type UsageUnit,
  usageValue,
} from "@shared/usage";
import {
  AUTONOMY_SWITCH_NAME,
  AUTONOMY_WORDS,
  PROJECT_DELIVERY_WORDS,
  RIGOR_LABELS,
  RIGOR_WORDS,
} from "@shared/vocabulary";
import { rowSaysMonth, spendParts } from "../accounts/accountSpendWords";
import { orderedAccounts } from "../accounts/signInFlow";
import { quotaMicroMeterLook } from "../design/quota/quotaMeterLook";
import {
  accountsSummary,
  awayNote,
  clockOf,
  computerTabWhy,
  DEVICE_SIGN_INS_WORDS,
  groupRowView,
  rowView,
} from "./accountRows";
import {
  AUTOMATION_SHEET_WORDS,
  automationRunbookNote,
  automationStoppedWhen,
  DELIVERY_TONES,
  deliveryNote,
  type ListenedEvent,
  localClockWords,
  previewPrompt,
  reviewCanTurnOn,
  reviewFacts,
  ruleProjectWords,
  runPromptTitle,
  runStateWords,
  runWords,
} from "./automationWords";
import {
  communityLinks,
  FIRST_ROWS,
  MORE_ROWS,
  noSharedItems,
  refusalWords,
  type SharedKind,
  sharedItems,
  sharedKindName,
  staleListWords,
  wordsAsked,
} from "./communityWords";
import {
  type OneActiveSeat,
  oneActiveCaption,
  oneActiveSeats,
  saysNotActive,
} from "./oneActiveGroup";
import { projectAccountNames } from "./projectAccountsWords";
import { PROJECT_COST_WORDS } from "./projectCostWords";
import { projectEntries } from "./projectGroups";
import {
  batchNoHostWords,
  fileSettingWords,
  PROJECT_POLICY_WORDS,
  PROJECT_ROW_WORDS,
  projectRowWords,
  projectsSummary,
  runsOnWhere,
} from "./projectsWords";
import { CREW_PREFERRED_MARK, SUBSCRIPTIONS_WORDS } from "./subscriptionsWords";
import {
  formatAmount,
  formatRecorded,
  milestoneWords,
  modelLine,
  modelName,
  PERIOD_WORDS,
  periodLabel,
  readouts,
  SCOPE_WORDS,
  shortDate,
  sortedModels,
  UNIT_WORDS,
  usageSummaryLine,
  whereRows,
} from "./usageWords";

/**
 * The phone's Settings pages, built on the computer's own row rules and
 * words (docs/ios.md, "Settings pages in the computer's words"). The phone
 * reads what the computer's Settings reads, runs these functions on it and
 * draws what they answer, so an account's verdict, a rule's next run or a
 * project's rigor reads on the phone exactly as it does on the computer,
 * with no second copy of a rule or a sentence in Swift.
 *
 * Each function is pure: the raw answers in, one page of display rows out.
 * `home` is the name of the computer the first mate lives on, which every
 * sentence that says "this computer" names instead, as a computer that
 * controls it does (docs/view.md, "Settings on a view"). What a page
 * changes goes through the computer's existing actions; signing in, and
 * making, editing or deleting, stay on the computer, and each page says so.
 */

/** Sentences only the phone says: where the things it leaves to the computer are done. */
export const PHONE_SETTINGS_WORDS = {
  /** Where a waiting account signs in: "Sign in on Mac mini.", with the row's own action where it has one. */
  signIn: (where: string, action = m.settingsPhoneSignInAction()) =>
    m.settingsPhoneSignIn({ action, where }),
  accountsThere: (home: string) => m.settingsPhoneAccountsThere({ home }),
  get noAccounts() {
    return m.settingsPhoneNoAccounts();
  },
  /** When the allowance was last read, opposite the accounts' count. */
  asOf: (time: string) => m.settingsSubscriptionsAsOfTime({ time }),
  noAutomations: (home: string) => m.settingsPhoneNoAutomations({ home }),
  automationsThere: (home: string) => m.settingsPhoneAutomationsThere({ home }),
  pauseAllAsk: (count: number) => m.settingsPhonePauseAllAsk({ count }),
  /** Why a rule stopped, then where its integration is picked again. */
  stoppedThere: (reason: string, home: string) => m.settingsPhoneStoppedThere({ reason, home }),
  /** Why a rule its connection's Use on keeps out reads nothing, then where Use on changes. */
  limitedThere: (home: string) => m.settingsPhoneUseOnThere({ home }),
  get byFirstMate() {
    return m.settingsPhoneByFirstMate();
  },
  get nextRun() {
    return m.settingsPhoneNextRun();
  },
  get lastRan() {
    return m.settingsPhoneLastRan();
  },
  usageThere: (home: string) => m.settingsPhoneUsageThere({ home }),
  projectsThere: (home: string) => m.settingsPhoneProjectsThere({ home }),
  noProjects: (home: string) => m.settingsPhoneNoProjects({ home }),
  get save() {
    return m.settingsPhoneSave();
  },
  get runbooksLead() {
    return m.settingsPhoneRunbooksLead();
  },
};

type DotTone = "ok" | "ring" | "warn" | "danger" | "idle" | "busy" | "captain";

export type PhoneMeter = {
  id: string;
  label: string;
  /** "74%", or "–" for a window that was not read. */
  text: string;
  fill: number;
  bar: string;
  figure: string;
  clock?: number;
  stale: boolean;
  reset?: string;
};

export type PhoneAccountRow = {
  id: string;
  provider: string;
  name: string;
  sub: string;
  dot: DotTone;
  dotLabel: string;
  /** The marks beside its name, in the computer's order: crew work prefers it, the first mate runs on it, its Use on. */
  marks: string[];
  meters: PhoneMeter[];
  verdict?: { text: string; tone: "ok" | "danger" | "warn" | "neutral" };
  state?: { text: string; danger: boolean };
  /** Where to sign in, on a row that waits for one: the phone starts no sign-in. */
  signIn?: string;
  /**
   * Its place in its provider's one-at-a-time group, as the computer draws
   * it (`oneActiveSeats`): the rail's stop, lit for the account in use and
   * named in `stop`, and the group's caption on its first row; `dimmed`
   * where it says "not active" in its verdict's place. Read only.
   */
  group?: {
    place: OneActiveSeat["place"];
    inUse: boolean;
    stop: string;
    caption?: string;
    dimmed: boolean;
  };
};

export type PhoneAccountGroup = {
  id: string;
  label?: string;
  line?: string;
  note?: string;
  empty?: string;
  /**
   * While its computer's pick carries the `--warn` mark, as the desktop's
   * computer tab does: the pick's spoken name, its label and why.
   */
  marked?: string;
  rows: PhoneAccountRow[];
};

export type PhoneIntelligence = {
  summary: string;
  asOf?: string;
  /**
   * With more than one computer, the name of the pick between them; the page
   * shows one computer's group at a time, as the desktop's computer tabs do.
   */
  computers?: string;
  groups: PhoneAccountGroup[];
  /** What a mark beside an account's name means, for each mark some row shows. */
  marks: { mark: string; words: string }[];
  foot: string;
};

export type IntelligenceInput = {
  accounts: AccountView[];
  snapshot: QuotaSnapshotView | null;
  providers: ProviderView[];
  /** The computers that run work, or none where the first mate offers no Devices. */
  devices: DeviceSignIns[];
  firstmateAccount: string | null;
  home: string;
  now: number;
};

function accountRow(
  account: AccountView,
  quota: QuotaSnapshotView | null | undefined,
  providerName: (id: string) => string,
  place: { who: string; where: string },
  firstmate: boolean,
  now: number,
  /** The home's month for every account (`QuotaSnapshotView.spend`): it books a computer's turns too. */
  spend: readonly AccountSpend[] | undefined,
  seat?: OneActiveSeat,
): PhoneAccountRow {
  const view = rowView(account, quotaRowOf(quota, account.id), now);
  const dimmed = saysNotActive(seat, view);
  if (dimmed) view.verdict = { text: m.settingsSubscriptionsNotActive(), tone: "neutral" };
  const provider = providerName(account.providerId);
  const month =
    spend && rowSaysMonth(account)
      ? spendParts(spend.find((entry) => entry.accountId === account.id)).join(" · ")
      : undefined;
  const stateText = [view.stateText, month].filter(Boolean).join(" ");
  const stale = view.kind === "stale";
  // The first-run sentence already says where to sign in; every other waiting row gets the line.
  const saysWhere = view.stateText === SUBSCRIPTIONS_WORDS.claudeFirstRun;
  return {
    id: account.id,
    provider,
    name: account.label,
    // The plan or email that opens it is Latin where the words after it are the phone's language.
    sub: joinedRow(view.sub.split(" · ")),
    dot: view.dot,
    dotLabel: view.dotLabel,
    marks: [
      // A one-at-a-time provider's account in use shows by its lit stop, in a group.
      ...(account.pinned && !isOneActiveProvider(account.providerId) ? [CREW_PREFERRED_MARK] : []),
      ...(firstmate ? [SUBSCRIPTIONS_WORDS.firstmateAccountTag] : []),
      // Use on's quiet tag, as the computer's row shows it: absent on All projects.
      ...(account.useOn
        ? [m.settingsSubscriptionsUseOnCount({ count: account.useOn.length })]
        : []),
    ],
    meters: view.meters.map((meter) => {
      const look = quotaMicroMeterLook({
        percentRemaining: meter.percent,
        pace: meter.pace,
        clockPercent: meter.clock,
        stale,
      });
      return {
        id: meter.id,
        label: meter.label,
        text: look.text,
        fill: look.fill,
        bar: look.bar,
        figure: look.figure,
        ...(look.clock !== undefined ? { clock: look.clock } : {}),
        stale,
        ...(meter.resetText ? { reset: meter.resetText } : {}),
      };
    }),
    ...(view.verdict ? { verdict: view.verdict } : {}),
    ...(stateText
      ? {
          state: {
            text: hereAs(stateText, place.who),
            danger: view.stateTone === "danger",
          },
        }
      : {}),
    ...(view.signIn && !saysWhere
      ? { signIn: PHONE_SETTINGS_WORDS.signIn(place.where, view.signInLabel) }
      : {}),
    ...(seat
      ? {
          group: {
            place: seat.place,
            inUse: seat.inUse,
            stop: seat.inUse
              ? m.settingsSubscriptionsStopActive({ account: account.label, provider })
              : m.settingsSubscriptionsStopNotActive({ account: account.label }),
            ...(seat.place === "first" ? { caption: oneActiveCaption(seat) } : {}),
            dimmed,
          },
        }
      : {}),
  };
}

/** One account's allowance in a reading, as its row reads it. */
function quotaRowOf(quota: QuotaSnapshotView | null | undefined, accountId: string) {
  return quota?.providers.find((entry) => entry.accountId === accountId);
}

/**
 * Settings → Intelligence on the phone: every account, grouped by the
 * computer it is on, one computer at a time once there are two. Read only.
 */
export function intelligencePage(input: IntelligenceInput): PhoneIntelligence {
  const { accounts, snapshot, providers, devices, home, now } = input;
  const nameIn = (list: readonly ProviderView[]) => (id: string) =>
    list.find((provider) => provider.id === id)?.name ??
    providers.find((provider) => provider.id === id)?.name ??
    catalogEntry(id)?.name ??
    (isCustomApiProvider(id) ? m.settingsGeneralCustomApi() : id);
  const homeListed = orderedAccounts(accounts, providers);
  const homeSeats = oneActiveSeats(homeListed);
  const homeRows = homeListed.map((account) =>
    accountRow(
      account,
      snapshot,
      nameIn(providers),
      { who: home, where: m.placeOn({ computer: home }) },
      input.firstmateAccount === account.id,
      now,
      snapshot?.spend,
      homeSeats.get(account.id),
    ),
  );
  // The desktop's tab marks (`ComputerAccountGroups`), from the same rules and words.
  const marked = (label: string, why: string | null) =>
    why === null ? {} : { marked: m.settingsSubscriptionsComputerMarked({ computer: label, why }) };
  const groups: PhoneAccountGroup[] = [
    {
      id: "home",
      ...(devices.length > 0
        ? {
            label: home,
            ...marked(
              home,
              computerTabWhy(
                homeListed.map((account) =>
                  groupRowView(account, quotaRowOf(snapshot, account.id), now, false),
                ),
                null,
              ),
            ),
          }
        : {}),
      ...(homeRows.length === 0 ? { empty: PHONE_SETTINGS_WORDS.noAccounts } : {}),
      rows: homeRows,
    },
    ...devices.map((device): PhoneAccountGroup => {
      const place = wordedPlace(signInPlace(device));
      const note = awayNote(device);
      const listed = orderedAccounts(
        device.signIns?.accounts ?? [],
        device.signIns?.providers ?? [],
      );
      const seats = oneActiveSeats(listed);
      const rows = listed.map((account) =>
        accountRow(
          account,
          device.signIns?.quota,
          nameIn(device.signIns?.providers ?? []),
          place,
          false,
          now,
          snapshot?.spend,
          seats.get(account.id),
        ),
      );
      const why = computerTabWhy(
        listed.map((account) =>
          groupRowView(account, quotaRowOf(device.signIns?.quota, account.id), now, true),
        ),
        note,
      );
      return {
        id: device.deviceId,
        label: place.label,
        line: DEVICE_SIGN_INS_WORDS.own(place.where),
        ...(note ? { note } : {}),
        ...marked(place.label, why),
        ...(rows.length === 0
          ? {
              empty: device.unanswered
                ? DEVICE_SIGN_INS_WORDS.unanswered(place.who, home)
                : DEVICE_SIGN_INS_WORDS.none,
            }
          : {}),
        rows,
      };
    }),
  ];
  const every = groups.flatMap((group) => group.rows);
  return {
    summary: accountsSummary(every.map((row) => ({ signIn: row.signIn !== undefined }))),
    ...(snapshot && snapshot.providers.length > 0
      ? { asOf: PHONE_SETTINGS_WORDS.asOf(clockOf(snapshot.fetchedAt)) }
      : {}),
    ...(groups.length > 1 ? { computers: m.settingsSubscriptionsComputers() } : {}),
    groups,
    marks: [
      ...(every.some((row) => row.marks.includes(CREW_PREFERRED_MARK))
        ? [{ mark: CREW_PREFERRED_MARK, words: SUBSCRIPTIONS_WORDS.crewPreferredMarkTitle }]
        : []),
      ...(every.some((row) => row.marks.includes(SUBSCRIPTIONS_WORDS.firstmateAccountTag))
        ? [
            {
              mark: SUBSCRIPTIONS_WORDS.firstmateAccountTag,
              words: SUBSCRIPTIONS_WORDS.firstmateAccountTagTitle,
            },
          ]
        : []),
    ],
    foot: PHONE_SETTINGS_WORDS.accountsThere(home),
  };
}

/** What a rule's one button does: pause or resume it, or open a draft's review. */
/** A rule's one action; Apply carries the commit of the change its page showed. */
export type PhoneRuleAction =
  | { id: "pause" | "resume" | "review"; label: string }
  | { id: "apply"; label: string; commit: string };

export type PhoneRuleRow = {
  id: string;
  title: string;
  tone: DotTone;
  /** The schedule in a few words. */
  when: string;
  /** Its next run under its term, in the rule's own time zone; its state alone when it has none. */
  next: { term?: string; value: string };
  action?: PhoneRuleAction;
};

export type PhoneAutomation = {
  summary: string;
  lead: string;
  unreadable?: string;
  rules: PhoneRuleRow[];
  empty?: string;
  pauseAll: { label: string; ask: string; enabled: boolean };
  foot: string;
};

function ruleWhen(rule: AutomationRule): string {
  return rule.stopped ? automationStoppedWhen(rule) : automationWhenWords(rule.spec, rule.when);
}

function runsNext(rule: AutomationRule): boolean {
  return rule.state === "enabled" && rule.nextFire !== null;
}

function ruleAction(rule: AutomationRule): PhoneRuleAction | undefined {
  // A change to a project file waits for the captain before anything else (docs/project-files.md).
  if (rule.pending)
    return { id: "apply", label: m.projectFilesApply(), commit: rule.pending.commit };
  if (rule.state === "enabled") return { id: "pause", label: m.settingsAutomationPause() };
  if (rule.state === "paused") return { id: "resume", label: m.settingsAutomationResume() };
  // A stopped event rule waits for its integration, which is picked on the computer.
  if (rule.state === "draft" && !rule.stopped)
    return { id: "review", label: m.settingsAutomationEnable() };
  return undefined;
}

/** Settings → Automation on the phone: every rule with its state, schedule and next run. */
export function automationPage(input: { list: AutomationList; home: string }): PhoneAutomation {
  const { list, home } = input;
  const unreadable = list.state === "unavailable";
  const running = list.rules.filter((rule) => rule.state === "enabled").length;
  return {
    summary: automationSummary(list.rules, unreadable),
    lead: m.settingsPhoneAutomationLead(),
    ...(unreadable ? { unreadable: m.settingsAutomationUnreadable() } : {}),
    rules: list.rules.map((rule) => {
      const action = ruleAction(rule);
      return {
        id: rule.id,
        title: automationRuleTitle(rule),
        tone: automationStateTone(rule),
        when: ruleWhen(rule),
        next: {
          ...(runsNext(rule) ? { term: PHONE_SETTINGS_WORDS.nextRun } : {}),
          value: automationNextWords(rule),
        },
        ...(action ? { action } : {}),
      };
    }),
    ...(list.rules.length === 0 && !unreadable
      ? { empty: PHONE_SETTINGS_WORDS.noAutomations(home) }
      : {}),
    pauseAll: {
      label: m.settingsAutomationPauseAll(),
      ask: PHONE_SETTINGS_WORDS.pauseAllAsk(running),
      enabled: running > 0,
    },
    foot: PHONE_SETTINGS_WORDS.automationsThere(home),
  };
}

/** One fact of a page: its term over its value, or over `lines` when the value is a list read one a line. */
export type PhoneFact = { term: string; value: string; lines?: string[]; prompt?: true };

export type PhoneRun = {
  id: number;
  tone: DotTone;
  state: string;
  line: string;
  note?: string;
  led: string[];
  /** What the kept prompt is called: the prompt as sent, or the events a look skipped. */
  promptTitle: string;
  prompt: string;
};

export type PhoneRule = {
  id: string;
  title: string;
  tone: DotTone;
  state: string;
  notes: string[];
  facts: PhoneFact[];
  action?: PhoneRuleAction;
  /** A draft's review: what turning it on means, and the save that turns it on. */
  review?: {
    title: string;
    facts: PhoneFact[];
    turnOn: string;
    back: string;
    canTurnOn: boolean;
    save: AutomationSave;
  };
  history: {
    title: string;
    empty: string;
    ledTo: string;
    /** Whether the runs have been read: until then the page says nothing about them. */
    read: boolean;
    runs: PhoneRun[];
  };
  foot: string;
};

export type RuleInput = {
  rule: AutomationRule;
  /** The rule's next dates as the computer plans them (`inf:automation:preview`), or null while they are unread. */
  dates: number[] | null;
  /** Its runs, newest first, or null while they are unread. */
  runs: AutomationRun[] | null;
  /** The projects a rule can be about, as the computer's Automation lists them (`inf:projects:list`). */
  projects: Pick<ProjectView, "id" | "name" | "archived">[];
  integrations: IntegrationsView | null;
  home: string;
  now: number;
};

function listenedOf(
  rule: AutomationRule,
  view: IntegrationsView | null,
): ListenedEvent | undefined {
  const spec = rule.spec;
  if (spec.kind !== "event") return undefined;
  const integration = view?.integrations.find((one) => one.id === spec.integration);
  const event = integration?.events?.find((one) => one.name === spec.event);
  if (!integration || !event) return undefined;
  return {
    when: rule.when ?? automationEventWords(event.label, integration.name),
    every: event.every,
    ...(event.filters ? { filters: event.filters } : {}),
  };
}

/** Where a rule from a repository's files comes from, and a change that waits for Apply. */
function fileNotes(rule: AutomationRule): string[] {
  const { source, pending } = rule;
  if (!source) return [];
  const commit = (sha: string) => sha.slice(0, 7);
  return [
    m.projectFilesSource({
      file: `${source.repository}/${source.md}`,
      commit: commit(source.commit),
    }),
    m.projectFilesSetup({ json: source.json, md: source.md }),
    ...(pending
      ? [
          "removed" in pending
            ? m.projectFilesPendingRemoved({ commit: commit(pending.commit) })
            : m.projectFilesPending({ commit: commit(pending.commit) }),
        ]
      : []),
  ];
}

/** What Apply would make the rule: its new name and times, then its new prompt. */
function pendingFacts(rule: AutomationRule): PhoneFact[] {
  const pending = rule.pending;
  if (!pending || "removed" in pending) return [];
  return [
    {
      term: m.projectFilesAfter(),
      value: joinedRow([
        pending.name || automationRuleTitle(pending),
        automationWhenWords(pending.spec),
      ]),
    },
    { term: m.settingsAutomationPrompt(), value: pending.prompt, prompt: true as const },
  ];
}

/** One rule's page: what it is, the prompt as the first mate gets it, its one action and its runs. */
export function automationRulePage(input: RuleInput): PhoneRule {
  const { rule, home, now } = input;
  const dates = input.dates ?? [];
  const projects = input.projects.filter((one) => !one.archived);
  const zone = automationZoneOf(rule.spec);
  const calendar = rule.spec.kind === "daily" || rule.spec.kind === "weekly";
  // A rule that runs once names that one time, whether it is still to come or has passed.
  const prompt = previewPrompt(
    rule.spec,
    rule.prompt,
    rule.spec.kind === "once" ? [rule.spec.at] : dates,
    now,
  );
  const action = ruleAction(rule);
  const listened = listenedOf(rule, input.integrations);
  return {
    id: rule.id,
    title: automationRuleTitle(rule),
    tone: automationStateTone(rule),
    state: automationStateWords(rule),
    notes: [
      ...(rule.failing ? automationLooksFailingWords(rule.failing) : []),
      ...(rule.stopped
        ? [
            rule.stoppedBy === "use-on"
              ? PHONE_SETTINGS_WORDS.limitedThere(home)
              : PHONE_SETTINGS_WORDS.stoppedThere(rule.stopped, home),
          ]
        : []),
      ...(rule.state === "draft" && !rule.stopped ? [AUTOMATION_SHEET_WORDS.draftNote] : []),
      ...(rule.runbook ? [automationRunbookNote(rule.runbook)] : []),
      // A rule from a repository's files names its file below instead.
      ...(rule.captainRequested || rule.source ? [] : [PHONE_SETTINGS_WORDS.byFirstMate]),
      ...fileNotes(rule),
    ],
    facts: [
      { term: m.settingsAutomationWhen(), value: ruleWhen(rule) },
      ...(calendar
        ? [
            {
              term: m.settingsAutomationTimeZone(),
              value: zone ? automationZoneWords(zone) : localClockWords(home),
            },
          ]
        : []),
      // What an event rule waits for, which a skipped look's note in the runs below refers to.
      ...(rule.spec.kind === "event" && rule.spec.waitsFor
        ? [{ term: m.automationWaitsFor(), value: rule.spec.waitsFor }]
        : []),
      { term: m.settingsAutomationProject(), value: ruleProjectWords(rule.projectId, projects) },
      // The state above already says why a rule has no next run.
      ...(runsNext(rule)
        ? [{ term: PHONE_SETTINGS_WORDS.nextRun, value: automationNextWords(rule) }]
        : []),
      ...(rule.lastFired !== null
        ? [{ term: PHONE_SETTINGS_WORDS.lastRan, value: automationDateWords(rule.lastFired) }]
        : []),
      // The prompt names its scheduled time from the next dates, so it waits for them.
      ...(input.dates === null
        ? []
        : [{ term: m.settingsAutomationFirstMateGets(), value: prompt, prompt: true as const }]),
      ...pendingFacts(rule),
    ],
    ...(action ? { action } : {}),
    ...(action?.id === "review"
      ? {
          review: {
            title: m.settingsAutomationTurnOnQuestion(),
            facts: reviewFacts(
              { spec: rule.spec, dates, prompt, projectId: rule.projectId, listened },
              projects,
              home,
            ),
            turnOn: m.settingsAutomationTurnOn(),
            back: m.settingsAutomationBack(),
            canTurnOn: reviewCanTurnOn(rule.spec, dates),
            save: {
              id: rule.id,
              name: rule.name ?? "",
              spec: rule.spec,
              prompt: rule.prompt,
              ...(rule.projectId ? { projectId: rule.projectId } : {}),
              enable: true,
            },
          },
        }
      : {}),
    history: {
      title: m.settingsAutomationHistory(),
      empty: m.settingsAutomationNothingRun(),
      ledTo: m.settingsAutomationLedTo(),
      read: input.runs !== null,
      runs: (input.runs ?? []).map((run) => {
        const note = deliveryNote(run);
        return {
          id: run.id,
          tone: DELIVERY_TONES[run.delivery],
          state: runStateWords(run),
          line: `${runWords(run)} · ${m.settingsAutomationVersion({ version: String(run.revision) })}${
            rule.source && run.sourceCommit
              ? ` · ${m.projectFilesSource({ file: rule.source.md, commit: run.sourceCommit.slice(0, 7) })}`
              : ""
          }`,
          ...(note ? { note } : {}),
          led: [
            ...run.tasks.map((task) => `${task.key} ${task.title}`),
            ...run.cards.map((card) =>
              card.open
                ? m.settingsAutomationCard({ title: card.title })
                : m.settingsAutomationPastCard({ title: card.title }),
            ),
          ],
          promptTitle: runPromptTitle(run),
          prompt: run.prompt,
        };
      }),
    },
    foot: PHONE_SETTINGS_WORDS.automationsThere(home),
  };
}

export type PhoneUsage = {
  summary: string;
  periods: { value: UsagePeriod; label: string }[];
  units: { value: UsageUnit; label: string }[];
  period: UsagePeriod;
  unit: UsageUnit;
  label: string;
  /** Nothing recorded in the period: the title and its line, in place of every figure. */
  empty?: { title: string; line: string };
  readouts: { label: string; value: string; note: string }[];
  daily: {
    title: string;
    note: string;
    first: string;
    last: string;
    peak: string;
    /** Each day's share of the largest day, 0-1, oldest first, today last. */
    bars: { date: string; share: number; value: string }[];
  };
  models: { title: string; rows: { id: string; name: string; line: string; value: string }[] };
  where: {
    title: string;
    legend: string;
    rows: { id: string; name: string; value: string; depth: 0 | 1 }[];
  };
  milestone: { title: string; note: string };
  foot: string;
};

/** Settings → Usage on the phone: the period's readouts, days, models and where it went. Read only. */
export function usagePage(input: {
  summary: UsageSummary;
  unit: UsageUnit;
  home: string;
}): PhoneUsage {
  const { summary, unit, home } = input;
  const values = summary.days.map((day) => usageValue(day.amount, unit) ?? 0);
  const max = Math.max(0, ...values);
  const where = whereRows(
    summary.where,
    unit,
    summary.query.scope === "all" || summary.query.scope === "firstmate",
  );
  const first = summary.days[0]?.date;
  const last = summary.days.at(-1)?.date;
  return {
    summary: usageSummaryLine(summary),
    periods: (Object.keys(PERIOD_WORDS) as UsagePeriod[]).map((value) => ({
      value,
      label: PERIOD_WORDS[value],
    })),
    units: (Object.keys(UNIT_WORDS) as UsageUnit[]).map((value) => ({
      value,
      label: UNIT_WORDS[value],
    })),
    period: summary.query.period,
    unit,
    label: periodLabel(summary),
    ...(summary.total.records === 0
      ? {
          empty: { title: m.settingsUsageEmptyTitle(), line: m.settingsUsageEmptyLead() },
        }
      : {}),
    readouts: readouts(summary, unit),
    daily: {
      title: m.settingsUsageDailyHeading(),
      note: m.settingsPhoneTodayPartial(),
      first: first ? shortDate(first) : "",
      last: last ? shortDate(last) : "",
      peak: formatAmount(
        summary.days.reduce(
          (best, day) =>
            (usageValue(day.amount, unit) ?? 0) > (usageValue(best, unit) ?? 0) ? day.amount : best,
          summary.days[0]?.amount ?? summary.total,
        ),
        unit,
      ),
      bars: summary.days.map((day, index) => ({
        date: shortDate(day.date),
        share: max > 0 ? (values[index] ?? 0) / max : 0,
        value: formatRecorded(day.amount, unit),
      })),
    },
    models: {
      title: unit === "usd" ? m.settingsUsageModelsUsd() : m.settingsUsageModelsTokens(),
      rows: sortedModels(summary.models, unit).map((model) => ({
        id: model.id,
        name: modelName(model),
        line: modelLine(model, unit),
        value: formatAmount(model.amount, unit),
      })),
    },
    where: {
      title: m.settingsUsageWhereHeading(),
      legend: m.settingsUsageWhereLegend(),
      rows: [
        ...(where.firstmate
          ? [
              {
                id: "firstmate",
                name: SCOPE_WORDS.firstmate,
                value: formatRecorded(where.firstmate, unit),
                depth: 0 as const,
              },
            ]
          : []),
        ...where.projects.flatMap((project) => [
          {
            id: `project:${project.key}`,
            name: project.name,
            value: formatAmount(project.amount, unit),
            depth: 0 as const,
          },
          ...project.kinds.map((kind) => ({
            id: `project:${project.key}:${kind.key}`,
            name: kind.name,
            value: formatAmount(kind.amount, unit),
            depth: 1 as const,
          })),
        ]),
        ...(where.other
          ? [
              {
                id: "other",
                name: SCOPE_WORDS.other,
                value: formatAmount(where.other, unit),
                depth: 0 as const,
              },
            ]
          : []),
      ],
    },
    milestone: milestoneWords(summary.finishedEver),
    foot: PHONE_SETTINGS_WORDS.usageThere(home),
  };
}

/** The period and work the phone's Usage opens on, as the computer's does. */
export const PHONE_USAGE_QUERY = DEFAULT_USAGE_QUERY;

export type PhoneChoice = { value: string; label: string };

export type PhoneProject = {
  id: string;
  name: string;
  /**
   * The project of several repositories this row is one of (INF-4220): its
   * id, its name and its line, drawn once above its rows; absent for a
   * project of one.
   */
  group?: { id: string; name: string; line: string };
  /** How the project differs from a new one, in the row's own words; empty for none. */
  line: string;
  path?: string;
  personal: boolean;
  delivery: {
    title: string;
    description: string;
    /** The one thing a personal workspace says here, in place of a choice. */
    fixed?: string;
    value: string;
    choices: PhoneChoice[];
  };
  asks: { title: string; label: string; description: string; fixed: boolean; asksFirst: boolean };
  /**
   * Whether work that merges here on its own leaves a note
   * (docs/card-authoring.md, "Merge notes turned off"); absent for the
   * personal workspace and from a home that predates the setting. `info` is
   * what on and off do, behind the row's info mark.
   */
  mergeNotes?: { title: string; info: string; on: boolean };
  /**
   * Who answers its crewmates' decision cards (docs/fleet.md, "Decision
   * cards"); absent for the personal workspace, which always asks, and from a home that predates the setting.
   */
  decisionCards?: {
    title: string;
    description: string;
    /** What always waits for the captain, whatever the value. */
    consents: string;
    value: string;
    choices: PhoneChoice[];
  };
  rigor: {
    title: string;
    description: string;
    fixed?: string;
    value: string;
    choices: PhoneChoice[];
  };
  cost?: {
    title: string;
    description: string;
    value: "follow" | "amount" | "none";
    choices: PhoneChoice[];
    /** The amount Own amount starts from or holds, in estimated dollars. */
    usd: number;
    amountLabel: string;
    /** The amount's own button: the phone's number pad has no Return. */
    save: string;
  };
  notes: { text: string; warn: boolean }[];
};

export type PhoneProjects = {
  summary: string;
  projects: PhoneProject[];
  empty?: string;
  foot: string;
};

function costOf(limit: CostLimit | null | undefined): PhoneProject["cost"] {
  if (limit === undefined) return undefined;
  return {
    title: PROJECT_COST_WORDS.title,
    description: PROJECT_COST_WORDS.description,
    value: !limit ? "follow" : "usd" in limit ? "amount" : "none",
    choices: PROJECT_COST_WORDS.choices.map((choice) => ({ ...choice })),
    usd: limit && "usd" in limit ? limit.usd : COST_LIMIT_DEFAULT_USD,
    amountLabel: PROJECT_COST_WORDS.amount,
    save: PHONE_SETTINGS_WORDS.save,
  };
}

/** Settings → Projects on the phone: each project and the standing choices its row holds. */
export function projectsPage(input: {
  repos: RepoView[];
  /** The projects the repositories belong to (`inf:projects:list`); absent from an older phone. */
  projects?: ProjectView[];
  /** The projects folder, or null while it is unread. */
  folder: string | null;
  /** The computers that run work, or null where the first mate offers no Devices. */
  devices: DeviceSignIns[] | null;
  /** This computer's accounts, for the accounts each project may use; absent from an older phone. */
  accounts?: AccountView[];
  home: string;
}): PhoneProjects {
  const { repos, folder, devices, home } = input;
  // A project of several repositories is one group, named once above its rows (INF-4220).
  const entries = projectEntries(repos, input.projects ?? []);
  const groupOf = new Map<string, NonNullable<PhoneProject["group"]>>();
  for (const entry of entries)
    if (entry.kind === "several")
      for (const repo of entry.repos)
        groupOf.set(repo.id, {
          id: entry.project.id,
          name: entry.project.name,
          line: joinedRow([
            entry.project.key,
            m.settingsProjectsRepositoryCount({ count: entry.repos.length }),
          ]),
        });
  const projectOf = new Map<string, string>();
  for (const entry of entries)
    for (const repo of entry.kind === "one" ? [entry.repo] : entry.repos)
      if (entry.project) projectOf.set(repo.id, entry.project.id);
  const ordered = entries.flatMap((entry) => (entry.kind === "one" ? [entry.repo] : entry.repos));
  const projects = ordered.map((repo): PhoneProject => {
    const group = groupOf.get(repo.id);
    const personal = repo.kind === "personal";
    // As the computer's row: a project can be placed even before any computer is paired.
    const computers = devices?.length || repo.kind === "project" ? (devices ?? []) : null;
    const words = projectRowWords(repo, folder, computers ? runsOnWhere(repo, computers) : null);
    const cost = personal ? undefined : costOf(repo.costLimit);
    // A rigor the repository's own settings.json sets changes only in that file, as on the computer.
    // The project's Accounts row, read only, as the computer shows it once any account is limited.
    const projectId = projectOf.get(repo.id);
    const accounts =
      personal || !projectId
        ? undefined
        : projectAccountNames(input.accounts ?? [], devices ?? [], projectId);
    const rigorFromFile =
      repo.fileSettings?.settings.rigor !== undefined ? repo.fileSettings.commit : undefined;
    return {
      id: repo.id,
      name: repo.name,
      ...(group ? { group } : {}),
      line: words.join(" · "),
      ...(!personal && folder !== null && words.includes(PROJECT_ROW_WORDS.linked)
        ? { path: repo.path }
        : {}),
      personal,
      delivery: {
        title: PROJECT_POLICY_WORDS.deliveryTitle(personal),
        description: personal
          ? PROJECT_POLICY_WORDS.workspace
          : PROJECT_POLICY_WORDS.delivery(
              repo.batchesOffered !== false || repo.delivery === "queue-pr",
            ),
        ...(personal ? { fixed: PROJECT_ROW_WORDS.personal } : {}),
        value: repo.delivery,
        choices: personal
          ? []
          : projectDeliveryChoices(repo).map((value) => ({
              value,
              label: PROJECT_DELIVERY_WORDS[value],
            })),
      },
      asks: {
        title: AUTONOMY_SWITCH_NAME,
        label: repo.autonomy ? AUTONOMY_WORDS.putsInItself : AUTONOMY_WORDS.asksFirst,
        description: PROJECT_POLICY_WORDS.asks(personal, repo.autonomy),
        fixed: personal,
        asksFirst: !repo.autonomy,
      },
      ...(personal || repo.mergeNotes === undefined
        ? {}
        : {
            mergeNotes: {
              title: m.settingsProjectsMergeNotes(),
              info: m.settingsProjectsMergeNotesDescription(),
              on: repo.mergeNotes,
            },
          }),
      ...(personal || repo.decisionCards === undefined
        ? {}
        : {
            decisionCards: {
              title: DECISION_CARDS_WORDS.title,
              description: DECISION_CARDS_WORDS.description(decisionCardsOf(repo.decisionCards)),
              consents: DECISION_CARDS_WORDS.consents,
              value: decisionCardsOf(repo.decisionCards),
              choices: DECISION_CARDS.map((value) => ({
                value,
                label: DECISION_CARDS_WORDS.label(value),
              })),
            },
          }),
      rigor: {
        title: PROJECT_POLICY_WORDS.rigorTitle,
        description: rigorFromFile
          ? fileSettingWords(rigorFromFile)
          : PROJECT_POLICY_WORDS.rigor(personal),
        ...(personal
          ? { fixed: PROJECT_POLICY_WORDS.rigorNone }
          : rigorFromFile
            ? { fixed: RIGOR_LABELS[repo.rigor ?? "standard"] }
            : {}),
        value: repo.rigor ?? "standard",
        choices:
          personal || rigorFromFile
            ? []
            : (["quick", "standard", "reviewed"] as const).map((value) => ({
                value,
                label: RIGOR_WORDS[value],
              })),
      },
      ...(cost ? { cost } : {}),
      notes: personal
        ? []
        : [
            ...(accounts
              ? [
                  {
                    text:
                      accounts.length > 0
                        ? m.settingsProjectsAccountsLine({ accounts: formatList(accounts) })
                        : m.settingsProjectsAccountsNone(),
                    warn: accounts.length === 0,
                  },
                ]
              : []),
            ...(repo.batchesOffered !== false &&
            repo.origin &&
            repo.host &&
            !hostTakesBatches(repo.host)
              ? [{ text: batchNoHostWords(), warn: false }]
              : []),
          ],
    };
  });
  return {
    summary: projectsSummary(
      entries.map((entry) => (entry.kind === "one" ? entry.repo : (entry.repos[0] as RepoView))),
    ),
    projects,
    ...(repos.every((repo) => repo.kind === "personal")
      ? { empty: PHONE_SETTINGS_WORDS.noProjects(home) }
      : {}),
    foot: PHONE_SETTINGS_WORDS.projectsThere(home),
  };
}

export type PhoneRunbook = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  error?: string;
  /** A project's runbook: the repository and commit it comes from. */
  from?: string;
  /** A project's runbook: what waits on the person, each its own line. */
  notes?: string[];
  /** A project's runbook: the commit of the change waiting for Apply, and the button's words. */
  apply?: { commit: string; label: string };
  /** An added runbook: its Update or Turn back on, and its Remove. */
  presses?: PhoneAddedPress[];
};

/** A press on an added runbook's row, by its record's id; `ask` is the question that comes first. */
export type PhoneAddedPress = {
  kind: "update" | "turn-on" | "remove";
  id: string;
  label: string;
  ask?: { question: string; confirm: string; keep: string };
  /** What an Update that changed nothing says. */
  refused?: string;
};

export type PhoneRunbooks = {
  summary: string;
  lead: string;
  /** Built-in, yours, then one group per project whose own files bring runbooks (`project-<id>`). */
  groups: { id: string; label: string; empty?: string; books: PhoneRunbook[] }[];
  foot: string;
};

/** A project runbook's lines beside its row on the phone, in the order Settings shows them. */
function projectRunbookLines(
  project: ProjectRunbookView,
): Pick<PhoneRunbook, "from" | "notes" | "apply"> {
  const notes: string[] = [];
  if (project.asking) notes.push(m.settingsRunbooksProjectAsking());
  if (project.replaces) notes.push(m.settingsRunbooksProjectReplaces({ name: project.replaces }));
  if (project.panels?.length)
    notes.push(m.settingsRunbooksProjectPanels({ panels: formatList(project.panels) }));
  const waiting = project.waiting;
  if (waiting) {
    const commit = waiting.commit.slice(0, 7);
    notes.push(
      waiting.removed
        ? m.settingsRunbooksProjectRemoved({ commit })
        : waiting.more
          ? m.settingsRunbooksProjectAsksMore({ commit })
          : m.settingsRunbooksProjectWaiting({ commit }),
    );
    for (const file of waiting.files) {
      notes.push(
        file.change === "add"
          ? m.settingsRunbooksProjectFileAdded({ path: file.path })
          : file.change === "remove"
            ? m.settingsRunbooksProjectFileRemoved({ path: file.path })
            : m.settingsRunbooksProjectFileChanged({ path: file.path }),
      );
      if (file.before !== undefined) notes.push(`${m.projectFilesBefore()}\n${file.before}`);
      if (file.after !== undefined) notes.push(`${m.projectFilesAfter()}\n${file.after}`);
    }
  }
  return {
    from: project.commit
      ? m.settingsRunbooksProjectFrom({
          repository: project.repository.name,
          commit: project.commit.slice(0, 7),
        })
      : project.repository.name,
    ...(notes.length ? { notes } : {}),
    ...(waiting
      ? {
          apply: {
            commit: waiting.commit,
            label: waiting.more ? m.panelAllow() : m.projectFilesApply(),
          },
        }
      : {}),
  };
}

/** An added runbook's lines and presses on the phone, as its row on the computer has them. */
function addedLines(
  name: string,
  added: AddedItem,
): Pick<PhoneRunbook, "from" | "notes" | "error" | "presses"> {
  const line = addedStateLine(added);
  return {
    from: addedFromLine(added),
    ...(line ? (added.stopped ? { error: line } : { notes: [line] }) : {}),
    presses: [
      ...(added.stopped
        ? [{ kind: "turn-on" as const, id: added.id, label: m.settingsAddedTurnOn() }]
        : added.update !== undefined
          ? [
              {
                kind: "update" as const,
                id: added.id,
                label: m.settingsAddedUpdate(),
                refused: m.settingsAddedUpdateFailed(),
              },
            ]
          : []),
      {
        kind: "remove",
        id: added.id,
        label: m.settingsRunbooksRemoveConfirm(),
        ask: {
          question: m.settingsRunbooksRemoveAsk({ name }),
          confirm: m.settingsRunbooksRemoveConfirm(),
          keep: m.settingsRunbooksRemoveKeep(),
        },
      },
    ],
  };
}

/** Settings → Runbooks on the phone: the built-in ones and the person's own, each with its switch. */
export function runbooksPage(input: { books: RunbookView[]; home: string }): PhoneRunbooks {
  const { books, home } = input;
  const row = (book: RunbookView): PhoneRunbook => ({
    id: book.id,
    name: book.name,
    description: book.description,
    enabled: book.enabled,
    ...(book.added ? addedLines(runbookName(book), book.added) : {}),
    ...(book.error ? { error: book.error } : {}),
    // The phone's row has one line beside a runbook it cannot switch: the policy's words ride it.
    ...(book.policyOff && !book.error ? { error: m.settingsRunbooksPersonalPolicy() } : {}),
    ...(book.policyBlocked && !book.error ? { error: m.settingsRunbooksBlockedPolicy() } : {}),
    // The policy is the first mate's computer's, and a phone is never that computer, so it names it.
    ...(book.policyLocked && !book.error
      ? {
          error: hereAs(
            m.settingsPolicyRefused({
              setting: m.settingsPolicyRunbook({ name: runbookName(book) }),
            }),
            home,
          ),
        }
      : {}),
    ...(book.policyReplacedBy && !book.error
      ? { error: m.settingsRunbooksReplacedByPolicy({ name: book.policyReplacedBy }) }
      : {}),
    ...(book.project
      ? {
          ...projectRunbookLines(book.project),
          ...(book.project.policyOff && !book.error
            ? { error: m.settingsRunbooksProjectPolicy() }
            : {}),
        }
      : {}),
  });
  const builtin = books.filter((book) => book.source === "builtin");
  // A project's runbook carries no source; it has a group of its project's own.
  const yours = books.filter((book) => book.source !== "builtin" && !book.project);
  const projects = new Map<string, { label: string; books: RunbookView[] }>();
  for (const book of books) {
    if (!book.project) continue;
    const group = projects.get(book.project.id) ?? {
      label: m.settingsRunbooksFromProjectNamed({ project: book.project.name }),
      books: [],
    };
    group.books.push(book);
    projects.set(book.project.id, group);
  }
  return {
    summary: runbooksSummary(books),
    lead: PHONE_SETTINGS_WORDS.runbooksLead,
    groups: [
      { id: "builtin", label: m.settingsRunbooksBuiltIn(), books: builtin.map(row) },
      {
        id: "yours",
        label: m.settingsRunbooksYours(),
        ...(yours.length === 0 ? { empty: m.settingsRunbooksYoursEmpty() } : {}),
        books: yours.map(row),
      },
      ...[...projects.entries()].map(([id, group]) => ({
        id: `project-${id}`,
        label: group.label,
        books: group.books.map(row),
      })),
    ],
    foot: m.settingsRunbooksFolderRemote({ computer: home }),
  };
}

export type PhoneSharedItem = {
  id: string;
  name: string;
  by: string;
  description: string;
  /** Why the row has no Add: it is added, or the organization blocks it. */
  state?: string;
  add?: { label: string; name: string };
  /** Why the last Add put nothing up. */
  error?: string;
};

export type PhoneCommunity = {
  summary: string;
  /** The shared runbooks and panels; absent on the sample and with a computer too old to answer. */
  shared?: {
    find: string;
    none?: string;
    /** One part per kind, each complete on its own, so the page may place them anywhere. */
    sections: {
      id: SharedKind;
      label: string;
      empty?: string;
      items: PhoneSharedItem[];
      more?: { label: string; shown: number };
    }[];
  };
  notice?: { text: string; retry?: string };
  links: {
    label: string;
    open: string;
    rows: { id: string; title: string; line: string; url: string; name: string }[];
  };
};

export type PhoneCommunityInput = {
  /** The computer's last answer, or null when none came. */
  view: ListingsView | null;
  /**
   * What stands between the phone and the list: `ready`, nothing; `away`, its computer is out of
   * reach; `older`, that computer's Infinitary has no list; `sample`, there is no computer.
   */
  reach: "ready" | "away" | "older" | "sample";
  asking: boolean;
  /** Whether the computer refused the last read. */
  failed: boolean;
  starred: boolean;
  words: string;
  /** Rows shown of each kind, once Show more was pressed. */
  shown: Partial<Record<SharedKind, number>>;
  /** Why each item's last Add was refused, by its id. */
  refused: Record<string, ListedRefusal>;
  home: string;
  now: number;
};

/**
 * Settings → Community on the phone: what people share, then the project's pages. Every input is
 * optional to the page's shape, so the links draw before any computer has answered.
 */
export function communityPage(input: PhoneCommunityInput): PhoneCommunity {
  const { view, reach, home } = input;
  const rows = communityLinks(input.starred);
  const links = { label: m.settingsCommunityGroup(), open: m.settingsCommunityOpen(), rows };
  if (reach === "sample") return { summary: links.label, links };
  const summary = m.communityShared();
  if (reach === "older")
    return { summary, notice: { text: m.communityUpdateThere({ computer: home }) }, links };
  const never = !view || view.readAt === null;
  const notice = communityNotice(input, never);
  const asked = wordsAsked(input.words);
  const searching = asked.length > 0 && !never;
  const section = (id: SharedKind) => {
    const found = sharedItems(view?.listings ?? [], id, asked);
    const shown = input.shown[id] ?? FIRST_ROWS;
    return {
      id,
      label: sharedKindName(id),
      // Out of reach with nothing read, the notice above already says why.
      ...(found.length === 0 && !(never && reach === "away")
        ? { empty: noSharedItems(id, never, input.asking) }
        : {}),
      items: found.slice(0, shown).map((listing): PhoneSharedItem => {
        const { id: item, name, description, author } = listing;
        const why = input.refused[item];
        const state = view?.blocked?.includes(item)
          ? m.settingsPolicyBlocked()
          : view?.added?.includes(item)
            ? m.communityAdded()
            : undefined;
        return {
          id: item,
          name,
          by: m.communityBy({ author, version: newestListed(listing).version }),
          description,
          ...(state
            ? { state }
            : { add: { label: m.communityAdd(), name: m.communityAddNamed({ name }) } }),
          ...(why && !state ? { error: refusalWords(why) } : {}),
        };
      }),
      ...(found.length > shown
        ? { more: { label: m.communityShowMore(), shown: shown + MORE_ROWS } }
        : {}),
    };
  };
  const all = [section("runbook"), section("panel")];
  // A search leaves out a kind it found nothing in, and says so once when it found nothing at all.
  const sections = all.filter(
    (one) => one.items.length > 0 || (!searching && one.empty !== undefined),
  );
  const none = searching && sections.length === 0;
  return {
    summary,
    shared: {
      find: m.communityFind(),
      ...(none ? { none: m.communityNoMatch({ words: input.words.trim() }) } : {}),
      sections,
    },
    ...(notice ? { notice } : {}),
    links,
  };
}

/** Why the list is not the newest one, with Try again where the phone's computer can ask. */
function communityNotice(
  { view, reach, failed, home, now }: PhoneCommunityInput,
  never: boolean,
): PhoneCommunity["notice"] | null {
  if (reach === "away")
    return {
      text: never
        ? m.communityAwayRead({ computer: home })
        : m.communityAwayAdd({ computer: home }),
    };
  const text = staleListWords(failed ? "out-of-reach" : view?.state, view?.readAt ?? null, now);
  return text === null ? null : { text, retry: m.communityTryAgain() };
}

/** Every page by the name the phone asks for it. */
export const PHONE_PAGES = {
  intelligence: intelligencePage,
  automation: automationPage,
  automationRule: automationRulePage,
  usage: usagePage,
  projects: projectsPage,
  runbooks: runbooksPage,
  community: communityPage,
} as const;

export type PhonePageName = keyof typeof PHONE_PAGES;

/**
 * One page from the raw answers, both as JSON text: the whole seam between
 * the phone's Swift and this code. An unknown page or an input a function
 * cannot read throws, and the phone keeps the page it last drew.
 */
export function phonePage(name: string, input: string): string {
  const page = PHONE_PAGES[name as PhonePageName] as ((input: never) => unknown) | undefined;
  if (!page) throw new Error(`No Settings page is named ${name}`);
  return JSON.stringify(page(JSON.parse(input) as never));
}
