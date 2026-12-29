/**
 * The folder the run writes: one score, one transcript, one protocol log and one turns log (each
 * call turn push, and each audio push's reply and base64 length, on the protocol log's clock) for
 * each voice, none of which holds a key.
 */
export default { type: "string" } as const;
