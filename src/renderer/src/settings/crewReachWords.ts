import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { ListedOutline } from "@shared/listings";
import { KIND_WORDS } from "./usageWords";

type Crew = NonNullable<ListedOutline["crew"]>;
type Condition = Crew["sections"][number][number];

const wordsFor = (words: Readonly<Record<string, () => string>>, values: readonly string[]) =>
  formatList(
    values.map((value) => (Object.hasOwn(words, value) ? (words[value]?.() ?? value) : value)),
    "or",
  );

const PLACES = { project: m.communityCrewProject, personal: m.communityCrewPersonal };
const CARES = {
  quick: m.recordCareQuick,
  default: m.recordCareDefault,
  careful: m.recordCareCareful,
};
const DELIVERIES = {
  "direct-pr": m.cardRecordDeliveryDirectPr,
  "queue-pr": m.cardRecordDeliveryQueuePr,
  "local-only": m.cardRecordDeliveryLocalOnly,
  "in-place": m.cardRecordDeliveryInPlace,
};

/** One condition of a section. A selector with no words here is shown as the runbook writes it. */
function conditionWords({ by, values }: Condition): string {
  const says = (what: string, said = formatList(values, "or")) =>
    m.communityCrewCondition({ what, values: said });
  switch (by) {
    case "kind":
      return says(
        m.communityCrewKind(),
        formatList(
          values.map((kind) =>
            Object.hasOwn(KIND_WORDS, kind) ? KIND_WORDS[kind as keyof typeof KIND_WORDS] : kind,
          ),
          "or",
        ),
      );
    case "place":
      return says(m.communityCrewPlace(), wordsFor(PLACES, values));
    case "care":
      return says(m.communityCrewCare(), wordsFor(CARES, values));
    case "delivery":
      return says(m.cardRecordDelivery(), wordsFor(DELIVERIES, values));
    case "project":
      return says(m.communityCrewInProject());
    case "changes":
      return m.communityCrewChanges({ files: formatList(values, "or") });
    default:
      return says(by);
  }
}

/**
 * Which crewmates get a runbook's sections and skills, a line for each
 * section and then what holds for all of it (docs/runbooks.md, "Serving and
 * switches"). A task must meet every condition of a section's line.
 */
export function crewReachWords(crew: Crew, hasSkills: boolean): string[][] {
  const every = crew.sections.some((conditions) => conditions.length === 0);
  const lines = crew.sections.map((conditions) =>
    conditions.length === 0
      ? [m.communityCrewEvery()]
      : // A selector that lists nothing matches no task, whatever else its section asks.
        conditions.some(({ values }) => values.length === 0)
        ? [m.communityCrewNone()]
        : conditions.map(conditionWords),
  );
  return [
    ...(hasSkills && !every ? [[m.communityCrewSkills()]] : []),
    ...lines.filter((line, at) => lines.findIndex((one) => String(one) === String(line)) === at),
    ...(crew.projects ? [[m.communityCrewProjects({ projects: formatList(crew.projects) })]] : []),
    ...(crew.files ? [[m.communityCrewFiles({ files: formatList(crew.files, "or") })]] : []),
  ];
}
