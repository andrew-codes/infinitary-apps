import { type DeviceView, deviceRunsWork, wordedDeviceLabel } from "@shared/devices";
import { forgeOf } from "@shared/forge";
import type { ForgeProject, ForgesView } from "@shared/forges";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { ProjectAccountRef, RepoSetupSpec, RepoView } from "@shared/repos";
import { type ReactNode, useEffect, useId, useState } from "react";
import { mainMessageRefusal } from "../app/composer";
import { useCommandKeys } from "../app/keyHints";
import { useShellStore } from "../app/store";
import { Button, Input } from "../design";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { isView } from "../devices/viewWords";
import { AccountChoice, choosableAccounts } from "./AccountChoice";
import { AddressLink } from "./AddressLink";
import {
  ADD_PROJECT_WORDS,
  FOLDER_THERE_WORDS,
  newProjectWords,
  notAllListedWords,
  projectSignInWords,
  TASK_KEY_WORDS,
  taskKeyTyped,
} from "./addProjectWords";
import { startFirstmateMove } from "./firstmateMove";
import { FIRSTMATE_SELECT_STYLE } from "./GeneralTab";
import { type ProjectAccountChoice, ProjectAccountChoices } from "./ProjectAccountChoices";
import type { GroupProject } from "./projectGroups";

/** The add row's mode that takes a folder's path on the first mate's computer. */
const FOLDER_MODE = "folder";

/** The add row's mode that takes a folder's path on a computer that runs work, by its device id. */
const folderModeOn = (deviceId: string) => `folder:${deviceId}`;

/** The contract change a home lists once it adds a folder on a computer that runs work (`folder-bundle`). */
const FOLDER_BUNDLE = "folder-bundle";

/**
 * A computer that runs work whose folder Add project offers (docs/fleet.md,
 * "A folder on another computer"): by its folder picker when this window is
 * on it, by its path there otherwise.
 */
type FolderComputer = { id: string; name: string; here: boolean };

/**
 * Design skill components/projects/AddProject: the foot of the projects list
 * box, one button that opens the choices and the projects folder's line in
 * place. Setup continues if Settings closes. With `into` it is a project's Add a repository row (design skill
 * components/projects/ProjectRepositories, INF-4220): the same pills, no
 * task key, and what it adds joins that project.
 */
