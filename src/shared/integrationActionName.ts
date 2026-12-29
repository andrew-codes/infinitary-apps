import { z } from "zod";

/**
 * How an integration's action is named. A module of its own because a panel's
 * manifest reads it too, and the public share page bundles the manifest:
 * reached through `./integrations`, it would bring every Settings word along.
 */
export const integrationActionNameSchema = z
  .string()
  // i18n-exempt: a refusal the caller or the panel's author reads, which stays English
  .regex(/^[a-z][a-z0-9_]{0,47}$/, "an action is named in lowercase words joined by underscores");
