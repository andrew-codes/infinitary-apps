# Chrome and Edge beside a stand-in desktop

`installed-browser-policy.yml` runs `src/main/host/chrome/chromeEngine.linuxDesktop.integration.test.ts` once the policy test's file is gone,
since a policy binds every Chrome on the computer.
It drives Chrome and Edge beside an X server and a Wayland compositor that only count who connects (`docs/task-browser.md`, "Installed browser engines").
Edge on Linux exists only for x64, so a local arm64 machine runs the Chrome cases alone.

The workflow prepares GitHub's Ubuntu image first:

- Edge's sandbox helper gets the owner and mode Edge's package gives it, without which Edge ends at every start.
- Mesa is installed, so pages have a graphics driver to draw WebGL with.
- Edge's and the driver's files are read in, since a fresh machine fetches the image's files as they are first read, which can outlast the engine's limits.
