import {
  type CoreInvokeChannel,
  type InvokeRequest,
  type InvokeResponse,
  parseInvokeRequest,
} from "@shared/ipc";
import type { BrowserViewer } from "../browser/browserViews";
import type { CoreServices } from "../coreServices";

// i18n-exempt: a refusal only a hand-made call meets; a paired browser's own page names it
const BROWSER_FRAMES_ONLY = "Only a paired browser draws the first mate's frames through its door.";

type FrameChannel = "inf:browsers:frame-mount" | "inf:browsers:frame-unmount";

// i18n-exempt: a refusal only a hand-made call meets; a paired browser's own page asks it
const BROWSER_PUSH_ONLY = "Only a paired browser asks for its own notifications.";

type PushChannel = "inf:browsers:push-key" | "inf:browsers:push";

type PairedBrowserHandlers = {
  [C in Extract<
    CoreInvokeChannel,
    | "inf:browsers:list"
    | "inf:browsers:invite"
    | "inf:browsers:stop"
    | "inf:browsers:remove"
    | "inf:browsers:tailscale-certificate"
    | FrameChannel
    | PushChannel
  >]: (...args: InvokeRequest<C>) => InvokeResponse<C> | Promise<InvokeResponse<C>>;
};

/**
 * Settings -> Devices' browsers (docs/browser-door.md). A window or device
 * asking for frames or notifications is refused here: a paired browser asks
 * them on its own connection, which `answerBrowserFrames` and
 * `answerBrowserPush` answer.
 */
export function pairedBrowserHandlers(
  services: Pick<CoreServices, "pairedBrowsers">,
): PairedBrowserHandlers {
  const { pairedBrowsers } = services;
  const framesOnly = () => {
    throw new Error(BROWSER_FRAMES_ONLY);
  };
  const pushOnly = () => {
    throw new Error(BROWSER_PUSH_ONLY);
  };
  return {
    "inf:browsers:list": () => pairedBrowsers.view(),
    "inf:browsers:invite": () => pairedBrowsers.invite(),
    "inf:browsers:stop": (handle) => {
      pairedBrowsers.pairing.stop(handle);
      return { ok: true as const };
    },
    "inf:browsers:remove": (id) => {
      pairedBrowsers.pairing.remove(id);
      return { ok: true as const };
    },
    "inf:browsers:tailscale-certificate": () => pairedBrowsers.fetchTailscaleCertificate(),
    "inf:browsers:frame-mount": framesOnly,
    "inf:browsers:frame-unmount": framesOnly,
    "inf:browsers:push-key": pushOnly,
    "inf:browsers:push": pushOnly,
  };
}

/**
 * A paired browser's frames, asked on its own connection: a window or
 * device that is no paired browser is refused, and a browser's mounts go
 * when its connection does.
 */
export async function answerBrowserFrames(
  services: Pick<CoreServices, "pairedBrowsers">,
  channel: FrameChannel,
  rawArgs: unknown,
  viewer: BrowserViewer,
): Promise<unknown> {
  const browserId = viewer.browser;
  const frames = browserId ? services.pairedBrowsers.framesFor(browserId) : null;
  if (!browserId || !frames) throw new Error(BROWSER_FRAMES_ONLY);
  if (channel === "inf:browsers:frame-unmount") {
    const [mountId] = parseInvokeRequest("inf:browsers:frame-unmount", rawArgs);
    frames.unmount(browserId, mountId);
    return { ok: true };
  }
  const [request] = parseInvokeRequest("inf:browsers:frame-mount", rawArgs);
  const answer = await frames.mount(browserId, request);
  if ("mountId" in answer) {
    const { mountId } = answer;
    viewer.onGone(() => frames.unmount(browserId, mountId));
  }
  return answer;
}

/** A paired browser's notifications, asked on its own connection, so no browser subscribes for another. */
export async function answerBrowserPush(
  services: Pick<CoreServices, "pairedBrowsers">,
  channel: PushChannel,
  rawArgs: unknown,
  viewer: BrowserViewer,
): Promise<unknown> {
  const browserId = viewer.browser;
  const { pairing, pushes } = services.pairedBrowsers;
  if (!browserId || !pairing.holds(browserId)) throw new Error(BROWSER_PUSH_ONLY);
  if (channel === "inf:browsers:push-key") {
    parseInvokeRequest("inf:browsers:push-key", rawArgs);
    return { key: await pushes.publicKey() } satisfies InvokeResponse<"inf:browsers:push-key">;
  }
  const [subscription] = parseInvokeRequest("inf:browsers:push", rawArgs);
  return pushes.set(browserId, subscription);
}
