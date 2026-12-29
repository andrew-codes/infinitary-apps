import { defineCollection } from "astro:content";
import { docsLoader, i18nLoader } from "@astrojs/starlight/loaders";
import { docsSchema, i18nSchema } from "@astrojs/starlight/schema";

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema(),
  }),
  // Starlight's own words for a language it brings none for (docs/docs-site.md, "Languages").
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
};
