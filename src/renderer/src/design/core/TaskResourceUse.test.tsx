import { inLanguage } from "@shared/i18n/current";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TaskResourceUse } from "./TaskResourceUse";

// Intent (INF-17525): "the values under a task record's Load and Cost labels
// read in the window's language from the catalog". The first draw, before any
// computer's reading arrives, is the state a closed record showed in English.
it("says a task's use is unavailable in the window's language", () => {
  const drawn = (tag: string) =>
    inLanguage(tag, () => renderToStaticMarkup(<TaskResourceUse taskId="harbour-meter" />));
  expect(drawn("en")).toContain(">Use unavailable<");
  expect(drawn("de")).toContain(">Auslastung nicht verfügbar<");
});
