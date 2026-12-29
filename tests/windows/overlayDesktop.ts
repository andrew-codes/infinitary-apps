import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { powershellPath, ps, psList } from "./windowsMachine";

/**
 * The Windows desktop as the card overlay's check meets it (docs/card-overlay.md,
 * "On Windows"): keys and clicks sent as a keyboard and mouse send them
 * (`SendInput`), what Windows says of its windows (user32), a stand-in
 * borderless game that logs the keys, clicks and focus it gets, and a
 * stand-in program holding a system-wide key. Each reading runs in its own
 * Windows PowerShell, which takes the screen's own pixels
 * (`SetProcessDPIAware`), so its numbers are the ones Windows draws with.
 */

const DESK = `
  $ErrorActionPreference = 'Stop'
  Add-Type -TypeDefinition @'
  using System;
  using System.Collections.Generic;
  using System.Runtime.InteropServices;
  using System.Text;
  using System.Threading;
  public class DeskWindow { public long hwnd; public int pid; public bool visible; public long exStyle; public int left, top, right, bottom; public string className; }
  public class DeskArea { public int left, top, right, bottom; }
  public static class Desk {
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int size; public Rect monitor; public Rect work; public uint flags; }
    [StructLayout(LayoutKind.Sequential)] struct KeyInput { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct MouseInput { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MouseInput mouse; [FieldOffset(0)] public KeyInput key; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public InputUnion u; }
    delegate bool EnumProc(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint type);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr window, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr param);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);

    public static void Aware() { SetProcessDPIAware(); }

    static Input KeyEvent(ushort vk, ushort scan, uint flags) {
      var input = new Input { type = 1 };
      input.u.key = new KeyInput { vk = vk, scan = scan, flags = flags };
      return input;
    }
    static void Send(List<Input> inputs) {
      var all = inputs.ToArray();
      if (SendInput((uint)all.Length, all, Marshal.SizeOf(typeof(Input))) != all.Length)
        throw new Exception("Windows took no input: " + Marshal.GetLastWin32Error());
    }
    // Keys a keyboard sends: each key's virtual key and its scan code, the
    // arrows and their block marked extended as a keyboard marks them.
    static Input Key(uint vk, bool up) {
      uint extended = (vk >= 0x21 && vk <= 0x2E) ? 1u : 0u;
      return KeyEvent((ushort)vk, (ushort)MapVirtualKeyW(vk, 0), (up ? 2u : 0u) | extended);
    }
    /** Presses each key in order, holding them all, then lets them go in reverse, as fingers do. */
    public static void Chord(string keys) {
      var vks = new List<uint>();
      foreach (var part in keys.Split(',')) vks.Add(Convert.ToUInt32(part, 16));
      var inputs = new List<Input>();
      foreach (var vk in vks) inputs.Add(Key(vk, false));
      for (int i = vks.Count - 1; i >= 0; i--) inputs.Add(Key(vks[i], true));
      Send(inputs);
    }
    public static void Down(uint vk) { Send(new List<Input> { Key(vk, false) }); }
    public static void Up(uint vk) { Send(new List<Input> { Key(vk, true) }); }
    /** A held key's repeats: the key going down again while it is down, as the keyboard's repeat sends it. */
    public static void Repeat(uint vk, int times) {
      for (int i = 0; i < times; i++) { Send(new List<Input> { Key(vk, false) }); Thread.Sleep(33); }
    }
    /** Typed words, each letter as a keyboard layout's input sends it. */
    public static void Type(string words) {
      foreach (char c in words) {
        Send(new List<Input> { KeyEvent(0, c, 4), KeyEvent(0, c, 4 | 2) });
        Thread.Sleep(15);
      }
    }
    public static void Click(int x, int y) {
      if (!SetCursorPos(x, y)) throw new Exception("the pointer did not move");
      Thread.Sleep(50);
      var down = new Input { type = 0 };
      down.u.mouse = new MouseInput { flags = 2 };
      var up = new Input { type = 0 };
      up.u.mouse = new MouseInput { flags = 4 };
      Send(new List<Input> { down });
      Thread.Sleep(30);
      Send(new List<Input> { up });
    }

    public static DeskWindow Window(IntPtr window) {
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      Rect r;
      GetWindowRect(window, out r);
      var name = new StringBuilder(256);
      GetClassNameW(window, name, name.Capacity);
      return new DeskWindow {
        hwnd = window.ToInt64(), pid = (int)pid, visible = IsWindowVisible(window),
        exStyle = GetWindowLongPtr(window, -20).ToInt64(),
        left = r.left, top = r.top, right = r.right, bottom = r.bottom, className = name.ToString(),
      };
    }
    public static DeskWindow Front() { return Window(GetForegroundWindow()); }
    /** The first visible top-level window of the class, or none. */
    public static DeskWindow FirstOf(string className) {
      DeskWindow found = null;
      EnumWindows((window, param) => {
        if (!IsWindowVisible(window)) return true;
        var name = new StringBuilder(256);
        GetClassNameW(window, name, name.Capacity);
        if (name.ToString() != className) return true;
        found = Window(window);
        return false;
      }, IntPtr.Zero);
      return found;
    }
    /** The top-level window a click at the point reaches, as Windows hit-tests it. */
    public static DeskWindow At(int x, int y) { return Window(GetAncestor(WindowFromPoint(new Point { x = x, y = y }), 2)); }
    /** Every visible top-level window of the processes named, in Windows' order, frontmost first. */
    public static DeskWindow[] Shown(string pids) {
      var wanted = new HashSet<uint>();
      foreach (var part in pids.Split(',')) wanted.Add(Convert.ToUInt32(part));
      var found = new List<DeskWindow>();
      EnumWindows((window, param) => {
        uint pid;
        GetWindowThreadProcessId(window, out pid);
        if (wanted.Contains(pid) && IsWindowVisible(window)) found.Add(Window(window));
        return true;
      }, IntPtr.Zero);
      return found.ToArray();
    }
    /** The work area of the display holding the point: the display less its taskbar. */
    public static DeskArea WorkAt(int x, int y) {
      var info = new MonitorInfo { size = Marshal.SizeOf(typeof(MonitorInfo)) };
      GetMonitorInfoW(MonitorFromPoint(new Point { x = x, y = y }, 2), ref info);
      return new DeskArea { left = info.work.left, top = info.work.top, right = info.work.right, bottom = info.work.bottom };
    }
    public static int NotificationState() { int state; SHQueryUserNotificationState(out state); return state; }
  }
'@
  [Desk]::Aware()
`;

