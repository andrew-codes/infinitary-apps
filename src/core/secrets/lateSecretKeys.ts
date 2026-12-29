import type { IntegrationKeys } from "../integrations";
import type { SecretBroker } from "./brokers";
import type { KeyPlace } from "./keyPlaces";
import type { SecretsSettings } from "./settings";

/**
 * Secrets is built after the crew it raises cards through; a sign-in's key
 * and the reporting connection's headers reach it through these keys. Until
 * `attach` they keep nothing, and a use answers unavailable as not ready,
 * never as locked or gone: a connection's calls wait for the attach instead
 * (`KeysReady`). A broker or a key field registered before then joins Secrets at `attach`.
 */
export function lateSecretKeys(shown: () => boolean): {
  keys: IntegrationKeys;
  attach: (secrets: SecretsSettings) => void;
} {
  let attached: SecretsSettings | undefined;
  const brokers: SecretBroker[] = [];
  const places: KeyPlace[] = [];
  return {
    keys: {
      shown,
      reference: async (label) => attached?.reference(label),
      keepHidden: async (input) => attached?.keepHidden(input),
      programKeys: async () => attached?.programKeys(),
      forgetHidden: async (ref) => (await attached?.forgetHidden(ref)) ?? false,
      registerBroker: (broker) => {
        if (attached) attached.registerBroker(broker);
        else brokers.push(broker);
      },
      registerPlace: (place) => {
        if (attached) attached.registerPlace(place);
        else places.push(place);
      },
      use: async (input) =>
        (await attached?.use(input)) ?? {
          state: "unavailable" as const,
          why: "not-ready" as const,
        },
    },
    attach: (secrets) => {
      attached = secrets;
      for (const broker of brokers.splice(0)) secrets.registerBroker(broker);
      for (const place of places.splice(0)) secrets.registerPlace(place);
    },
  };
}
