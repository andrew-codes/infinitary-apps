import { DEMO_CAPTION, DEMO_POSTER } from "../demoFixtures";
import type { Scenario } from "../mockProvider";
import { providerMessages } from "../providerRequest";

/**
 * Marker prompts (INF-16652's approved plan, part 1;
 * `tests/e2e/firstmate-card-reach.spec.ts`): the mock first mate emits one
 * card whose own script reads the record live, whose body shows a picture
 * and a demo recording from a task's evidence folder and whose files hold
 * that task's log; then
 * ends it; then tries a picture from outside every folder it may name.
 */
export const FM_REACH_PROMPT_MARKER = "show the crew's proof live for task";
export const FM_REACH_END_MARKER = "end the live proof card";
export const FM_REACH_OUTSIDE_MARKER = "show the stray picture for task";

export const FM_REACH_CARD_ID = "crew-proof-live";
export const FM_REACH_CARD_TITLE = "The crew's proof, live";
export const FM_REACH_REFUSED_TITLE = "The stray picture was refused";

/** What the card declares: a read and a view a custom panel may name. */
export const FM_REACH_DECLARED = { reads: ["tasks.board"], sql: ["v_tasks_v1"] } as const;
/** A read a custom panel may name that this card did not declare. */
export const FM_REACH_UNDECLARED = "quota.snapshot";

/** The files the journey puts in the task's evidence folder, as its crewmate would. */
export const FM_REACH_PICTURE = "settings-after.png";
export const FM_REACH_LOG = "check-run.log";
export const FM_REACH_ALT = "The settings screen after the change";
export const FM_REACH_DEMO = "drag-demo.mp4";
export const FM_REACH_POSTER = "drag-demo.png";

function reachBody(evidence: string): string {
  const [view] = FM_REACH_DECLARED.sql;
  return (
    "<p>Tasks on the record: <b data-count>-</b></p>" +
    `<img src="${evidence}/${FM_REACH_PICTURE}" alt="${FM_REACH_ALT}">` +
    `<figure data-inf-demo="${evidence}/${FM_REACH_DEMO}"><img src="${evidence}/${FM_REACH_POSTER}" alt="${DEMO_POSTER.alt}"><figcaption>${DEMO_CAPTION}</figcaption></figure>` +
    "<figure aria-label='Live reads'>" +
    "<p>Answers: <span data-updates>0</span></p>" +
    "<p>Undeclared read: <span data-undeclared>pending</span></p>" +
    "<p>Count read: <span data-stopped>open</span></p>" +
    "<script>(function () {" +
    "function put(name, text) { document.querySelector('[data-' + name + ']').textContent = String(text); }" +
    "var answers = 0;" +
    `inf.subscribe("sql", { sql: "SELECT COUNT(*) AS n FROM ${view}" }, function (value) {` +
    "answers += 1; put('count', value.rows[0].n); put('updates', answers);" +
    "}, function (error) { put('stopped', error.code); });" +
    `inf.subscribe("${FM_REACH_UNDECLARED}", {}, function () { put('undeclared', 'answered'); })` +
    ".ready.catch(function (error) { put('undeclared', error.code); });" +
    "})();</script></figure>"
  );
}

/** `<marker> <task id> in <evidence folder>`, as the journey types it. */
function named(tail: string, marker: string): { task: string; evidence: string } | undefined {
  const match = tail.match(new RegExp(`${marker} ([\\w-]+) in ([^"\\\\]+?)\\.(?:"|\\\\)`));
  return match?.[1] && match[2] ? { task: match[1], evidence: match[2] } : undefined;
}

export const firstmateCardReach: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    if (hasToolResults) {
      // The refusal the tool answered, drawn on a note so the journey reads its words.
      const result = providerMessages(body).findLast((message) => message.role === "tool")?.text;
      if (result?.includes("Card picture refused") && !result.includes(FM_REACH_REFUSED_TITLE))
        return {
          calls: [
            {
              name: "emit_card",
              args: {
                id: "stray-refused",
                title: FM_REACH_REFUSED_TITLE,
                body: `<p data-refusal>${result.replace(/[<>&]/g, "")}</p>`,
                actions: [],
              },
            },
          ],
        };
      return undefined;
    }
    if (latestUserTail.includes(FM_REACH_END_MARKER))
      return { calls: [{ name: "close_card", args: { card_id: `card-fm-${FM_REACH_CARD_ID}` } }] };
    const live = named(latestUserTail, FM_REACH_PROMPT_MARKER);
    if (live)
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: FM_REACH_CARD_ID,
              title: FM_REACH_CARD_TITLE,
              related: [live.task],
              body: reachBody(live.evidence),
              reads: [...FM_REACH_DECLARED.reads],
              sql: [...FM_REACH_DECLARED.sql],
              files: [`${live.evidence}/${FM_REACH_LOG}`],
              actions: [],
            },
          },
        ],
      };
    const stray = named(latestUserTail, FM_REACH_OUTSIDE_MARKER);
    if (stray)
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: "stray-picture",
              title: "A stray picture",
              related: [stray.task],
              body: `<img src="${stray.evidence}/../temp/${FM_REACH_PICTURE}" alt="${FM_REACH_ALT}">`,
              actions: [],
            },
          },
        ],
      };
    return undefined;
  };
