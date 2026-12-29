import type { SharedCall } from "@shared/callShare";
import { afterEach, expect, it, vi } from "vitest";
import { microphone } from "../voice/microphone";
import { followSharedCall, useSharedCall } from "./callController";

/**
 * The approved plan for a card's camera and microphone: at most one of a
 * call, dictation and a card has the microphone. A call can be held by
 * another page of the program, such as the card overlay's
 * (docs/live-voice/one-call-in-every-page.md).
 */

const CALL: SharedCall = {
  callId: null,
  state: "connecting",
  liveSince: null,
  muted: false,
  heldOpen: false,
  working: 0,
  turns: [],
  armed: null,
};

let tell: (call: SharedCall | null) => void = () => {};
let unfollow = () => {};

function follow(): void {
  vi.stubGlobal("window", {
    infinitary: {
      voice: {
        onSharedCall: (listener: typeof tell) => {
          tell = listener;
          return () => {};
        },
        onCallAsked: () => () => {},
        sharedCall: () => new Promise(() => {}),
      },
    },
  });
  unfollow = followSharedCall();
}

afterEach(() => {
  tell(null);
  unfollow();
  vi.unstubAllGlobals();
});

it("takes the microphone from a card as a call elsewhere connects, and frees it once that call ends", () => {
  follow();
  const lost = vi.fn();
  expect(microphone.claimForCard(lost)).not.toBeNull();
  tell(CALL);
  expect(lost).toHaveBeenCalledExactlyOnceWith("call");
  tell({ ...CALL, state: "live", callId: "call-1" });
  expect(microphone.claimForCard(lost)).toBeNull();
  tell(null);
  expect(useSharedCall.getState().call).toBeNull();
  const release = microphone.claimForCard(lost);
  expect(release).not.toBeNull();
  release?.();
});

it("keeps the microphone from a card when dictation here ends during a call elsewhere", () => {
  follow();
  const release = microphone.claim("dictation");
  tell(CALL);
  expect(microphone.user).toBe("dictation");
  release?.();
  expect(microphone.user).toBe("call");
  expect(microphone.claimForCard(() => {})).toBeNull();
});
