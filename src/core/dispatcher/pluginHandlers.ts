import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { askedFromAView, askingViewActor } from "../askedFromAView";
import type { CoreServices } from "../coreServices";
import type { HostCapabilities } from "../host";
import {
  appPanelChangeGrant,
  appPanelGatesOf,
  appPanelsFor,
  appPanelVersion,
} from "../personal/appPanelsServed";
import { panelChange, windowOfDevice } from "../personal/panelChange";
import { readPanelGraph } from "../personal/panelGraph";
import {
  type PanelLibraryFile,
  readAppPanelFiles,
  readPanelLibrary,
} from "../personal/panelLibrary";

type PluginHandlers = {
  [C in Extract<
    CoreInvokeChannel,
    | "inf:plugins:personal:list"
    | "inf:plugins:kept-file"
    | "inf:plugins:files"
    | "inf:plugins:library"
    | "inf:plugins:app-panels"
    | "inf:plugins:app-panel-files"
    | "inf:plugins:personal:mounts"
    | "inf:plugins:invoke"
    | "inf:plugins:db"
    | "inf:plugins:retry"
    | "inf:plugins:update"
    | "inf:plugins:allow"
    | "inf:plugins:ask-firstmate"
    | "inf:plugins:pressed"
    | "inf:plugins:off-panels"
    | "inf:plugins:remove"
    | "inf:plugins:integrations"
    | "inf:plugins:ask-again"
    | "inf:plugins:settings:change"
  >]: (...args: InvokeRequest<C>) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/**
 * The panel channels: a window or a phone reads a panel's files and runs its
 * calls. `outer` reads the dispatcher's own entry, built after these
 * handlers, so a panel's change of a setting runs as the captain's write.
 */
export function pluginHandlers(
  services: CoreServices,
  host: HostCapabilities,
  outer: () => Parameters<typeof panelChange>[0],
): PluginHandlers {
  /** The panel library as this run read it, which its build fixed (`inf:plugins:library`). */
  let panelLibrary: Promise<PanelLibraryFile[]> | undefined;
  return {
    // Personal extensions (talk-to-personalize Step 2).
    // A panel being built shows only in a window on this computer
    // (docs/view.md, "Panels in every window").
    "inf:plugins:personal:list": () => {
      const snapshot = services.personal.snapshot();
      return askedFromAView() ? { extensions: snapshot.extensions } : snapshot;
    },
    "inf:plugins:kept-file": (panelId, fileId, offset) =>
      services.personal.keptFilePiece(panelId, fileId, offset),
    "inf:plugins:files": async (request) => {
      if (request.draft && askedFromAView()) return null;
      const dir = services.personal.framePanelDir(
        request.source,
        request.id,
        request.version,
        request.draft ? { draft: true } : {},
      );
      if (!dir) return null;
      const files = await readPanelGraph(dir);
      return {
        builtFor: host.app.version,
        files: [...files].map(([path, bytes]) => ({
          path,
          data: Buffer.from(bytes).toString("base64"),
        })),
      };
    },
    // The library a panel's files import, for a phone or a window on another
    // version (docs/view.md): only at this computer's version, read once a run.
    "inf:plugins:library": async ({ version }) => {
      const lib = host.frameLib;
      if (!lib || version !== host.app.version) return null;
      panelLibrary ??= readPanelLibrary(lib).catch((error: unknown) => {
        panelLibrary = undefined;
        throw error;
      });
      return { version, files: await panelLibrary };
    },
    // The app's own panels a phone may draw (docs/view.md, "The app's own
    // panels on the phone"), and one of them's files at the version listed.
    "inf:plugins:app-panels": () =>
      appPanelsFor(appPanelGatesOf(services), host.frameLib?.pins, host.app.version),
    "inf:plugins:app-panel-files": async ({ id, version }) => {
      const lib = host.frameLib;
      if (!lib) return null;
      const shown = appPanelsFor(appPanelGatesOf(services), lib.pins, host.app.version);
      if (appPanelVersion(shown, id) !== version) return null;
      return { builtFor: host.app.version, files: await readAppPanelFiles(lib, id) };
    },
    // The placement a crewmate waits on is this computer's window's: a
    // window on another computer places its panels its own way.
    "inf:plugins:personal:mounts": (mounts) => {
      if (!askedFromAView()) services.panelMounts.note(mounts);
      return { ok: true };
    },
    "inf:plugins:invoke": (extensionId, action, input, options) =>
      services.personal.invoke(extensionId, action, input, options),
    "inf:plugins:db": (request) => services.personal.storeRequest(request),
    "inf:plugins:retry": (extensionId, options) => services.personal.retry(extensionId, options),
    "inf:plugins:update": (extensionId) => services.personal.askUpdate(extensionId),
    // A project panel's Allow puts its add card up: the panel's own, or its runbook's.
    "inf:plugins:allow": (extensionId) => {
      const panel = services.projectPanels.itemOf(extensionId);
      if (panel) return services.projectPanels.allow(panel);
      const runbook = services.projectRunbooks.itemOf(extensionId);
      return runbook ? services.projectRunbooks.allow(runbook) : false;
    },
    "inf:plugins:ask-firstmate": (extensionId) => services.personal.askFirstmate(extensionId),
    "inf:plugins:pressed": (extensionId) => services.personal.notePressed(extensionId),
    "inf:plugins:off-panels": () => services.personal.offPanels(),
    "inf:plugins:remove": (extensionId, source) => services.removePanel(extensionId, source),
    "inf:plugins:integrations": (extensionId, request, options) =>
      services.personal.integrationsRequest(extensionId, request, options),
    "inf:plugins:ask-again": (extensionId, integration, action) =>
      services.personal.askAgain(extensionId, integration, action),
    // A panel's change of a setting it was granted, run as the captain
    // (`personal/panelChange.ts`), from whichever window or phone asked it.
    "inf:plugins:settings:change": (extensionId, action, value) =>
      panelChange(
        outer(),
        (id, name) =>
          appPanelChangeGrant(appPanelGatesOf(services), id, name) ??
          services.personal.changeGrant(id, name),
        extensionId,
        action,
        value,
        askingViewActor(),
        windowOfDevice(outer()),
      ),
  };
}
