import type { Provider } from "@earendil-works/pi-ai";

/**
 * A provider whose key comes only from the account's own store, never from
 * the process environment. Pi's key auth falls back to a variable such as
 * XAI_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY when nothing is stored, and
 * a Windows app, or one started from a terminal, keeps the computer's
 * variables. With one set, a signed-out account would read signed in on that
 * key, and every other account's runtime would serve the provider's models
 * on it: an account comes only from the person's own sign-in. A sign-in
 * Pi holds as OAuth resolves outside `apiKey`, so it stays as it is. `check`
 * goes too, since Pi's availability pass would otherwise ask it the same way.
 *
 * A sign-in stored with settings and no key, such as Google Vertex AI's
 * project and location, resolves from those settings alone: Pi would put a
 * key from the environment ahead of them.
 *
 * `namedByThePerson` says the person's own models.json defines the provider
 * right now, which lets its key come from the environment as Pi has it.
 */
export function storedKeyOnly(
  stock: Provider,
  namedByThePerson: () => boolean = () => false,
): Provider {
  const apiKey = stock.auth.apiKey;
  if (!apiKey) return stock;
  const { check: _check, ...rest } = apiKey;
  void _check;
  return {
    ...stock,
    auth: {
      ...stock.auth,
      apiKey: {
        ...rest,
        resolve: async (input) => {
          if (input.credential?.key || namedByThePerson()) return apiKey.resolve(input);
          if (!input.credential?.env) return undefined;
          return apiKey.resolve({ ...input, ctx: { ...input.ctx, env: async () => undefined } });
        },
      },
    },
  };
}
