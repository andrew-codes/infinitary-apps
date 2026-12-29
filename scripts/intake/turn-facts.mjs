/**
 * What happened on each open item, as `whoseTurn` takes it (./whose-turn.mjs), read from GitHub.
 * One GraphQL query reads a page of items with their comments, acts and required checks, so a pass
 * over every open item spends a small part of the 1,000 points an hour GitHub gives a workflow's
 * token; the same facts over REST need several requests an item. It reads the triage, update and
 * failed-check marks in comments as data and keeps no other words.
 */

import { readUpdates, REQUIRED } from "../intake-labels.mjs";
import { readNote } from "../failed-checks.mjs";
import { readMark } from "../triage-mark.mjs";
import { readMethodTemplates } from "./draft-check.mjs";
import { isBotCrewReply, leftAlone, mayWrite, WORKFLOW_BOT, WRITES } from "./outside.mjs";

/** Items to a query: GitHub gives up on one after 10 seconds, and a pull request reads more than an issue. */
export const PAGE = Object.freeze({ issues: 50, pullRequests: 25 });
const FAILS = new Set(["FAILURE", "ERROR"]);

const COMMENTS = "pageInfo { hasPreviousPage startCursor } nodes { id createdAt lastEditedAt body author { __typename login } editor { __typename login } }";
const commentsBefore = (cursor) => `comments(last: 100${cursor ? `, before: ${JSON.stringify(cursor)}` : ""}) { ${COMMENTS} }`;
const EVENT = "createdAt actor { __typename login }";
/** `types` are GitHub's names for the author's acts other than comments, pushes and description edits. */
const item = (types, events) => `
  __typename id number createdAt authorAssociation lastEditedAt
  author { __typename login } editor { __typename login }
  labels(first: 100) { nodes { name } }
  ${commentsBefore(null)}
  timelineItems(last: 100, itemTypes: [${types}]) { nodes { __typename ${events} } }`;
const ISSUE = item(
  "REOPENED_EVENT, RENAMED_TITLE_EVENT",
  `... on ReopenedEvent { ${EVENT} } ... on RenamedTitleEvent { ${EVENT} }`,
);
// `checkSuites` dates the version: GitHub makes one as the version arrives, while a commit's own
// date is whatever its author's computer said.
const PULL = `${item(
  "REOPENED_EVENT, RENAMED_TITLE_EVENT, HEAD_REF_FORCE_PUSHED_EVENT",
  `... on ReopenedEvent { ${EVENT} } ... on RenamedTitleEvent { ${EVENT} } ... on HeadRefForcePushedEvent { ${EVENT} }`,
)}
  isCrossRepository baseRefName headRefOid
  commits(last: 1) { nodes { commit { oid committedDate
    status { contexts { context state } }
    checkSuites(first: 100) { nodes { createdAt } } } } }`;

const repository = ({ owner, repo }, body) =>
  `query { rateLimit { cost remaining } repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { ${body} } }`;

const time = (iso) => Date.parse(iso);
/** GraphQL names a bot without the suffix every other reader of a login knows it by. */
const account = (actor) => {
  const type = actor?.__typename === "Bot" ? "Bot" : "User";
  const login = actor?.login ?? "";
  return { user: { type, login: type === "Bot" && !login.endsWith("[bot]") ? `${login}[bot]` : login } };
};
const loginIn = (actor) => account(actor).user.login;

/**
 * GitHub's collaborator permission for each login, asked once a run: whether an account can write
 * is never read from its association (scripts/triage-mark.mjs). A deleted account has no login and cannot.
 */
export function writers({ github, owner, repo }) {
  const known = new Map();
  return async (login) => {
    if (!login) return false;
    if (!known.has(login)) {
      const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: login });
      known.set(login, WRITES.has(data.permission));
    }
    return known.get(login);
  };
}

/** Every comment of an item, reading back past its newest hundred. */
async function allComments({ github, owner, repo }, node) {
  const found = [...node.comments.nodes];
  let page = node.comments.pageInfo;
  while (page.hasPreviousPage) {
    const answer = await github.graphql(
      repository(
        { owner, repo },
        `issueOrPullRequest(number: ${node.number}) { ... on Issue { ${commentsBefore(page.startCursor)} } ... on PullRequest { ${commentsBefore(page.startCursor)} } }`,
      ),
    );
    const { comments } = answer.repository.issueOrPullRequest;
    found.unshift(...comments.nodes);
    page = comments.pageInfo;
  }
  return found;
}

/** When anyone edited an item's description or a comment, oldest and newest alike, with who did. */
async function editsOf({ github }, id) {
  const found = [];
  let page = { hasNextPage: true, endCursor: null };
  while (page.hasNextPage) {
    const after = page.endCursor ? `, after: ${JSON.stringify(page.endCursor)}` : "";
    const answer = await github.graphql(
      `query { node(id: ${JSON.stringify(id)}) { ... on Comment { userContentEdits(first: 100${after}) { pageInfo { hasNextPage endCursor } nodes { editedAt editor { __typename login } } } } } }`,
    );
    const edits = answer.node.userContentEdits;
    found.push(...edits.nodes);
    page = edits.pageInfo;
  }
  return found;
}

/**
 * One item's facts and labels from its GraphQL node, or null when intake does not answer it.
 * `comments` are all of its comments, and `editsOf` reads who edited a text, by its id.
 */
