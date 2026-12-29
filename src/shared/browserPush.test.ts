import { describe, expect, it } from "vitest";
import { pushServiceOf } from "./browserPush";

/**
 * The rule, from the approved plan for notifications in a paired browser: the
 * computer posts a card only to a known browser push service. A browser hands
 * its own address, so every way of writing one is tried here against each
 * host, known and not. The known services are the ones docs/architecture.md
 * section 1 lists.
 */

const KNOWN = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "wns2-by3p.notify.windows.com",
  "web.push.apple.com",
];
const OTHER = [
  "localhost",
  "127.0.0.1",
  "169.254.169.254",
  "192.168.1.20",
  "[::1]",
  "2130706433",
  "example.com",
  "googleapis.com",
  "storage.googleapis.com",
  "evil-fcm.googleapis.com",
  "fcm.googleapis.com.example.com",
  "fcm.googleapis.com.",
  "FCM.googleapis.com",
  "notify.windows.com",
  "notify.windows.com.example.com",
  "evilnotify.windows.com",
  "push.apple.com",
  "evilpush.apple.com",
  "web.push.apple.com.example.com",
  "updates.push.services.mozilla.com.example.com",
  "xn--fcm-googleapis.com",
];
const SCHEMES = ["https://", "http://", "ws://", "ftp://", "HTTPS://", "https:/", "https:\\\\"];
const SIGN_INS = ["", "person@", "person:word@", "fcm.googleapis.com@", "fcm.googleapis.com%2F@"];
const PORTS = ["", ":443", ":80", ":8443", ":47624"];
const PATHS = ["/fcm/send/abc", "/w/?token=a%2Fb", "/", "", "/a/../b", "/a b", "/a#part", "/a\n"];

describe("the browser push services a card may be posted to", () => {
  it("are the named ones over https alone, in every way an address can be written", () => {
    const wrong: string[] = [];
    let taken = 0;
    for (const host of [...KNOWN, ...OTHER])
      for (const scheme of SCHEMES)
        for (const signIn of SIGN_INS)
          for (const port of PORTS)
            for (const path of PATHS) {
              const address = `${scheme}${signIn}${host}${port}${path}`;
              const plainly =
                KNOWN.includes(host) &&
                scheme === "https://" &&
                signIn === "" &&
                port === "" &&
                ["/fcm/send/abc", "/w/?token=a%2Fb", "/"].includes(path);
              const answer = pushServiceOf(address);
              if (answer !== (plainly ? `https://${host}` : null)) wrong.push(address);
              if (answer) taken += 1;
            }
    expect(wrong).toEqual([]);
    expect(taken).toBe(KNOWN.length * 3);
  });

  // docs/e2e-contracts.md: a run with a stand-in never reaches a real service.
  it("are the stand-in alone in a run that names one", () => {
    const standIn = "http://127.0.0.1:41000";
    expect(pushServiceOf(`${standIn}/push/1`, standIn)).toBe(standIn);
    expect(pushServiceOf("https://fcm.googleapis.com/fcm/send/abc", standIn)).toBeNull();
    expect(pushServiceOf("http://127.0.0.1:41001/push/1", standIn)).toBeNull();
  });
});
