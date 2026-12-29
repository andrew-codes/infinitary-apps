# A rebuild asks for the checks the project's rules name

INF-17258, found while pointing this project's own rebuilds at their narrower gate: the request for a rebuild asked for the crewmate's whole validation again, against any project rule that asks less of one.
Every crewmate wake that asks to bring an approved change onto a newer version now asks for what the project's rules ask of such a change, which can be nothing before the push, or the crewmate's validation again if no rule covers it: `batch-rebuild`, `batch-clash-merged` and a `kept-merge-stopped` conflict.
Their one home is those wakes, which share the words (`REBUILD_CHECKS`, `src/core/orchestrator/deliveryWakes.ts`).
The Firstmate is told nothing new; the prompt and the tools are unchanged, so the fixed context does not grow.
