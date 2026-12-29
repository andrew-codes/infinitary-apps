/**
 * adds.json (docs/public-ci.md, "The registry"): how often people added each listed item, from the
 * public totals of Infinitary Labs' own counter. The nightly job (./gone.mjs) alone writes it, and a
 * night with no whole answer leaves it as it is.
 */

export const ADDS_PATH = "adds.json";
export const COUNTER_ADDRESS = "https://share.getinfinitary.com/v1/adds";
const COUNTER_TIMEOUT_MS = 20_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Down to two figures, and 0 below ten, so no small number says much about anyone. */
export function roundedDown(count) {
  if (count < 10) return 0;
  const unit = 10 ** (String(count).length - 2);
  return Math.floor(count / unit) * unit;
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/** The counter's public totals, or why it gave none. */
export async function counterAdds({ address = COUNTER_ADDRESS, fetchImpl = fetch } = {}) {
  let answer;
  try {
    const response = await fetchImpl(address, { redirect: "error", signal: AbortSignal.timeout(COUNTER_TIMEOUT_MS) });
    if (response.status !== 200) {
      await response.body?.cancel();
      return { why: `the counter answered ${response.status}` };
    }
    answer = await response.json();
  } catch (error) {
    return { why: `the counter did not answer: ${error?.cause?.code ?? error?.name}` };
  }
  const { through, flagged, adds } = answer ?? {};
  const rows = adds && typeof adds === "object" && !Array.isArray(adds) ? Object.entries(adds) : null;
  if (typeof through !== "string" || !DAY.test(through) || !isCount(flagged) || !rows?.every(([, row]) => isCount(row?.total) && isCount(row?.month)))
    return { why: "the counter's answer does not read as totals" };
  return { through, flagged, adds: new Map(rows) };
}

/** What the file held; a hand edit that broke it is written over, since the counter holds every total. */
function kept(text) {
  try {
    const { through, items } = JSON.parse(text);
    if (typeof through === "string" && Array.isArray(items)) return { through, items };
  } catch {}
  return { through: "", items: [] };
}

/**
 * The file after a night: `before` is its text, undefined where there is none yet, and `answer` what
 * `counterAdds` gave. Null leaves it alone, with `why` where the answer is not to be believed.
 */
export function nextAdds({ before, answer, listings }) {
  if (answer.why) return { text: null, why: answer.why };
  const was = kept(before);
  if (answer.through < was.through) return { text: null, why: `the counter's totals end ${answer.through}, before the ones listed` };
  // A counter that lost what it had counted still answers. An id starting "_" is its own check's.
  if (was.items.length > 0 && ![...answer.adds.keys()].some((id) => !id.startsWith("_")))
    return { text: null, why: "the counter answered with no item's total" };
  const lines = listings
    .filter((listing) => !listing.withdrawn && answer.adds.has(listing.id))
    .map(({ id }) => {
      const { total, month } = answer.adds.get(id);
      return { id, total: roundedDown(total), month: roundedDown(month) };
    })
    .filter(({ total }) => total > 0)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((item) => `\n${JSON.stringify(item)}`);
  return { text: `{"version":1,"through":"${answer.through}","items":[${lines.join(",")}${lines.length > 0 ? "\n" : ""}]}\n` };
}
