/**
 * Sends every voice to a stand-in instead, with no key or sign-in: a WebSocket stand-in's
 * `ws://…`, or for Nova a Nova stand-in's `http://…` (`NovaVoiceStandIn`).
 */
export default { type: "string" } as const;
