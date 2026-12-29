// A setup file of each Vitest project whose files fork the command process:
// there tests/helpers/axiProcessBundle.ts asks Vitest's own process for the
// run's one build (tests/helpers/axiProcessRunBundle.ts) rather than building
// in this worker. It names the read and starts none, so a file that never
// imports that helper waits for no build.
globalThis.infinitaryAxiProcessRunBuild = async () =>
  (await import("virtual:infinitary-axi-process")).default;