async function factsOf(node, { canWrite, crewmateLine, comments, editsOf }) {
  const labels = node.labels.nodes.map((label) => label.name);
  // An own branch takes write access to push, so its pull request is never an outside one.
  if (node.__typename === "PullRequest" && !node.isCrossRepository) return null;
  const from = { ...account(node.author), author_association: node.authorAssociation };
  const writes = mayWrite(from) && (await canWrite(loginIn(node.author)));
  if (leftAlone(from, { labels, canWrite: writes, base: node.baseRefName })) return null;
  const author = loginIn(node.author);
  const own = (actor) => author !== "" && loginIn(actor) === author;
  const marks = [];
  const updates = [];
  const authorActs = [];
  /** The author's edits of a text of theirs. GitHub names only its newest editor, so the edits before a maintainer's take a read of their own. */
  const edited = async (text) => {
    if (!text.lastEditedAt) return;
    if (own(text.editor)) return void authorActs.push(time(text.lastEditedAt));
    // The history starts with the text as it was written, which is no edit.
    for (const { editedAt, editor } of await editsOf(text.id))
      if (own(editor) && time(editedAt) > time(text.createdAt)) authorActs.push(time(editedAt));
  };
  for (const comment of comments) {
    const disposition = readMark(comment.body);
    const marked = readUpdates(comment.body);
    const from = { ...account(comment.author), body: comment.body };
    const crew =
      (disposition !== null || marked.length > 0) &&
      (from.user.type === "Bot" ? isBotCrewReply(from, crewmateLine) : await canWrite(from.user.login));
    if (!crew) {
      if (own(comment.author)) {
        authorActs.push(time(comment.createdAt));
        await edited(comment);
      }
      continue;
    }
    // A maintainer answers an item they filed with /feedback from the account that filed it, so a
    // marked reply is the crew's and never its author's.
    if (disposition) marks.push({ disposition, at: time(comment.createdAt) });
    updates.push(...marked.map(({ to }) => ({ to, at: time(comment.createdAt) })));
  }
  await edited(node);
  for (const event of node.timelineItems.nodes) if (own(event?.actor)) authorActs.push(time(event.createdAt));
  const facts = { kind: "issue", createdAt: time(node.createdAt), marks, authorActs };
  if (node.__typename !== "PullRequest") return { number: node.number, labels, head: null, facts };

  const head = node.headRefOid;
  const commit = node.commits.nodes[0]?.commit;
  const arrived = (commit?.checkSuites?.nodes ?? []).map((suite) => time(suite.createdAt));
  const versionAt = Math.max(arrived.length ? Math.min(...arrived) : time(commit?.committedDate), facts.createdAt);
  const update = updates.findLast((each) => each.to === head);
  if (!update) authorActs.push(versionAt);
  const states = (commit?.status?.contexts ?? []).filter((each) => REQUIRED.includes(each.context));
  const noted = comments.findLast((each) => loginIn(each.author) === WORKFLOW_BOT && readNote(each.body, head));
  return {
    number: node.number,
    labels,
    head,
    facts: {
      ...facts,
      kind: "pull",
      requiredFails: states.some((each) => FAILS.has(each.state)),
      versionAt,
      crewUpdateAt: update ? update.at : null,
      note: noted
        ? {
            ...readNote(noted.body, head),
            at: time(noted.createdAt),
            editedAt: time(noted.lastEditedAt ?? noted.createdAt),
          }
        : null,
    },
  };
}

/** Reads items for one run, through actions/github-script's `github` client. */
export function turnReader({ github, owner, repo, crewmateLine = readMethodTemplates().crewmateLine }) {
  const canWrite = writers({ github, owner, repo });
  const read = async (node) =>
    factsOf(node, {
      canWrite,
      crewmateLine,
      comments: await allComments({ github, owner, repo }, node),
      editsOf: (id) => editsOf({ github }, id),
    });
  return {
    /**
     * Every open item intake answers, oldest first, with the query points it took and those left this
     * hour. `failed` holds each item GitHub refused a read of, with why, so one never stops the rest.
     */
    async open() {
      const items = [];
      const failed = [];
      const points = { spent: 0, left: null };
      for (const [list, fields] of [["issues", ISSUE], ["pullRequests", PULL]]) {
        let after = null;
        do {
          const { rateLimit, repository: found } = await github.graphql(
            repository(
              { owner, repo },
              `${list}(states: OPEN, first: ${PAGE[list]}, orderBy: { field: CREATED_AT, direction: ASC }${after ? `, after: ${JSON.stringify(after)}` : ""}) { pageInfo { hasNextPage endCursor } nodes { ${fields} } }`,
            ),
          );
          points.spent += rateLimit.cost;
          points.left = rateLimit.remaining;
          for (const node of found[list].nodes) {
            try {
              const one = await read(node);
              if (one) items.push(one);
            } catch (error) {
              failed.push({ number: node.number, why: error.message });
            }
          }
          after = found[list].pageInfo.hasNextPage ? found[list].pageInfo.endCursor : null;
        } while (after);
      }
      return { items: items.sort((a, b) => a.number - b.number), failed, points };
    },
    /** One item as it stands now, or null when it closed or intake does not answer it. */
    async one(number) {
      const answer = await github.graphql(
        repository(
          { owner, repo },
          `issueOrPullRequest(number: ${Number(number)}) { ... on Issue { closed ${ISSUE} } ... on PullRequest { closed ${PULL} } }`,
        ),
      );
      const node = answer.repository.issueOrPullRequest;
      return node && !node.closed ? read(node) : null;
    },
  };
}
