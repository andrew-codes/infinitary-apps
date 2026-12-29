import { type Static, Type } from "typebox";
import { CREW_GUIDE_NAMES, CREW_GUIDE_TOOL_NAME, crewGuideText } from "../prompts/crewGuides";
import { crewmateTool, stringEnum } from "../session/tools";

/**
 * `guide`: a crewmate's rules for one kind of work, read whole when that work
 * comes (`crewGuides.ts`). It is bound only where the session's prompt names
 * it (`CrewmateToolDelegate.guides`), so the words and the command always
 * agree.
 * A computer that runs work answers it from its own build, asking its home
 * nothing (`RUN_THERE_TOOLS`).
 */

const PARAMETERS = Type.Object({
  name: stringEnum(CREW_GUIDE_NAMES, {
    // i18n-exempt: served to agents in English
    description: "The guide your instructions name for the work at hand.",
  }),
});

export const CREW_GUIDE_TOOL = crewmateTool({
  name: CREW_GUIDE_TOOL_NAME,
  // i18n-exempt: a tool label served to agents
  label: "Open a guide",
  description:
    // i18n-exempt: served to agents in English
    "Read one guide whole: the rules for writing cards, recording demos, keeping evidence, keychain work or the risk radar. Your instructions name the moment each is for.",
  parameters: PARAMETERS,
  bind: ({ guides, evidenceDir, tempDir, cardBodiesDir }) =>
    guides
      ? ({ name }: Static<typeof PARAMETERS>) => ({
          text: crewGuideText(name, {
            folders: { evidenceDir, tempDir, cardBodiesDir },
          }),
        })
      : undefined,
});