/** Runs one Desk call, its inputs in the environment, and answers its JSON. */
function desk<T>(call: string, env: Record<string, string> = {}): T {
  return ps<T>(`${DESK}\n${call}`, env);
}

/** A top-level window as Windows reads it, in the screen's own pixels. */
export type DeskWindow = {
  readonly hwnd: number;
  readonly pid: number;
  readonly visible: boolean;
  readonly exStyle: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly className: string;
};
export type DeskArea = { left: number; top: number; right: number; bottom: number };

/** `WS_EX_TOPMOST`, `WS_EX_TOOLWINDOW` and `WS_EX_APPWINDOW`, from WinUser.h. */
export const EX_STYLE = { topmost: 0x8, toolWindow: 0x80, appWindow: 0x40000 } as const;

/** Virtual keys, from WinUser.h, by the names a person reads on the keycap. */
export const VK = {
  shift: 0x10,
  ctrl: 0x11,
  alt: 0x12,
  escape: 0x1b,
  c: 0x43,
  o: 0x4f,
  q: 0x51,
  w: 0x57,
  f4: 0x73,
  k: 0x4b,
} as const;

const hex = (keys: readonly number[]) => keys.map((key) => key.toString(16)).join(",");

/** Presses the keys together, in order, and lets them go in reverse. */
export function pressKeys(...keys: number[]): void {
  desk("[Desk]::Chord($env:DESK_KEYS); $true", { DESK_KEYS: hex(keys) });
}
export function keyDown(key: number): void {
  desk("[Desk]::Down([uint32]$env:DESK_KEY); $true", { DESK_KEY: String(key) });
}
export function keyUp(key: number): void {
  desk("[Desk]::Up([uint32]$env:DESK_KEY); $true", { DESK_KEY: String(key) });
}
export function keyRepeats(key: number, times: number): void {
  desk("[Desk]::Repeat([uint32]$env:DESK_KEY, [int]$env:DESK_TIMES); $true", {
    DESK_KEY: String(key),
    DESK_TIMES: String(times),
  });
}
export function typeWords(words: string): void {
  desk("[Desk]::Type($env:DESK_WORDS); $true", { DESK_WORDS: words });
}
export function clickAt(x: number, y: number): void {
  desk("[Desk]::Click([int]$env:DESK_X, [int]$env:DESK_Y); $true", {
    DESK_X: String(Math.round(x)),
    DESK_Y: String(Math.round(y)),
  });
}
export function frontWindow(): DeskWindow {
  return desk("[Desk]::Front()");
}
export function windowAt(x: number, y: number): DeskWindow {
  return desk("[Desk]::At([int]$env:DESK_X, [int]$env:DESK_Y)", {
    DESK_X: String(Math.round(x)),
    DESK_Y: String(Math.round(y)),
  });
}
/** Every visible top-level window of these processes, frontmost first. */
export function shownWindows(pids: readonly number[]): DeskWindow[] {
  if (pids.length === 0) return [];
  return psList<DeskWindow>(`${DESK}\n[Desk]::Shown($env:DESK_PIDS)`, {
    DESK_PIDS: pids.join(","),
  });
}
export function workAreaAt(x: number, y: number): DeskArea {
  return desk("[Desk]::WorkAt([int]$env:DESK_X, [int]$env:DESK_Y)", {
    DESK_X: String(Math.round(x)),
    DESK_Y: String(Math.round(y)),
  });
}
/** Windows' notification state (`SHQueryUserNotificationState`): 3 while a program holds exclusive full screen. */
export function notificationState(): number {
  return desk("[Desk]::NotificationState()");
}

