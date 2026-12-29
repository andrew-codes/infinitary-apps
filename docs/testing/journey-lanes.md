# Choosing a journey lane

When adding a `*.spec.ts` file under `tests/e2e/`, record its lane in the same change.
Register renderer or application specs in `tests/e2e/lanes.ts` and desktop specs in `tests/e2e/desktop-suites.ts`.
The journey lint refuses missing choices, duplicate choices and entries for files that no longer exist.
A local draft without a choice still runs in the one-worker desktop lane.

Choose desktop when a file needs a quiet host or has not qualified to share one.
Keep host-load readings, voice, paint and latency budgets, shipped time-limit checks and real-speed recordings in desktop.
An application spec keeps its own HOME, userData, ports and service stand-ins, needs no one-at-a-time resources, and passes under the parallel lanes' load in a full Mac and Linux run (`verify.yml`).
See [E2E scheduling and launch diagnostics](../testing.md#e2e-scheduling-and-launch-diagnostics) for worker limits and examples.
