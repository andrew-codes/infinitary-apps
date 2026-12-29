import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * The Visual C++ v14 runtime files the speech library's Windows build
 * imports: onnxruntime_binding.node needs msvcp140, vcruntime140 and
 * vcruntime140_1, and onnxruntime.dll also needs msvcp140_1. Electron links
 * its own runtime in, so the app runs without them, but a fresh Windows 11
 * has none, and there the library failed to load and dictation hid (#1517).
 */
export const VC_RUNTIME_FILES = [
  "msvcp140.dll",
  "msvcp140_1.dll",
  "vcruntime140.dll",
  "vcruntime140_1.dll",
];

/** Where the speech library's Windows x64 build sits in the packed app. */
const SPEECH_LIBRARY_DIR = [
  "resources",
  "app.asar.unpacked",
  "node_modules",
  "onnxruntime-node",
  "bin",
  "napi-v6",
  "win32",
  "x64",
];

// electron-builder's Arch enum value for x64 (builder-util's `Arch.x64`).
const ARCH_X64 = 1;

/**
 * The newest Visual Studio installation's x64 runtime folder,
 * VC\Redist\MSVC\<version>\x64\Microsoft.VC14x.CRT: the redist folder
 * Visual Studio's Distributable Code list names, whose files ship unmodified.
 * The version is the newest that has the folder.
 */
function vcRuntimeFolder() {
  const programFiles = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const vswhere = join(programFiles, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!existsSync(vswhere))
    throw new Error(
      `The Windows package needs Visual Studio's C++ build tools for the Visual C++ runtime files, and ${vswhere} is missing.`,
    );
  const install = execFileSync(
    vswhere,
    [
      "-latest",
      "-products",
      "*",
      "-requires",
      "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-property",
      "installationPath",
    ],
    { encoding: "utf8" },
  ).trim();
  if (!install)
    throw new Error("No Visual Studio installation with the C++ build tools carries the Visual C++ runtime files.");
  const redist = join(install, "VC", "Redist", "MSVC");
  const crtIn = (version) => {
    const arch = join(redist, version, "x64");
    if (!existsSync(arch)) return null;
    const crt = readdirSync(arch).find((name) => /^Microsoft\.VC14\d\.CRT$/.test(name));
    return crt ? join(arch, crt) : null;
  };
  const versions = readdirSync(redist)
    .filter((name) => /^\d+(\.\d+)+$/.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  for (const version of versions) {
    const crt = crtIn(version);
    if (crt) return crt;
  }
  throw new Error(`${redist} has no x64 Visual C++ runtime folder.`);
}

/**
 * Puts the Visual C++ runtime files beside the speech library in a Windows
 * x64 app folder, before the installer and the zip are packed: Windows looks
 * for a library's imports in its own folder first. Any other system's or
 * architecture's folder is left as it is.
 */
export default function placeWindowsVcRuntime(context) {
  if (context.electronPlatformName !== "win32" || context.arch !== ARCH_X64) return;
  const target = join(context.appOutDir, ...SPEECH_LIBRARY_DIR);
  if (!existsSync(join(target, "onnxruntime_binding.node")))
    throw new Error(`${target} has no onnxruntime_binding.node to put the Visual C++ runtime beside.`);
  const source = vcRuntimeFolder();
  for (const file of VC_RUNTIME_FILES) {
    const from = join(source, file);
    if (!existsSync(from)) throw new Error(`${source} has no ${file}.`);
    copyFileSync(from, join(target, file));
  }
  console.log(`Placed ${VC_RUNTIME_FILES.join(", ")} from ${source} beside the speech library.`);
}
