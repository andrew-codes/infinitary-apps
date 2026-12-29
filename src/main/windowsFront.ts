import koffi from "koffi";

/**
 * Windows' own calls about the window in front: for the card overlay
 * (docs/card-overlay.md, "On Windows"), the window in front at the key, given
 * the front back as the panel goes, and whether a program holds exclusive
 * full screen; and for a background run's prompt, the front let go
 * (docs/secrets.md, "Trusted approvals"). The calls
 * go through koffi, which already loads user32 on Windows
 * (./windowsDisplay.ts); where they do not load, nothing is noted, nothing
 * handed back, and no program counts as exclusive.
 */

/** The user32 and shell32 calls, as koffi gives them: a pointer argument is a one-item array it fills. */
export type FrontApi = {
  foreground: () => number;
  ownerOf: (window: number, pid: number[]) => number;
  setForeground: (window: number) => number;
  notificationState: (state: number[]) => number;
  allowForeground: (pid: number) => number;
};

let api: FrontApi | null | undefined;

function frontApi(): FrontApi | null {
  if (api !== undefined) return api;
  try {
    const user32 = koffi.load("user32.dll");
    const shell32 = koffi.load("shell32.dll");
    api = {
      // i18n-exempt: a Windows function's signature
      foreground: user32.func("uintptr_t __stdcall GetForegroundWindow()"),
      ownerOf: user32.func(
        // i18n-exempt: a Windows function's signature
        "uint32_t __stdcall GetWindowThreadProcessId(uintptr_t hWnd, _Out_ uint32_t *lpdwProcessId)",
      ),
      // i18n-exempt: a Windows function's signature
      setForeground: user32.func("int __stdcall SetForegroundWindow(uintptr_t hWnd)"),
      // i18n-exempt: a Windows function's signature
      allowForeground: user32.func("int __stdcall AllowSetForegroundWindow(uint32_t dwProcessId)"),
      notificationState: shell32.func(
        // i18n-exempt: a Windows function's signature
        "int32_t __stdcall SHQueryUserNotificationState(_Out_ int32_t *pquns)",
      ),
    };
  } catch {
    api = null;
  }
  return api;
}

/** A window by its handle and the process that owns it, so a handle Windows reused names no other window. */
export type FrontWindow = { window: number; pid: number };

function ownerOf(calls: Pick<FrontApi, "ownerOf">, window: number): number {
  const pid = [0];
  return calls.ownerOf(window, pid) === 0 ? 0 : (pid[0] ?? 0);
}

/** The window in front now, or null when there is none or the calls did not load. */
export function frontWindow(): FrontWindow | null {
  const calls = frontApi();
  if (!calls) return null;
  try {
    const window = Number(calls.foreground());
    if (!window) return null;
    const pid = ownerOf(calls, window);
    return pid ? { window, pid } : null;
  } catch {
    return null;
  }
}

/**
 * Puts `noted` in front again, only while that very window still exists
 * under the same process: a game that quit meanwhile stays gone, and a
 * handle Windows gave another window is left alone. It works only while
 * this app holds the front, which the panel does until it goes.
 */
export function giveFrontBack(
  noted: FrontWindow | null,
  calls: Pick<FrontApi, "ownerOf" | "setForeground"> | null = frontApi(),
): void {
  if (!calls || !noted) return;
  try {
    // A closed window has no owner, which Windows reads as process 0.
    if (ownerOf(calls, noted.window) !== noted.pid) return;
    calls.setForeground(noted.window);
  } catch {}
}

/** `ASFW_ANY`: whichever program takes the front next may. */
const ANY_PROGRAM = 0xffffffff;

/**
 * Lets a system prompt another program is about to ask take the front from
 * this one. Any program may, not that one alone, since Windows draws the
 * prompt from a program of its own. Windows allows it only from the program
 * in front, and ends it at the person's next click or key.
 */
export function letFrontGo(calls: Pick<FrontApi, "allowForeground"> | null = frontApi()): void {
  try {
    calls?.allowForeground(ANY_PROGRAM);
  } catch {}
}

/** `QUNS_RUNNING_D3D_FULL_SCREEN`: a Direct3D program holds exclusive full screen. */
const RUNNING_D3D_FULL_SCREEN = 3;

/**
 * Whether a program holds exclusive full screen now, as Windows tells its
 * notifications (`SHQueryUserNotificationState`). A borderless game
 * does not read as this.
 */
export function exclusiveFullScreen(): boolean {
  const calls = frontApi();
  if (!calls) return false;
  try {
    const state = [0];
    return calls.notificationState(state) === 0 && state[0] === RUNNING_D3D_FULL_SCREEN;
  } catch {
    return false;
  }
}
