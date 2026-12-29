# The Linux desktop probe's budget

| File | Depends on | Budget |
| --- | --- | --- |
| `src/main/host/chrome/chromeEngine.linuxDesktop.integration.test.ts` | the installed Google Chrome and Microsoft Edge against a local site and the real connection guard, beside a stand-in X server and Wayland compositor that only count who connects, and for WebGL the system's Mesa driver; each browser's cases are skipped where it is not installed, Edge's also where its sandbox helper lacks its package's mode, as on GitHub's Ubuntu image, and all of them off Linux (a probe; `installed-browser-policy.yml` repairs that helper and runs it with both browsers) | 15 s (Linux arm64 VM about 1.8 s a case) |
