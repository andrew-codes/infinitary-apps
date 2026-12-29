/**
 * The registry's upkeep, with no model (docs/public-ci.md, "The registry"): starting again what
 * waits, telling a maintainer of what waits long, the nightly pass (./gone.mjs) and an author's appeal.
 */

import { fileURLToPath } from "node:url";
import { LISTING_REPORT } from "../intake-labels.mjs";
import { dayOf } from "../intake/shadow/day.mjs";
import { counterAdds } from "./adds.mjs";
import { withoutDetails } from "./details.mjs";
import { gitHub } from "./github.mjs";
import { markGone } from "./gone.mjs";
import {
  AGREEMENT_STATUS,
  blobId,
  INDEX_PATH,
  isRegistryComment,
  latestVerdict,
  NEEDS_MAINTAINER,
  readRecord,
  REGISTRY_BRANCH,
  reviewRoom,
} from "./rules.mjs";
import { blobText, detailsAt, folderAt, reviewsOn } from "./settle.mjs";

const WORKFLOW = "registry.yml";
/** A listing that has waited this long for its review comes to a maintainer. */
const LONG_WAIT_MS = 3 * 86_400_000;
/** GitHub asks for few writes at once, so a long line is labeled over several hours. */
const LABELS_AN_HOUR = 50;

/** GitHub takes about 0.1 seconds a pull request read this way and gives up on a query after 10. */
const ITEMS_PAGE = 40;
const MOST_PAGES = 125;
/** Accepting the agreement is a comment or a push, so what it lets go on is among the newest changed. */
const AGREED_PAGES = 2;

/** The registry's own comment is among an item's first, which `recordOf` checks. */
const COMMENTS = "comments(first: 10) { pageInfo { hasNextPage } nodes { author { __typename login } body } }";
const AUTHOR = "author { ... on User { databaseId } ... on Bot { databaseId } }";
/** What starts a wait again. A listing is one commit, so its author sends a new version by a force push. */
const RESTARTS = "HEAD_REF_FORCE_PUSHED_EVENT, REOPENED_EVENT, BASE_REF_CHANGED_EVENT";
const PULL = `number createdAt headRefOid ${AUTHOR} ${COMMENTS}
  labels(first: 50) { nodes { name } }
  commits(last: 1) { nodes { commit { status { context(name: "${AGREEMENT_STATUS}") { state } } } } }
  timelineItems(last: 30, itemTypes: [${RESTARTS}, LABELED_EVENT]) { nodes { __typename
    ... on HeadRefForcePushedEvent { createdAt } ... on ReopenedEvent { createdAt } ... on BaseRefChangedEvent { createdAt }
    ... on LabeledEvent { createdAt label { name } } } }`;

/** Every item of one of the repository's lists, a page of them and all that is asked of each in one request. */
async function items(gh, list, filter, fields, pages = MOST_PAGES) {
  const [owner, name] = gh.repository.split("/").map((part) => JSON.stringify(part));
  const nodes = [];
  let after = "";
  for (let page = 0; page < pages; page++) {
    const asked = `${list}(${filter}, first: ${ITEMS_PAGE}${after}) { pageInfo { hasNextPage endCursor } nodes { ${fields} } }`;
    const answer = (await gh.ask(`{ repository(owner: ${owner}, name: ${name}) { ${asked} } }`)).repository[list];
    nodes.push(...answer.nodes);
    if (!answer.pageInfo.hasNextPage) break;
    after = `, after: ${JSON.stringify(answer.pageInfo.endCursor)}`;
  }
  return nodes;
}

/** What the registry's comment on an item records. */
async function recordOf(gh, { number, comments }) {
  // GraphQL names a bot without the "[bot]" REST ends its login with; a person could take the bare name.
  const asRest = ({ author, body }) => ({ user: { login: author?.__typename === "Bot" ? `${author.login}[bot]` : author?.login }, body });
  let comment = comments.nodes.map(asRest).find(isRegistryComment);
  if (!comment && comments.pageInfo.hasNextPage)
    comment = (await gh.all(`/{repo}/issues/${number}/comments?per_page=100`)).find(isRegistryComment);
  return readRecord(comment?.body);
}

/** Whether a pull request's newest version has waited LONG_WAIT_MS and was not labeled for it yet. */
function waitedLong(pull, now) {
  const events = pull.timelineItems.nodes;
  const since = [pull, ...events.filter((event) => event.__typename !== "LabeledEvent")].map((each) => each.createdAt).sort().at(-1);
  if (now - Date.parse(since) < LONG_WAIT_MS) return false;
  // A maintainer who took the label off has seen this version.
  const told = events.some((event) => event.label?.name === NEEDS_MAINTAINER && event.createdAt >= since);
  return !told && !pull.labels.nodes.some((label) => label.name === NEEDS_MAINTAINER);
}

/**
 * Starts the registry's workflow again for each listing pull request and report still waiting, no more
 * than the day's reviews still hold, and labels a listing that waited long for its review.
 * `agreed` is the start after an agreement check: any pull request of the project sets one off, so it
 * takes only the listings that waited for theirs, and one whose own run fails is tried hourly.
 */
