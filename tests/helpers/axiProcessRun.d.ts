// The run's one built command process, served by tests/helpers/axiProcessRunBundle.ts.
declare module "virtual:infinitary-axi-process" {
  const entry: string;
  export default entry;
}

// How a worker reads it, named by tests/helpers/axiProcessRunSetup.ts. It is on
// the global object because importing tests/helpers/axiProcessBundle.ts waits for
// the build, so the setup file, which runs for every file, cannot import it.
declare var infinitaryAxiProcessRunBuild: (() => Promise<string>) | undefined;
