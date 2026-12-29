/** The Visual C++ v14 runtime files the Windows package puts beside the speech library. */
export const VC_RUNTIME_FILES: readonly string[];
/** electron-builder's afterPack step that places them in a Windows x64 app folder. */
export default function placeWindowsVcRuntime(context: {
  electronPlatformName: string;
  arch: number;
  appOutDir: string;
}): void;