export function AddProject({
  repos,
  onAdded,
  into,
  notice,
  foot,
  first = false,
}: {
  repos: RepoView[];
  /** The projects folder's line, shown with the choices it applies to. */
  foot?: ReactNode;
  /** No project is listed yet, so its choices show at once. */
  first?: boolean;
  /**
   * What was added, with the confirmation this row shows for it, and whether
   * it was added from a project's Add a repository row.
   */
  onAdded: (repo: RepoView, said: string, intoProject: boolean) => void;
  into?: GroupProject;
  /**
   * A confirmation this row starts with: a project of one's own row, where
   * the add began, gives way to the project's group once it holds two.
   */
  notice?: string | null;
}) {
  // Several of these rows can be on the page at once, so each names its own fields.
  const ids = useId();
  const thisMac = useShellStore((s) => s.thisMac);
  const messageHeld = useShellStore(mainMessageRefusal);
  const moveFromFirstmateKeys = useCommandKeys("projects.move-from-firstmate");
  // A view adds a folder on the first mate's computer by its path there.
  const there = isView(thisMac) ? thisMac.name : null;
  const place = useFirstMatePlace();
  const [forges, setForges] = useState<ForgesView | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  // The choices wait behind Add project, and stand open where there is
  // nothing else to do yet: in a page's Add a repository, or before the first project.
  const [pressed, setPressed] = useState<boolean | null>(null);
  const choosing = into !== undefined || (pressed ?? first);
  const [folderPath, setFolderPath] = useState("");
  const [folderAccount, setFolderAccount] = useState("");
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  // The link the core last refused: adding it again lets the Account choice decide between accounts.
  const [refusedLink, setRefusedLink] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [projects, setProjects] = useState<ForgeProject[]>([]);
  // False when the host's listing stopped at its page budget: some projects were not read.
  const [complete, setComplete] = useState(true);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(notice ?? null);
  const [folder, setFolder] = useState("");
  // The task key the next added project takes; empty, it comes from the name.
  const [taskKey, setTaskKey] = useState("");
  const [accountChoices, setAccountChoices] = useState<ProjectAccountChoice[]>([]);
  const [homeTakesChoices, setHomeTakesChoices] = useState(false);
  // The first mate's own window always adds a folder on another computer; a view only once its home lists the change.
  const [homeBundles, setHomeBundles] = useState(!there);
  const [workers, setWorkers] = useState<readonly DeviceView[]>([]);
  useEffect(() => {
    if (!there) return;
    let live = true;
    void window.infinitary.app
      .healthcheck()
      .then((home) => {
        if (!live) return;
        setHomeTakesChoices(home.changes?.includes("project-setup-account-choices") ?? false);
        setHomeBundles(home.changes?.includes(FOLDER_BUNDLE) ?? false);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [there]);
  useEffect(() => {
    // The push can arrive before the first read answers, and is newer.
    let heard = false;
    const read = (devices: readonly DeviceView[]) =>
      setWorkers(devices.filter((device) => deviceRunsWork(device.kind)));
    const off = window.infinitary.devices.onDevices((devices) => {
      heard = true;
      read(devices);
    });
    void window.infinitary.devices.list().then(
      (devices) => {
        if (!heard) read(devices);
      },
      () => undefined,
    );
    return off;
  }, []);
  const ownId = isView(thisMac) ? thisMac.deviceId : undefined;
  const folderComputers: FolderComputer[] = homeBundles
    ? workers.map((device) => ({
        id: device.id,
        name: wordedDeviceLabel(device),
        here: device.id === ownId,
      }))
    : [];
  // A window on a computer that runs work picks its own folders with its own picker.
  const ownComputer = folderComputers.find((computer) => computer.here);
  const typedComputer = folderComputers.find((computer) => folderModeOn(computer.id) === mode);
  const offersChoices = !into && (!there || homeTakesChoices);
  useEffect(() => {
    const refresh = () =>
      void window.infinitary.forges
        .list()
        .then(setForges)
        .catch(() => undefined);
    refresh();
    const refreshFolder = () =>
      void window.infinitary.repos.folder().then((value) => setFolder(value.path));
    refreshFolder();
    const offForges = window.infinitary.forges.onChange(setForges);
    const offEvents = window.infinitary.events.on((event) => {
      if (event.type === "personalized") refreshFolder();
    });
    return () => {
      offForges();
      offEvents();
    };
  }, []);
  const host = forges?.hosts.find((entry) => entry.host === mode);
  const signedIn = !!forges?.signIns.some((entry) => entry.host === mode);
  // A host with several accounts lists one account's projects at a time,
  // and a project added from that list uses that account for everything.
  const hostAccounts = forges?.signIns.filter((entry) => entry.host === mode) ?? [];
  const [accountKey, setAccountKey] = useState<string | null>(null);
  const account =
    hostAccounts.find((entry) => (entry.key ?? entry.host) === accountKey) ?? hostAccounts[0];
  const listed = account ? (account.key ?? account.host) : host?.host;
  const forgeAccount =
    hostAccounts.length > 1 && account?.user ? { forgeAccount: account.user } : {};
  // A folder's host is known only once the core reads its git, so its choice lists every host's accounts.
  const folderAccounts = choosableAccounts(forges);
  const folderChoice = folderAccount ? { accountChoice: folderAccount } : {};
  // With such accounts the folder button opens a form that offers the choice before the folder is picked.
  const folderForm = !!there || folderAccounts.length > 0;
  const folderAccountChoice = folderAccounts.length > 0 && (
    <AccountChoice
      id={`${ids}-folder-account`}
      accounts={folderAccounts}
      forges={forges}
      value={folderAccount}
      onChange={setFolderAccount}
      disabled={!!busy}
    />
  );
  useEffect(() => {
    let live = true;
    setProjects([]);
    setComplete(true);
    if (!host || !signedIn || !listed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void window.infinitary.forges
      .projects(listed)
      .then(
        (listing) => {
          if (!live) return;
          setProjects(listing.projects);
          setComplete(listing.complete);
        },
        (caught) => {
          if (live) setError(caught instanceof Error ? caught.message : String(caught));
        },
      )
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [host, signedIn, listed]);
  const chooseMode = (next: string | null) => {
    setMode(next);
    setAccountKey(null);
    setError(null);
    setStatus(null);
    setSearch("");
    setLink("");
    setName("");
    setFolderPath("");
  };
  const add = async (spec: RepoSetupSpec, key: string) => {
    setBusy(key);
    setError(null);
    setStatus(null);
    try {
      const result = await window.infinitary.repos.setup(
        into ? { ...spec, project: into.key } : taskKey ? { ...spec, key: taskKey } : spec,
        offersChoices ? accountChoices.map(({ account }) => account) : undefined,
      );
      const said =
        into && result.created
          ? m.settingsAddRepositoryAdded({ name: result.repo.name, project: into.name })
          : result.copiedFrom
            ? m.settingsAddProjectAddedCopy({
                name: result.repo.name,
                // The label the person chose it by, which the core's name for it may not match.
                computer:
                  folderComputers.find((one) => spec.kind === "adopt" && one.id === spec.computer)
                    ?.name ?? result.copiedFrom.computer,
              })
            : result.initializedGit
              ? m.settingsAddProjectAddedGit({ name: result.repo.name })
              : result.leftFolder
                ? m.settingsAddProjectAddedLeftFolder({ name: result.repo.name })
                : result.created
                  ? m.settingsAddProjectAdded({ name: result.repo.name })
                  : m.settingsAddProjectAlreadyAdded({ name: result.repo.name });
      const failures = result.accountAccessFailed?.map(
        (account: ProjectAccountRef) =>
          accountChoices.find(
            (choice) =>
              choice.account.deviceId === account.deviceId &&
              choice.account.accountId === account.accountId,
          )?.label ?? account.accountId,
      );
      const notice = failures?.length
        ? m.settingsAddProjectSomeAccountsUnconfirmed({
            project: result.repo.name,
            accounts: formatList(failures),
          })
        : said;
      onAdded(result.repo, notice, !!into);
      if (result.created) {
        setTaskKey("");
        setAccountChoices([]);
      }
      setStatus(notice);
    } catch (caught) {
      if (spec.kind === "clone" && key === "link") setRefusedLink(spec.origin);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  };
  const chooseFolder = async (computer?: string) => {
    setError(null);
    setStatus(null);
    setBusy("folder");
    try {
      const path = await window.infinitary.app.chooseFolder();
      if (path)
        await add(
          { kind: "adopt", path, ...folderChoice, ...(computer ? { computer } : {}) },
          "folder",
        );
    } catch {
      setError(m.settingsProjectsFolderPickerFailed());
    } finally {
      setBusy(null);
    }
  };
  const migrateFirstmate = async () => {
    if (messageHeld !== null || busy) return;
    setError(null);
    setStatus(null);
    setBusy("firstmate");
    try {
      const outcome = await startFirstmateMove({ goHome: true });
      if (outcome.kind === "refused") setError(outcome.text);
    } finally {
      setBusy(null);
    }
  };
  const addLink = () => {
    if (!host) return;
    if (forgeOf(link.trim()).host !== host.host) {
      setError(m.settingsAddProjectWrongHost({ host: host.name }));
      return;
    }
    // The core picks the account that can open a pasted link. Added again after a refusal, the
    // Account choice decides, which the core heeds only when several accounts could serve it.
    const origin = link.trim();
    void add(
      {
        kind: "clone",
        origin,
        ...(refusedLink === origin && hostAccounts.length > 1 && account?.user
          ? { accountChoice: account.user }
          : {}),
      },
      "link",
    );
  };
  return (
    <section
      aria-label={
        into ? m.settingsAddRepositoryLabel({ project: into.name }) : m.settingsAddProjectLabel()
      }
      {...(into ? { "data-add-repository": into.key } : { "data-add-project": "" })}
      style={{
        padding: "var(--space-4) var(--space-4) var(--space-3)",
        fontSize: "var(--text-sm)",
        overflowWrap: "anywhere",
      }}
    >
      {!into && (
        <Button
          variant="secondary"
          size="sm"
          aria-expanded={choosing}
          disabled={!!busy}
          data-add-project-open=""
          onClick={() => {
            chooseMode(null);
            setPressed(!choosing);
          }}
        >
          <PlusMark />
          {m.settingsAddProjectLabel()}
        </Button>
      )}
      {choosing && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "var(--space-2)",
            marginTop: into ? 0 : "var(--space-3)",
          }}
        >
          {into && (
            <span
              style={{
                color: "var(--fg-3)",
                fontSize: "var(--text-xs)",
                letterSpacing: "var(--tracking-label)",
                textTransform: "uppercase",
              }}
            >
              {m.settingsAddRepositoryTitle()}
            </span>
          )}
          <Button
            variant="secondary"
            size="sm"
            style={{ borderRadius: "var(--radius-pill)" }}
            disabled={!!busy}
            {...(folderForm ? { "aria-expanded": mode === FOLDER_MODE } : {})}
            onClick={() =>
              folderForm
                ? chooseMode(mode === FOLDER_MODE ? null : FOLDER_MODE)
                : void chooseFolder()
            }
          >
            {into && <PlusMark />}
            {there ? FOLDER_THERE_WORDS.button(there) : ADD_PROJECT_WORDS.folderHere}
          </Button>
          {ownComputer && (
            <Button
              variant="secondary"
              size="sm"
              style={{ borderRadius: "var(--radius-pill)" }}
              disabled={!!busy}
              data-add-project-folder-on={ownComputer.id}
              onClick={() => void chooseFolder(ownComputer.id)}
            >
              {into && <PlusMark />}
              {ADD_PROJECT_WORDS.folderHere}
            </Button>
          )}
          {folderComputers
            .filter((computer) => !computer.here)
            .map((computer) => (
              <Button
                key={computer.id}
                variant="secondary"
                size="sm"
                style={{ borderRadius: "var(--radius-pill)" }}
                disabled={!!busy}
                data-add-project-folder-on={computer.id}
                aria-expanded={mode === folderModeOn(computer.id)}
                onClick={() =>
                  chooseMode(mode === folderModeOn(computer.id) ? null : folderModeOn(computer.id))
                }
              >
                {into && <PlusMark />}
                {FOLDER_THERE_WORDS.button(computer.name)}
              </Button>
            ))}
          {forges?.hosts.map((entry) => (
            <Button
              key={entry.host}
              variant="secondary"
              size="sm"
              style={{ borderRadius: "var(--radius-pill)" }}
              disabled={!!busy}
              aria-expanded={mode === entry.host}
              onClick={() => chooseMode(mode === entry.host ? null : entry.host)}
            >
              {into && <PlusMark />}
              {m.settingsAddProjectHostRepo({ host: entry.name })}
            </Button>
          ))}
          <Button
            variant="secondary"
            size="sm"
            style={{ borderRadius: "var(--radius-pill)" }}
            disabled={!!busy}
            aria-expanded={mode === "new"}
            onClick={() => chooseMode(mode === "new" ? null : "new")}
          >
            {into && <PlusMark />}
            {into ? m.settingsAddRepositoryNew() : m.settingsAddProjectNew()}
          </Button>
          {!into && (
            <Button
              variant="secondary"
              size="sm"
              data-add-project-firstmate=""
              style={{ borderRadius: "var(--radius-pill)" }}
              disabled={!!busy}
              off={messageHeld !== null}
              note={messageHeld ?? undefined}
              {...moveFromFirstmateKeys}
              onClick={() => void migrateFirstmate()}
            >
              {into && <PlusMark />}
              {m.settingsAddProjectFirstmate()}
            </Button>
          )}
        </div>
      )}
      {into && (
        <p style={{ color: "var(--fg-3)", margin: "var(--space-2) 0 0" }}>
          {m.settingsAddRepositoryNext({ key: into.key, project: into.name })}
        </p>
      )}
      {!into && choosing && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "var(--space-2)",
            marginTop: "var(--space-3)",
            color: "var(--fg-2)",
          }}
        >
          <label htmlFor={`${ids}-key`}>{TASK_KEY_WORDS.label}</label>
          <Input
            id={`${ids}-key`}
            mono
            value={taskKey}
            placeholder={TASK_KEY_WORDS.placeholder}
            onChange={(event) => {
              setTaskKey(taskKeyTyped(event.target.value));
              setError(null);
              setStatus(null);
            }}
            disabled={!!busy}
            // A small Button's height, and wide enough for the placeholder's 13
            // mono characters with their padding and border.
            style={{
              width: "calc(13ch + 2 * var(--space-3) + var(--space-1))",
              padding: "calc(var(--space-1) * 1.5) var(--space-3)",
              fontSize: "var(--text-sm)",
            }}
          />
        </div>
      )}
      {!into && choosing && taskKey && (
        <p style={{ color: "var(--fg-3)", margin: "var(--space-2) 0 0" }}>
          {TASK_KEY_WORDS.next(taskKey)}
        </p>
      )}
      {choosing && offersChoices && (
        <ProjectAccountChoices
          chosen={accountChoices}
          onChoose={setAccountChoices}
          busy={Boolean(busy)}
        />
      )}
      {mode && (
        <div
          style={{
            borderTop: "1px solid var(--line-1)",
            marginTop: "var(--space-3)",
            paddingTop: "var(--space-3)",
          }}
        >
          {(mode === FOLDER_MODE && there) || typedComputer ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void add(
                  {
                    kind: "adopt",
                    path: folderPath.trim(),
                    ...folderChoice,
                    ...(typedComputer ? { computer: typedComputer.id } : {}),
                  },
                  "folder",
                );
              }}
            >
              <label htmlFor={`${ids}-folder`}>
                {FOLDER_THERE_WORDS.label(typedComputer?.name ?? there ?? "")}
              </label>
              <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
                <Input
                  id={`${ids}-folder`}
                  value={folderPath}
                  onChange={(event) => setFolderPath(event.target.value)}
                  disabled={!!busy}
                  required
                  mono
                />
                <Button type="submit" size="sm" disabled={!!busy || !folderPath.trim()}>
                  {busy === "folder" ? m.settingsAddProjectAdding() : FOLDER_THERE_WORDS.add}
                </Button>
              </div>
              {folderAccountChoice}
              {typedComputer && (
                <p style={{ color: "var(--fg-3)" }}>
                  {FOLDER_THERE_WORDS.copied(typedComputer.name)}
                </p>
              )}
            </form>
          ) : mode === FOLDER_MODE ? (
            <div>
              {folderAccountChoice}
              <Button size="sm" disabled={!!busy} onClick={() => void chooseFolder()}>
                {busy === "folder" ? m.settingsAddProjectAdding() : ADD_PROJECT_WORDS.folderHere}
              </Button>
            </div>
          ) : mode === "new" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void add({ kind: "init", name: name.trim() }, "new");
              }}
            >
              <label htmlFor={`${ids}-name`}>{m.settingsAddProjectName()}</label>
              <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
                <Input
                  id={`${ids}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={!!busy}
                  required
                  mono
                />
                <Button type="submit" size="sm" disabled={!!busy || !name.trim()}>
                  {busy === "new" ? m.settingsAddProjectAdding() : m.settingsAddProjectStart()}
                </Button>
              </div>
              <p style={{ color: "var(--fg-3)" }}>{newProjectWords(folder, place)}</p>
            </form>
          ) : (
            host && (
              <>
                {!signedIn && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      useShellStore.setState({
                        settingsSection: "integrations",
                        pendingForgeSignIn: host.host,
                      })
                    }
                  >
                    {projectSignInWords(host.name)}
                  </Button>
                )}
                {signedIn && (
                  <div>
                    {hostAccounts.length > 1 && (
                      <p data-add-project-account="">
                        <label htmlFor={`${ids}-account`}>{m.settingsAddProjectAccount()}</label>{" "}
                        <select
                          id={`${ids}-account`}
                          value={listed}
                          disabled={!!busy}
                          onChange={(event) => setAccountKey(event.target.value)}
                          style={{ ...FIRSTMATE_SELECT_STYLE, fontFamily: "var(--font-ui)" }}
                        >
                          {hostAccounts.map((entry) => (
                            <option key={entry.key ?? entry.host} value={entry.key ?? entry.host}>
                              {entry.login ?? entry.host}
                            </option>
                          ))}
                        </select>
                      </p>
                    )}
                    <p>{m.settingsAddProjectYourRepos({ host: host.name })}</p>
                    <Input
                      aria-label={m.settingsAddProjectFind()}
                      placeholder={m.settingsAddProjectFind()}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    {loading && <p role="status">{m.settingsAddProjectReading()}</p>}
                    {projects
                      .filter((project) =>
                        project.fullName.toLowerCase().includes(search.toLowerCase()),
                      )
                      .map((project) => {
                        const added = repos.some(
                          (repo) =>
                            repo.kind !== "personal" &&
                            forgeOf(repo.origin).host === host.host &&
                            `${forgeOf(repo.origin).owner}/${forgeOf(repo.origin).name}`.toLowerCase() ===
                              project.fullName.toLowerCase(),
                        );
                        return (
                          <div
                            key={project.fullName}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "var(--space-2)",
                              padding: "var(--space-2) 0",
                              borderBottom: "1px solid var(--line-1)",
                            }}
                          >
                            <span
                              style={{ fontFamily: "var(--font-mono)", overflowWrap: "anywhere" }}
                            >
                              {project.fullName}
                              {project.private && (
                                <span
                                  style={{ color: "var(--fg-3)", fontFamily: "var(--font-ui)" }}
                                >
                                  {" "}
                                  {m.settingsAddProjectPrivate()}
                                </span>
                              )}
                            </span>
                            {added ? (
                              <span style={{ color: "var(--fg-3)" }}>
                                {m.settingsAddProjectAddedMark()}
                              </span>
                            ) : (
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={!!busy}
                                onClick={() =>
                                  void add(
                                    { kind: "clone", origin: project.cloneUrl, ...forgeAccount },
                                    project.fullName,
                                  )
                                }
                              >
                                {busy === project.fullName
                                  ? m.settingsAddProjectAdding()
                                  : m.settingsAddProjectAdd()}
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    {!loading && !complete && (
                      <p data-add-project-not-all-listed="" style={{ color: "var(--fg-3)" }}>
                        {notAllListedWords(host.name)}
                      </p>
                    )}
                  </div>
                )}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    addLink();
                  }}
                  style={{ marginTop: "var(--space-3)" }}
                >
                  <label htmlFor={`${ids}-link`}>
                    {signedIn
                      ? ADD_PROJECT_WORDS.orPasteLink(host.name)
                      : m.settingsAddProjectPasteLink({ host: host.name })}
                  </label>
                  <div
                    style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-2)" }}
                  >
                    <Input
                      id={`${ids}-link`}
                      mono
                      placeholder={`https://${host.host}/owner/project`}
                      value={link}
                      onChange={(event) => setLink(event.target.value)}
                      disabled={!!busy}
                      required
                    />
                    <Button type="submit" size="sm" disabled={!!busy || !link.trim()}>
                      {busy === "link" ? m.settingsAddProjectAdding() : m.settingsAddProjectAdd()}
                    </Button>
                  </div>
                  {into && (
                    <p style={{ color: "var(--fg-3)" }}>
                      {m.settingsAddProjectGoesInto({ folder })}
                    </p>
                  )}
                </form>
              </>
            )
          )}
          {into && (
            <Button variant="ghost" size="sm" onClick={() => chooseMode(null)}>
              {m.settingsAddProjectClose()}
            </Button>
          )}
        </div>
      )}
      <div
        role="status"
        aria-live="polite"
        style={{
          color: error ? "var(--danger)" : "var(--fg-3)",
          marginTop: error || status || busy === "folder" ? "var(--space-2)" : 0,
        }}
      >
        {error ? (
          <WithPage words={error} />
        ) : (
          (status ?? (busy === "folder" ? m.settingsAddProjectAdding() : null))
        )}
      </div>
      {choosing && foot}
    </section>
  );
}

/** A refusal with the page it names as a link, such as the one where an organization's owner approves the app. */
function WithPage({ words }: { words: string }) {
  const page = /https:\/\/[!-~]*[\w/=-]/.exec(words);
  if (!page) return words;
  const { host, pathname } = new URL(page[0]);
  return (
    <>
      {words.slice(0, page.index)}
      <AddressLink address={`https://${host}${pathname}`} url={page[0]} />
      {words.slice(page.index + page[0].length)}
    </>
  );
}

/** The plus each Add project pill leads with. */
function PlusMark() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d="M5 12h14M12 5v14" />
    </svg>
  );
}
