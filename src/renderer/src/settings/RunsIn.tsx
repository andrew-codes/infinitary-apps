import * as m from "@shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import { type RepoView, runsHereOnly } from "@shared/repos";
import {
  CONTAINER_RUNTIMES,
  type ContainerRuntime,
  type RunsIn,
  type RuntimeFact,
  runsInSchema,
} from "@shared/runsIn";
import { containerAppMark, runsInLabel } from "@shared/runsInWords";
import type { DeviceSignIns } from "@shared/signIns";
import { useEffect, useState } from "react";

/**
 * The one computer whose container apps a project's Runs in marks: null is
 * the first mate's, and undefined is none, where the computer is chosen at
 * each start or is not in reach to say.
 */
export function markedComputer(
  repo: RepoView,
  computers: readonly DeviceSignIns[] | null,
): string | null | undefined {
  if (runsHereOnly(repo) || !repo.runsOn) return null;
  if (repo.runsOn === AUTOMATIC_COMPUTER) return undefined;
  const computer = computers?.find((each) => each.deviceId === repo.runsOn);
  return computer?.reach === "in-reach" ? computer.deviceId : undefined;
}

/** How that computer's container apps were when the page opened on it, or null until it says. */
export function useContainerApps(computer: string | null | undefined): RuntimeFact[] | null {
  const [said, setSaid] = useState<{ computer: string | null; apps: RuntimeFact[] | null }>();
  useEffect(() => {
    if (computer === undefined) return;
    let live = true;
    window.infinitary.devices.containerApps(computer).then(
      (apps) => live && setSaid({ computer, apps }),
      // A home from before this read refuses it, and its options stay unmarked.
      () => live && setSaid({ computer, apps: null }),
    );
    return () => {
      live = false;
    };
  }, [computer]);
  // What another computer said marks nothing while this one is still asked.
  return said && said.computer === computer ? said.apps : null;
}

/** A project's Runs in with its chosen computer's container apps marked. */
export function ProjectRunsIn({
  repo,
  computers,
  onChoose,
}: {
  repo: RepoView;
  computers: readonly DeviceSignIns[] | null;
  onChoose: (runsIn: RunsIn) => void;
}) {
  const apps = useContainerApps(markedComputer(repo, computers));
  return <RunsInControl repo={repo} apps={apps} onChoose={onChoose} />;
}

/**
 * A project's Runs in (design skill `components/devices/RunsIn`;
 * docs/worker-environments.md, "In the app"): whether its next task's
 * commands run in a working copy on the computer or in a local container. A
 * value this build does not know stays shown, as an option of its own.
 */
export function RunsInControl({
  repo,
  apps,
  onChoose,
}: {
  repo: Pick<RepoView, "runsIn">;
  apps: readonly RuntimeFact[] | null;
  onChoose: (runsIn: RunsIn) => void;
}) {
  const chosen = repo.runsIn ?? null;
  const unknown = chosen !== null && !runsInSchema.safeParse(chosen).success;
  const option = (runtime: ContainerRuntime) => {
    const fact = apps?.find((each) => each.runtime === runtime);
    const mark = fact ? containerAppMark(fact.state) : "";
    return `${runsInLabel(runtime)}${mark && ` · ${mark}`}`;
  };
  return (
    <select
      aria-label={m.settingsProjectsRunsIn()}
      className="fm-runs-on"
      value={chosen ?? ""}
      onChange={(event) => onChoose(runsInSchema.parse(event.target.value || null))}
    >
      <option value="">{runsInLabel(null)}</option>
      <optgroup label={m.settingsProjectsRunsInContainer()}>
        {CONTAINER_RUNTIMES.map((runtime) => (
          <option key={runtime} value={runtime}>
            {option(runtime)}
          </option>
        ))}
      </optgroup>
      {unknown && (
        <option value={chosen} disabled>
          {runsInLabel(chosen)}
        </option>
      )}
    </select>
  );
}
