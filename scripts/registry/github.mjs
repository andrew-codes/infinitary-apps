/**
 * GitHub's API as the registry's scripts use it (docs/public-ci.md, "The registry"): the intake
 * shadow's reader, with its retries (../intake/shadow/github.mjs), and the writes. A 404 is an
 * answer the scripts act on.
 */

import { apiHeaders, apiUrl, gitHubReader } from "../intake/shadow/github.mjs";

export class GitHubError extends Error {
  constructor(method, path, status) {
    super(`GitHub answered ${status} to ${method} ${path.split("?")[0]}`);
    this.status = status;
  }
}

/** Milliseconds before each retry of a query. */
const QUERY_PAUSES_MS = [1_000, 3_000];
/** GitHub itself gives up on a query after 10 seconds. */
const QUERY_TIMEOUT_MS = 30_000;
/** The errors that answer for one part of a query; its other parts still hold their own answers. */
const PART_ERRORS = new Set(["NOT_FOUND", "FORBIDDEN"]);

/** A client bound to one repository and token. `fetchImpl` stands in for `fetch` in tests. */
export function gitHub({ repository, token, fetchImpl = fetch }) {
  const reader = gitHubReader({ repository, token, fetchImpl });
  let sent = 0;
  /** One try of a query: its data, or what stopped it. */
  const query = async (text) => {
    sent++;
    let response;
    let answer;
    try {
      response = await fetchImpl(apiUrl(repository, "/graphql"), {
        method: "POST",
        headers: apiHeaders(token),
        body: JSON.stringify({ query: text }),
        signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
      });
      answer = response.ok ? await response.json() : {};
    } catch (error) {
      return { why: `the network failed: ${error?.cause?.code ?? error?.name}` };
    }
    const { data, errors = [] } = answer;
    if (data && errors.every((error) => PART_ERRORS.has(error.type))) return { data };
    const limited = [403, 429].includes(response.status) || errors.some((error) => error.type === "RATE_LIMITED");
    return { limited, why: errors[0]?.message ?? `status ${response.status}` };
  };
  return {
    repository,
    /** Every request sent so far, retries included. */
    get calls() {
      return reader.calls + sent;
    },
    /**
     * A GraphQL query's data, null at each part GitHub has nothing for or keeps to itself. A query
     * only reads, so it is sent again unless `retry` is false. Throws where GitHub gave no whole
     * answer, with `limited` true when it was asked too much.
     */
    async ask(text, { retry = true } = {}) {
      for (let attempt = 0; ; attempt++) {
        const { data, limited = false, why } = await query(text);
        if (data) return data;
        if (!retry || limited || attempt >= QUERY_PAUSES_MS.length)
          throw Object.assign(new Error(`GitHub did not answer a query: ${why}`), { limited });
        await new Promise((resolve) => setTimeout(resolve, QUERY_PAUSES_MS[attempt]));
      }
    },
    get: (path) => reader.read(path),
    /** Null where GitHub has nothing at `path`. */
    async find(path) {
      try {
        return await reader.read(path);
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
    /** Every page of a list. */
    all: (path) => reader.readAll(path, { maxPages: 100 }),
    /** A write, sent once: sending it again is not known to be safe. */
    async send(method, path, body) {
      sent++;
      const url = apiUrl(repository, path);
      const response = await fetchImpl(url, { method, headers: apiHeaders(token), body: JSON.stringify(body) });
      if (!response.ok) throw new GitHubError(method, new URL(url).pathname, response.status);
      const text = await response.text();
      return text ? JSON.parse(text) : null;
    },
  };
}

/**
 * The text of one file at `ref`, with its blob's id, or null where the version holds no such file.
 * GitHub answers a file over 1 MB with no text here, so nothing reads the index this way.
 */
export async function fileAt(gh, path, ref) {
  const file = await gh.find(`/{repo}/contents/${path}?ref=${encodeURIComponent(ref)}`);
  return file && { sha: file.sha, text: Buffer.from(file.content, "base64").toString("utf8") };
}
