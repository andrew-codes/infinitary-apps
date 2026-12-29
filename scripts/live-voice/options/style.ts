/**
 * `slower` or `longer` opens every session at that pace or wait, as Settings' How it sounds sets it;
 * `standard`, the default, at neither. A provider that refuses the style fails the voice. The test
 * call always opens at Standard, so `--test-call` ignores this and `--speaker`; a held call such as
 * `--only 1` sends them.
 */
export default { type: "string" } as const;