/** What the stand-in game heard, one line each, in order. */
export type GameEvent =
  | { kind: "key-down" | "key-up"; key: number }
  | { kind: "click"; x: number; y: number }
  | { kind: "activated" | "deactivated" };

export type StandInGame = {
  readonly pid: number;
  readonly events: () => GameEvent[];
  readonly end: () => void;
};

const GAME = `
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  Add-Type -TypeDefinition @'
  using System;
  using System.Runtime.InteropServices;
  public static class GameWindow {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int show);
  }
'@
  [GameWindow]::SetProcessDPIAware() | Out-Null
  $log = $env:GAME_LOG
  function note($line) { [IO.File]::AppendAllText($log, $line + [Environment]::NewLine) }
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  if ($env:GAME_BOUNDS) {
    $x, $y, $w, $h = $env:GAME_BOUNDS -split ',' | ForEach-Object { [int]$_ }
    $screen = New-Object System.Drawing.Rectangle $x, $y, $w, $h
  }
  $form = New-Object System.Windows.Forms.Form
  $form.Text = $env:GAME_TITLE
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'Manual'
  $form.Bounds = $screen
  $form.KeyPreview = $true
  $form.TopMost = [bool]$env:GAME_TOPMOST
  $form.BackColor = [System.Drawing.Color]::FromArgb(22, 58, 74)
  $form.Add_Paint({
    $g = $_.Graphics
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(40, 96, 118)), 2
    for ($x = 0; $x -lt $screen.Width; $x += 80) { $g.DrawLine($pen, $x, 0, $x, $screen.Height) }
    for ($y = 0; $y -lt $screen.Height; $y += 80) { $g.DrawLine($pen, 0, $y, $screen.Width, $y) }
    $font = New-Object System.Drawing.Font 'Segoe UI', 28
    $g.DrawString($env:GAME_TITLE, $font, [System.Drawing.Brushes]::White, 60, 60)
  })
  $form.Add_KeyDown({ note ('key-down ' + [int]$_.KeyCode) })
  $form.Add_KeyUp({ note ('key-up ' + [int]$_.KeyCode) })
  $form.Add_MouseDown({ $p = $form.PointToScreen($_.Location); note ('click ' + $p.X + ' ' + $p.Y) })
  $form.Add_Activated({ note 'activated' })
  $form.Add_Deactivate({ note 'deactivated' })
  # The console that started it is hidden, which Windows applies to a
  # program's first window, so the game shows itself again once shown.
  $form.Add_Shown({ [GameWindow]::ShowWindow($form.Handle, 5) | Out-Null; $form.Bounds = $screen; note 'shown' })
  [System.Windows.Forms.Application]::Run($form)
`;

function gameEvents(log: string): GameEvent[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split(/\r?\n/)
    .flatMap((line): GameEvent[] => {
      const [kind, a, b] = line.trim().split(" ");
      if (kind === "key-down" || kind === "key-up") return [{ kind, key: Number(a) }];
      if (kind === "click") return [{ kind, x: Number(a), y: Number(b) }];
      if (kind === "activated" || kind === "deactivated") return [{ kind }];
      return [];
    });
}

/**
 * Starts a stand-in game: a window with no border that covers the whole
 * primary display, taskbar included, as a borderless full-screen game's
 * does, writing each key, click and change of focus it gets to `log`.
 * `window` instead places it at a box of the screen, above other windows
 * when `topmost`, as another app a person switches to. Answers once it shows.
 */
