import type {
  HomeConnection,
  ViewDeviceContact,
  WorkDeviceContact,
  WorkDeviceVersion,
} from "./connectionTypes";

/**
 * Who listens to the home's connection and what each was told: the computers
 * and views that come in reach and go, their versions, an app copy's bytes
 * and where the home listens. A listener that throws stops no other.
 */
export function connectionContacts({
  listeningNow,
  onProblem,
}: {
  listeningNow: () => string[];
  onProblem: (text: string) => void;
}) {
  const workListeners = new Set<(contact: WorkDeviceContact) => void>();
  const sentListeners = new Set<(deviceId: string, bytes: number) => void>();
  const tellSent = (deviceId: string, bytes: number) => {
    for (const listener of [...sentListeners]) {
      try {
        listener(deviceId, bytes);
      } catch (error) {
        onProblem(`a send listener failed: ${(error as Error).message}`);
      }
    }
  };
  // What the listeners were told and still holds, for one that listens late (`welcomedNow`).
  const toldVersions = new Map<string, WorkDeviceVersion>();
  const toldWork = new Set<string>();
  const toldViews = new Set<string>();
  const versionListeners = new Set<(deviceId: string, version: WorkDeviceVersion | null) => void>();
  const tellVersion = (deviceId: string, version: WorkDeviceVersion | null) => {
    if (version) toldVersions.set(deviceId, version);
    else toldVersions.delete(deviceId);
    for (const listener of [...versionListeners]) {
      try {
        listener(deviceId, version);
      } catch (error) {
        onProblem(`a version listener failed: ${(error as Error).message}`);
      }
    }
  };
  const tellWork = (contact: WorkDeviceContact) => {
    if (contact.contact === "in-reach") toldWork.add(contact.deviceId);
    else toldWork.delete(contact.deviceId);
    for (const listener of [...workListeners]) {
      try {
        listener(contact);
      } catch (error) {
        onProblem(`a work listener failed: ${(error as Error).message}`);
      }
    }
  };
  const listeningListeners = new Set<(listening: string[]) => void>();
  const tellListening = () => {
    for (const listener of [...listeningListeners]) {
      try {
        listener(listeningNow());
      } catch (error) {
        onProblem(`a listening listener failed: ${(error as Error).message}`);
      }
    }
  };
  const viewListeners = new Set<(contact: ViewDeviceContact) => void>();
  const tellView = (contact: ViewDeviceContact) => {
    if (contact.contact === "in-reach") toldViews.add(contact.deviceId);
    else toldViews.delete(contact.deviceId);
    for (const listener of [...viewListeners]) {
      try {
        listener(contact);
      } catch (error) {
        onProblem(`a view listener failed: ${(error as Error).message}`);
      }
    }
  };

  const watching = {
    onWorkDevice: (listener) => {
      workListeners.add(listener);
      return () => workListeners.delete(listener);
    },
    onViewDevice: (listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    onWorkVersion: (listener) => {
      versionListeners.add(listener);
      return () => versionListeners.delete(listener);
    },
    welcomedNow: () => ({
      versions: [...toldVersions],
      work: [...toldWork],
      views: [...toldViews],
    }),
    onAppSent: (listener) => {
      sentListeners.add(listener);
      return () => sentListeners.delete(listener);
    },
    onListening: (listener) => {
      listeningListeners.add(listener);
      return () => listeningListeners.delete(listener);
    },
  } satisfies Partial<HomeConnection>;
  return { tellSent, tellVersion, tellWork, tellListening, tellView, watching };
}
