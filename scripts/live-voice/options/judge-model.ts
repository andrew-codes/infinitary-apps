/**
 * The model that judges the words the voices say (docs/live-voice.md, "The words judge"), asked
 * through OpenRouter when OPENROUTER_API_KEY is set and OpenAI otherwise. The run scores the judge
 * on its labelled cases first and holds no call when it is under its floor.
 */
export default { type: "string" } as const;