export async function startStandInGame(
  log: string,
  title: string,
  window?: { left: number; top: number; width: number; height: number; topmost: boolean },
): Promise<StandInGame> {
  writeFileSync(log, "");
  const game: ChildProcess = spawn(
    powershellPath,
    ["-NoProfile", "-NonInteractive", "-STA", "-Command", GAME],
    {
      env: {
        ...process.env,
        GAME_LOG: log,
        GAME_TITLE: title,
        GAME_BOUNDS: window ? [window.left, window.top, window.width, window.height].join(",") : "",
        GAME_TOPMOST: window?.topmost ? "1" : "",
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    },
  );
  let said = "";
  game.stderr?.on("data", (chunk) => {
    said += String(chunk);
  });
  const started = Date.now();
  while (!readFileSync(log, "utf8").includes("shown")) {
    if (game.exitCode !== null)
      throw new Error(`the stand-in game ended (${game.exitCode}): ${said}`);
    if (Date.now() - started > 60_000) throw new Error(`the stand-in game never showed: ${said}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    pid: game.pid ?? 0,
    events: () => gameEvents(log),
    end: () => {
      if (game.exitCode === null) game.kill();
    },
  };
}

const HOT_KEY_HOLDER = `
  $ErrorActionPreference = 'Stop'
  Add-Type -TypeDefinition @'
  using System;
  using System.IO;
  using System.Runtime.InteropServices;
  public static class HotKeyHolder {
    [StructLayout(LayoutKind.Sequential)]
    struct Message { public IntPtr window; public uint message; public IntPtr w; public IntPtr l; public uint time; public int x; public int y; }
    [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] static extern int GetMessageW(out Message m, IntPtr window, uint first, uint last);
    public static void Hold(uint modifiers, uint vk, string held) {
      if (!RegisterHotKey(IntPtr.Zero, 1, modifiers | 0x4000, vk))
        throw new Exception("could not hold the key: " + Marshal.GetLastWin32Error());
      File.WriteAllText(held, "");
      Message m;
      while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) {}
    }
  }
'@
  [HotKeyHolder]::Hold([uint32]$env:HOLD_MODIFIERS, [uint32]$env:HOLD_KEY, $env:HOLD_FILE)
`;

/** `MOD_ALT`, `MOD_CONTROL` and `MOD_SHIFT`, from WinUser.h. */
export const HOT_KEY_MOD = { alt: 0x1, ctrl: 0x2, shift: 0x4 } as const;

/**
 * Starts a stand-in program that holds a system-wide key (`RegisterHotKey`),
 * as another app holding the key does, and answers how to end it once it
 * holds the key. `dir` is an empty folder of the check's.
 */
export async function holdHotKey(
  modifiers: number,
  key: number,
  dir: string,
): Promise<{ end: () => Promise<void> }> {
  const held = join(dir, "held");
  const holder = spawn(
    powershellPath,
    ["-NoProfile", "-NonInteractive", "-Command", HOT_KEY_HOLDER],
    {
      env: {
        ...process.env,
        HOLD_MODIFIERS: String(modifiers),
        HOLD_KEY: String(key),
        HOLD_FILE: held,
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    },
  );
  let said = "";
  holder.stderr?.on("data", (chunk) => {
    said += String(chunk);
  });
  const ended = new Promise<void>((resolve) => holder.once("exit", () => resolve()));
  const started = Date.now();
  while (!existsSync(held)) {
    if (holder.exitCode !== null)
      throw new Error(`the key holder ended (${holder.exitCode}): ${said}`);
    if (Date.now() - started > 60_000)
      throw new Error(`the key holder never held the key: ${said}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    end: async () => {
      if (holder.exitCode === null) holder.kill();
      await ended;
    },
  };
}

/**
 * Fails at once, with the cause, when Windows Firewall's question about the
 * app ("Do you want to allow public and private networks to access this
 * app?") covers the desktop: a packaged app listens for devices on the
 * network (docs/devices.md), and while the question is up Windows takes no
 * click in the app's window. The question takes no input a program sends -
 * not UI Automation, not a click, not Escape - and the runner's standard
 * account cannot add a firewall rule, so only the runner's image can keep
 * the question away (docs/windows.md, "The checks"). Windows
 * 11 shows it in a "Windows Security" window of PickerHost's, found by its
 * user32 class.
 */
export function expectNoFirewallQuestion(seconds: number): void {
  const deadline = Date.now() + seconds * 1000;
  // Each look starts a Windows PowerShell, about a second, so the looks need no pause between.
  while (Date.now() < deadline) {
    if (desk<DeskWindow | null>("[Desk]::FirstOf('Shell_SystemDialogProxy')"))
      throw new Error(
        "Windows Firewall asks about the app's network listener, and its question takes no click a program sends: this runner's image must turn off the firewall's listen notifications (Set-NetFirewallProfile -All -NotifyOnListen False, as an administrator)",
      );
  }
}
