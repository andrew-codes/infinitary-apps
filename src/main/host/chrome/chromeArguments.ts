import type { InstalledBrowser } from "@core/host";

/**
 * Whether Chrome runs with no window on the person's desktop, as it does on
 * Linux alone. A page that opens another, or shows a dialog, has Chrome
 * activate that page's window by itself, minimized or not, and before the
 * protocol tells of it: GNOME on X11 then moves the person to the window's
 * workspace and sends their typing into the page, and sway does at every open
 * (outside request #1916). So there is no window to bring forward either.
 */
export function windowless(platform: NodeJS.Platform): boolean {
  return platform === "linux";
}

/**
 * How Chrome starts: its own profile folder, the private pipe, no first
 * window, no first-run page, and pages that keep drawing and running while
 * its window is minimized. On Linux Chrome draws to no desktop at all
 * (`windowless`), and is told a screen and window size, since sites would
 * otherwise read a screen of 1 by 1, and to draw through EGL
 * (`--use-angle=gl-egl`): with no desktop Chrome's own choice reaches no
 * graphics card, and pages lose WebGL. The page is not marked as driven by automation
 * (`navigator.webdriver`), which the pipe would otherwise mark. WebRTC
 * reaches its peers only through the proxy, so never around the guard.
 * The profile keeps nothing in the computer's keychain or password store,
 * and binds no site's sign-in to a key in it (device-bound sessions, which
 * Google's sign-in starts): an empty context is in memory only, and a key kept
 * in the keychain would outlive it, or raise the keychain's own dialog where
 * none is reachable. The kept profile's sign-ins are on disk in its folder,
 * encrypted with Chrome's own fixed stand-in key (`--use-mock-keychain`,
 * `--password-store=basic`), never one the system keeps: they are as safe as
 * the computer's login and its disk (docs/task-browser.md, "Signed-in sites").
 * Chrome neither installs nor wakes Google's updater, which would outlive it
 * (the updater the person's own Chrome set up still keeps Chrome current).
 * Chrome keeps its disk cache, the pages and scripts its sites sent, inside
 * the profile folder (`--disk-cache-dir`), as it does on Windows: on a Mac or
 * Linux it would keep it in the cache folder (`chromeCacheFolder`), where the
 * files command does not refuse it and neither a fresh profile's stop nor
 * Remove all deletes it.
 */
export function chromeArguments(
  profileDir: string,
  platform: NodeJS.Platform,
  proxy?: string,
  browser: InstalledBrowser = "chrome",
): string[] {
  return [
    // The kept profile's own pages use its default context, whose one proxy
    // is the kept guard, loopback included, as an empty context's is.
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=<-loopback>"] : []),
    `--user-data-dir=${profileDir}`,
    // Chrome puts the profile's own folder under this one, `Default` as with
    // `--user-data-dir`, so its cache lands in `Default/Cache` and
    // `Default/Code Cache` inside the profile.
    `--disk-cache-dir=${profileDir}`,
    "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-startup-window",
    ...(browser === "chrome" ? ["--disable-blink-features=AutomationControlled"] : []),
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-updater-scheduler",
    "--disable-features=EnableBoundSessionCredentials,DeviceBoundSessions,DeviceBoundSessionCredentialsMac",
    ...(platform === "darwin" ? ["--use-mock-keychain"] : []),
    ...(platform === "linux" ? ["--password-store=basic"] : []),
    ...(windowless(platform)
      ? [
          "--ozone-platform=headless",
          "--ozone-override-screen-size=1920,1080",
          "--window-size=1280,900",
          "--use-angle=gl-egl",
        ]
      : []),
  ];
}
