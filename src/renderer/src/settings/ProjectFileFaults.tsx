import type { AutomationList } from "@shared/automation";
import * as m from "@shared/i18n/messages.generated";
import {
  badRuleKeyOf,
  KEY_MAX,
  PROJECT_SETTINGS_PATH,
  type ProjectFileFault,
  panelFolderOf,
  ruleKeyOf,
  runbookFolderOf,
} from "@shared/projectFiles";
import { useEffect, useState } from "react";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { shortCommit } from "./AutomationFileRule";
import { ROW_GAP } from "./settingRows";

type Faults = NonNullable<Extract<AutomationList, { state: "ready" }>["files"]>;

/**
 * Faults in the project's own files (docs/project-files.md, "Faults"): per
 * repository, the default-branch commit read, each fault by its file, and
 * what it holds back, which keeps its last applied version. Nothing shows
 * while the files hold none.
 */
export function ProjectFileFaults({ repoIds }: { repoIds: readonly string[] }) {
  const [files, setFiles] = useState<Faults>([]);
  useEffect(
    () =>
      appReadExecutor().subscribe(
        "automation.list",
        {},
        {
          onValue: (value) => {
            const list = value as AutomationList;
            setFiles(list.state === "ready" ? (list.files ?? []) : []);
          },
          onError: () => setFiles([]),
        },
      ),
    [],
  );
  const shown = files.filter((one) => repoIds.includes(one.repoId));
  if (shown.length === 0) return null;
  return (
    <div
      data-project-file-faults=""
      style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: ROW_GAP }}
    >
      {shown.map((one) => (
        <section
          key={one.repoId}
          data-project-file-faults-repo={one.repoId}
          role="status"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            padding: "var(--space-2) var(--space-3)",
            borderRadius: "var(--radius-s)",
            background: "var(--warn-dim)",
            fontSize: "var(--text-sm)",
            color: "var(--fg-1)",
          }}
        >
          <strong style={{ fontWeight: 500 }}>
            {m.projectFilesFaultsTitle({ commit: shortCommit(one.commit) })}
          </strong>
          <ul style={{ margin: 0, paddingInlineStart: 18 }}>
            {one.faults.map((fault) => (
              <li key={`${fault.kind}:${fault.path}`}>{faultWords(fault)}</li>
            ))}
          </ul>
          {heldWords(one.faults).map((words) => (
            <span key={words} style={{ color: "var(--fg-2)" }}>
              {words}
            </span>
          ))}
        </section>
      ))}
    </div>
  );
}

function faultWords(fault: ProjectFileFault): string {
  const path = fault.path;
  switch (fault.kind) {
    case "too-large":
      return m.projectFilesFaultTooLarge({ path, limit: `${Math.round(fault.limit / 1024)} KB` });
    case "not-text":
      return m.projectFilesFaultNotText({ path });
    case "not-json":
      return m.projectFilesFaultNotJson({ path });
    case "grant":
      return m.projectFilesFaultGrant({ path, key: fault.key });
    case "unknown-key":
      return m.projectFilesFaultUnknownKey({ path, key: fault.key });
    case "invalid":
      return m.projectFilesFaultInvalid({ path, field: fault.field });
    case "too-often":
      return m.projectFilesFaultTooOften({ path, minutes: String(fault.minutes) });
    case "times-apart":
      return m.projectFilesFaultTimesApart({ path, minutes: String(fault.minutes) });
    case "time-zone":
      return m.projectFilesFaultTimeZone({ path, zone: fault.zone });
    case "passed":
      return m.projectFilesFaultPassed({ path });
    case "empty-prompt":
      return m.projectFilesFaultEmptyPrompt({ path });
    case "unpaired":
      return m.projectFilesFaultUnpaired({ path, missing: fault.missing });
    case "bad-key":
      return badRuleKeyOf(path) === "long"
        ? m.projectFilesFaultLongKey({ path, limit: KEY_MAX })
        : m.projectFilesFaultBadKey({ path });
    case "unknown-file":
      return m.projectFilesFaultUnknownFile({ path });
  }
}

/** What the faults hold back, once each: a rule by its key, the settings, a runbook or a panel. */
function heldWords(faults: readonly ProjectFileFault[]): string[] {
  const words = new Set<string>();
  for (const fault of faults) {
    const key = ruleKeyOf(fault.path);
    if (key) words.add(m.projectFilesHeldRule({ rule: key }));
    else if (fault.path === PROJECT_SETTINGS_PATH) words.add(m.projectFilesHeldSettings());
    else {
      const folder = runbookFolderOf(fault.path);
      const panel = panelFolderOf(fault.path);
      if (folder) words.add(m.projectFilesHeldRunbook({ runbook: folder }));
      else if (panel) words.add(m.projectFilesHeldPanel({ panel }));
    }
  }
  return [...words];
}