export async function sweep({ gh, day, agreed = false, now = Date.now() }) {
  const reviews = agreed ? [] : await reviewsOn(gh, day);
  const started = [];
  const start = async (inputs) => {
    await gh.send("POST", `/{repo}/actions/workflows/${WORKFLOW}/dispatches`, { ref: "main", inputs });
    started.push(inputs);
  };
  /** Starts a review where the day has room, and counts it, so no more start than can run. */
  const startReview = async (author, inputs) => {
    if (!reviewRoom(reviews, { author, day }).ok) return;
    reviews.push({ day, author });
    await start(inputs);
  };
  // Reports go first: a listing that may do harm is already on people's computers.
  if (!agreed && reviewRoom(reviews, { author: null, day }).ok) {
    const filter = `states: OPEN, labels: [${JSON.stringify(LISTING_REPORT)}], orderBy: { field: CREATED_AT, direction: ASC }`;
    for (const issue of await items(gh, "issues", filter, `number ${AUTHOR} ${COMMENTS}`)) {
      // A report is answered once; only a review that could not run starts again.
      if ((await recordOf(gh, issue)).verdicts.some((v) => v.result !== "failed")) continue;
      await startReview(issue.author?.databaseId, { report: String(issue.number) });
    }
  }
  const order = agreed ? "field: UPDATED_AT, direction: DESC" : "field: CREATED_AT, direction: ASC";
  const filter = `states: OPEN, baseRefName: "${REGISTRY_BRANCH}", orderBy: { ${order} }`;
  let labels = 0;
  for (const pull of await items(gh, "pullRequests", filter, PULL, agreed ? AGREED_PAGES : MOST_PAGES)) {
    const verdict = latestVerdict(await recordOf(gh, pull), pull.headRefOid);
    if (verdict === "pass") {
      if (pull.commits.nodes[0]?.commit.status?.context?.state === "SUCCESS") await start({ pull: String(pull.number) });
      continue;
    }
    if (agreed || (verdict && verdict !== "failed")) continue;
    if (labels < LABELS_AN_HOUR && waitedLong(pull, now)) {
      await gh.send("POST", `/{repo}/issues/${pull.number}/labels`, { labels: [NEEDS_MAINTAINER] });
      labels++;
    }
    await startReview(pull.author?.databaseId, { pull: String(pull.number) });
  }
  return started;
}

/** Each reads one item's files, in a run of its own. */
const DETAILS_AN_HOUR = 5;

/**
 * Starts the registry's workflow for listings whose newest version details.json does not hold, such
 * as one a maintainer merged by hand. The order is another each hour, so one whose files cannot be
 * read holds up no other.
 */
export async function startDetails({ gh, now = Date.now() }) {
  const files = await folderAt(gh, REGISTRY_BRANCH);
  if (!files.has(INDEX_PATH)) return [];
  const { listings } = JSON.parse(await blobText(gh, files.get(INDEX_PATH)));
  const hour = new Date(now).toISOString().slice(0, 13);
  const turn = new Map(withoutDetails(listings, await detailsAt(gh, files)).map((id) => [id, blobId(`${hour} ${id}`)]));
  const ids = [...turn.keys()].sort((a, b) => (turn.get(a) < turn.get(b) ? -1 : 1)).slice(0, DETAILS_AN_HOUR);
  for (const details of ids)
    await gh.send("POST", `/{repo}/actions/workflows/${WORKFLOW}/dispatches`, { ref: "main", inputs: { details } });
  return ids;
}

/** An author's "/appeal" on their own listing pull request brings it to a maintainer. */
export async function appeal({ gh, number, commenter, body }) {
  if (body.trim() !== "/appeal") return false;
  const pull = await gh.get(`/{repo}/pulls/${number}`);
  if (pull.base.ref !== REGISTRY_BRANCH || pull.user.id !== commenter) return false;
  await gh.send("POST", `/{repo}/issues/${number}/labels`, { labels: [NEEDS_MAINTAINER] });
  return true;
}

async function main() {
  const gh = gitHub({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const [step] = process.argv.slice(2);
  if (step === "sweep" || step === "agreed") {
    console.log(JSON.stringify(await sweep({ gh, day: dayOf(Date.now()), agreed: step === "agreed" })));
    if (step === "sweep") console.log(JSON.stringify({ details: await startDetails({ gh }) }));
  }
  else if (step === "gone") {
    const night = await markGone({ gh, adds: counterAdds });
    console.log(JSON.stringify(night));
    // What was found is already committed; the run still fails, so someone sees GitHub ended it.
    if (night.stopped) process.exitCode = 1;
  }
  else if (step === "appeal")
    console.log(
      await appeal({
        gh,
        number: Number(process.env.ITEM),
        commenter: Number(process.env.COMMENTER),
        body: process.env.COMMENT ?? "",
      }),
    );
  else {
    console.error("Usage: upkeep.mjs sweep|agreed|gone|appeal");
    process.exit(2);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
