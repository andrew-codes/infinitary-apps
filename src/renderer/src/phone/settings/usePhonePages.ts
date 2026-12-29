import type { AutomationList, AutomationRun } from "@shared/automation";
import type { UsagePeriod, UsageSummary, UsageUnit } from "@shared/usage";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useShellStore } from "../../app/store";
import { changesOff, type ViewMac } from "../../devices/viewWords";
import {
  automationPage,
  automationRulePage,
  intelligencePage,
  PHONE_USAGE_QUERY,
  projectsPage,
  runbooksPage,
  usagePage,
} from "../../settings/phonePages";
import { useDeviceSignIns } from "../../settings/useDeviceSignIns";
import { useCatalogReading, useReading } from "./useReading";

/** How often the accounts are read again with nothing said, as Intelligence reads them in a wide window. */
const ACCOUNTS_EVERY_MS = 10_000;

/** The change being saved, by what asked for it, and why the last one was refused, in the computer's words. */
export type PhoneChanges = {
  off: boolean;
  busy: string | null;
  problem: { id: string; words: string } | null;
  run: (id: string, work: () => Promise<unknown>) => Promise<boolean>;
  forget: () => void;
};

export function usePhoneChanges(): PhoneChanges {
  const off = useShellStore((s) => changesOff(s.thisMac));
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<PhoneChanges["problem"]>(null);
  const run = useCallback(async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setProblem(null);
    try {
      await work();
      return true;
    } catch (caught) {
      setProblem({ id, words: caught instanceof Error ? caught.message : String(caught) });
      return false;
    } finally {
      setBusy(null);
    }
  }, []);
  const forget = useCallback(() => setProblem(null), []);
  return { off: off || busy !== null, busy, problem, run, forget };
}

/**
 * The computer's own Settings pages for the phone layout: the same requests
 * the iPhone app makes, through the same row rules (`settings/phonePages.ts`),
 * so no rule or sentence is written twice. A page is null until its
 * computer answered, and stays off the list until then.
 */
export function usePhonePages(mac: ViewMac) {
  const api = window.infinitary;
  const home = mac.name;
  const devices = useDeviceSignIns();
  const accounts = useReading(
    "accounts",
    () =>
      Promise.all([
        api.accounts.list(),
        api.quota.snapshot(),
        api.auth.providers(),
        api.settings.getFirstmateAccount().catch(() => null),
      ]),
    ACCOUNTS_EVERY_MS,
  );
  const repos = useReading("repos", () => api.repos.list());
  const names = useReading("names", () => api.projects.list());
  const folder = useReading("folder", () => api.repos.folder());
  const books = useReading("books", () => api.settings.getRunbooks());
  const automations = useCatalogReading<AutomationList>("automation.list", {});
  const [period, setPeriod] = useState<UsagePeriod>(PHONE_USAGE_QUERY.period);
  // The unit starts as the window's and changes nothing it saves.
  const [unit, setUnit] = useState<UsageUnit>(() => useShellStore.getState().usageUnit);
  const usage = useCatalogReading<UsageSummary>("usage.summary", { ...PHONE_USAGE_QUERY, period });
  // Another period's reading stays until the new one comes, so the page never empties.
  const [lastUsage, setLastUsage] = useState(usage);
  if (usage && usage !== lastUsage) setLastUsage(usage);

  const { refresh: readRepos } = repos;
  useEffect(
    () =>
      api.events.on((event) => {
        if (/^repo_(setup|unregistered|configured|runs_on|batch)$/.test(event.type))
          void readRepos();
      }),
    [readRepos],
  );

  return {
    home,
    projects: useMemo(
      () =>
        repos.value &&
        projectsPage({
          repos: repos.value,
          projects: names.value ?? [],
          folder: folder.value?.path ?? null,
          devices,
          accounts: accounts.value?.[0] ?? [],
          home,
        }),
      [repos.value, names.value, folder.value, devices, accounts.value, home],
    ),
    intelligence: useMemo(() => {
      if (!accounts.value) return null;
      const [list, snapshot, providers, firstmateAccount] = accounts.value;
      return intelligencePage({
        accounts: list,
        snapshot,
        providers,
        devices,
        firstmateAccount,
        home,
        now: Date.now(),
      });
    }, [accounts.value, devices, home]),
    runbooks: useMemo(
      () => books.value && runbooksPage({ books: books.value, home }),
      [books.value, home],
    ),
    usage: useMemo(
      () => lastUsage && usagePage({ summary: lastUsage, unit, home }),
      [lastUsage, unit, home],
    ),
    automation: useMemo(
      () => automations && automationPage({ list: automations, home }),
      [automations, home],
    ),
    usagePick: { period, setPeriod, unit, setUnit },
    raw: { automations: automations, names: names.value },
    refresh: { projects: repos.refresh, runbooks: books.refresh },
  };
}

export type PhonePages = ReturnType<typeof usePhonePages>;

/** One automation's page: what the list says at once, then its next dates and its runs as they come. */
export function useRulePage(id: string | null, pages: PhonePages) {
  const api = window.infinitary;
  const list: AutomationList | null = pages.raw.automations;
  const rule = list?.rules.find((each) => each.id === id) ?? null;
  // A saved change is a new revision or state, so its dates and runs are read again.
  const key = rule ? `${rule.id}:${rule.revision}:${rule.state}:${rule.lastFired}` : "none";
  const dates = useReading(`dates:${key}`, async () =>
    rule ? (await api.automation.preview(rule.spec)).dates : null,
  );
  const runs = useCatalogReading<AutomationRun[]>(
    "automation.history",
    rule ? { id: rule.id } : null,
  );
  const integrations = useReading(`integrations:${key}`, async () =>
    rule?.spec.kind === "event" ? api.integrations.list() : null,
  );
  return useMemo(
    () =>
      rule &&
      automationRulePage({
        rule,
        dates: dates.value,
        runs,
        projects: pages.raw.names ?? [],
        integrations: integrations.value,
        home: pages.home,
        now: Date.now(),
      }),
    [rule, dates.value, runs, pages.raw.names, integrations.value, pages.home],
  );
}
