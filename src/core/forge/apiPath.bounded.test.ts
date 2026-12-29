import { describe, expect, it } from "vitest";
import { type ApiProject, type ApiRoute, parseApiRequest } from "./api";
import { ForgeError } from "./forge";
import { parseBitbucketApiRequest } from "./providers/bitbucket/api";
import { parseDataCenterApiRequest } from "./providers/bitbucket/dataCenterApi";
import { parseGitLabApiRequest } from "./providers/gitlab/api";

/**
 * Bounded check of the gateway's path rules on every host's policy
 * (docs/forge.md, "The gateway"). Crew reads were refused 47 times in 807
 * for a path such as `repos/{owner}/{repo}/releases`, given without its
 * leading slash, with words that did not say what passes (INF-15661).
 *
 * 1. Whatever path a crewmate gives, a request the gateway accepts goes to
 *    the host's own API address, under its API path, never another host.
 * 2. A path given without its leading slash reads as the same path with it.
 * 3. A URL, a `host:port` or an empty path is refused, and the refusal names
 *    a path that the same host's policy accepts.
 *
 * Every case: each string of up to 4 characters from the ones that move a
 * URL's host or path (`/ a . : @ % 2 F ? \`), and each host's real path
 * shapes with every such string of up to 3 characters after them, on
 * GitHub, a GitHub Enterprise Server, GitLab, Bitbucket and Bitbucket Data
 * Center.
 */

const ALPHABET = ["/", "a", ".", ":", "@", "%", "2", "F", "?", "\\"];

function strings(length: number): string[] {
  if (length === 0) return [""];
  return strings(length - 1).flatMap((head) => ALPHABET.map((next) => head + next));
}

const UP_TO = (most: number) => Array.from({ length: most + 1 }, (_, n) => strings(n)).flat();

const PROJECT: ApiProject = { owner: "Octo", name: "Meter" };

type Host = {
  name: string;
  base: string;
  route: (method: string, raw: string) => ApiRoute;
  /** Paths as crew read them on this host, without their leading slash. */
  shapes: string[];
};

const GITHUB_SHAPES = [
  "repos/octo/meter/releases?per_page=8",
  "repos/octo/meter/actions/runs/50467040523/jobs?per_page=100",
  "repos/octo/meter/issues/436",
  "search/issues?q=meter+in:title",
];

const HOSTS: Host[] = [
  {
    name: "GitHub",
    base: "https://api.github.com",
    route: (method, raw) => parseApiRequest(method, raw, PROJECT),
    shapes: GITHUB_SHAPES,
  },
  {
    name: "a GitHub Enterprise Server",
    base: "https://github.example.com/api/v3",
    route: (method, raw) => parseApiRequest(method, raw, PROJECT),
    shapes: GITHUB_SHAPES,
  },
  {
    name: "GitLab",
    base: "https://gitlab.example.com/api/v4",
    route: (method, raw) => parseGitLabApiRequest(method, raw, "Group/Sub/Field-Notes"),
    shapes: [
      "projects/group%2Fsub%2Ffield-notes/merge_requests?state=opened",
      "projects/1234/pipelines/987/jobs",
    ],
  },
  {
    name: "Bitbucket",
    base: "https://api.bitbucket.org/2.0",
    route: (method, raw) => parseBitbucketApiRequest(method, raw, PROJECT),
    shapes: ["repositories/octo/meter/pullrequests/7?pagelen=50"],
  },
  {
    name: "Bitbucket Data Center",
    base: "https://bitbucket.example.com",
    route: (method, raw) => parseDataCenterApiRequest(method, raw, PROJECT),
    shapes: [
      "rest/api/latest/projects/OCTO/repos/meter/pull-requests/7?limit=25",
      "rest/build-status/latest/commits/25079bfa53207f8e83fb0d616072d6",
    ],
  },
];

type Outcome = { route: ApiRoute } | { refused: string };

function outcome(host: Host, raw: string): Outcome {
  try {
    return { route: host.route("GET", raw) };
  } catch (caught) {
    if (!(caught instanceof ForgeError)) throw caught;
    return { refused: caught.message };
  }
}

/** RFC 3986's scheme: a letter, then letters, digits, `+`, `-` or `.`, before the first colon. */
function hasScheme(path: string): boolean {
  const colon = path.indexOf(":");
  if (colon < 1) return false;
  const scheme = path.slice(0, colon);
  return /^[A-Za-z]/.test(scheme) && [...scheme].every((char) => /[A-Za-z0-9+.-]/.test(char));
}

it("keeps every accepted path on the host's API, reads one without its leading slash as with it, and answers a URL with a path that passes", () => {
  let cases = 0;
  const short = UP_TO(4);
  const tails = UP_TO(3);
  for (const host of HOSTS) {
    const api = new URL(host.base);
    const under = `${api.pathname.replace(/\/+$/, "")}/`;
    const paths = [...short, ...host.shapes.flatMap((shape) => tails.map((tail) => shape + tail))];
    for (const raw of paths) {
      const at = `${host.name}: ${JSON.stringify(raw)}`;
      const got = outcome(host, raw);
      if ("route" in got) {
        // Rule 1: each host's client sends its API base followed by the route's path.
        const sent = new URL(`${host.base}${got.route.path}`);
        expect(sent.origin, at).toBe(api.origin);
        expect(sent.pathname.startsWith(under), at).toBe(true);
      }
      if (raw === "" || hasScheme(raw)) {
        // Rule 3.
        expect("refused" in got && got.refused, at).toContain("never a URL or host");
        const example = "refused" in got ? /such as (\S+),/.exec(got.refused)?.[1] : undefined;
        expect(example, at).toBeDefined();
        expect(outcome(host, example ?? ""), `${at}, its example`).toHaveProperty("route");
      } else if (!raw.startsWith("/")) {
        // Rule 2.
        expect(got, at).toEqual(outcome(host, `/${raw}`));
      }
      cases++;
    }
    for (const shape of host.shapes)
      expect(outcome(host, shape), `${host.name}: ${shape}`).toHaveProperty("route");
  }
  const shapes = HOSTS.reduce((count, host) => count + host.shapes.length, 0);
  expect(cases).toBe(HOSTS.length * 11_111 + shapes * 1_111);
});

/**
 * Bounded check of whose project a path names (docs/forge.md, "The
 * gateway"; the captain asked why check runs a standing direction allows
 * raised approval cards). The app's own words and a project's documents
 * write `/repos/{owner}/{repo}/...`, and crewmates sent it unfilled, which
 * read as another project, so each one's run start asked the captain.
 *
 * 4. A path that names its project only by its host's own placeholders is
 *    the same request as the task's project spelled out.
 * 5. Any other path that leaves a placeholder in its project's name, or
 *    leaves one with no project of the task's to stand for, is refused where
 *    it is routed. Every other path is the task's own project only when it
 *    spells that project's name.
 *
 * Every case: each way to write every part of the project's name (its own
 * name, the placeholder as documented, percent-encoded and in the other
 * case, another placeholder, another project's name, a Bitbucket id in
 * braces, and on GitLab, whose one segment holds the whole path of groups, a
 * placeholder for some or all of its parts) in every combination, with every
 * method, three places under it, and a task with a project or none, on every
 * host.
 */
describe("whose project a path names", () => {
  const PLACES = [
    {
      name: "GitHub",
      route: (method: string, raw: string, has: boolean) =>
        parseApiRequest(method, raw, has ? PROJECT : null),
      at: ([owner, repo]: string[]) => `/repos/${owner}/${repo}`,
      own: ["octo", "meter"],
      placeholders: ["{owner}", "{repo}"],
      under: ["", "/actions/workflows/phone.yml/dispatches", "/issues/7/comments?per_page=5"],
    },
    {
      name: "GitLab",
      route: (method: string, raw: string, has: boolean) =>
        parseGitLabApiRequest(method, raw, has ? "Group/Sub/Field-Notes" : null),
      at: ([id]: string[]) => `/projects/${id}`,
      own: ["group%2Fsub%2Ffield-notes"],
      placeholders: ["{id}"],
      alsoLeft: ["{group}%2F{project}", "group%2Fsub%2F{project}"],
      under: ["", "/pipeline?ref=main", "/jobs/7/retry"],
    },
    {
      name: "Bitbucket",
      route: (method: string, raw: string, has: boolean) =>
        parseBitbucketApiRequest(method, raw, has ? PROJECT : null),
      at: ([workspace, slug]: string[]) => `/repositories/${workspace}/${slug}`,
      own: ["octo", "meter"],
      placeholders: ["{workspace}", "{repo_slug}"],
      under: ["", "/pipelines", "/pullrequests/7/comments?pagelen=5"],
    },
    {
      name: "Bitbucket Data Center",
      route: (method: string, raw: string, has: boolean) =>
        parseDataCenterApiRequest(method, raw, has ? PROJECT : null),
      at: ([key, slug]: string[]) => `/rest/api/latest/projects/${key}/repos/${slug}`,
      own: ["OCTO", "meter"],
      placeholders: ["{KEY}", "{slug}"],
      under: ["", "/branches", "/pull-requests/7/comments?limit=5"],
    },
  ];

  /** The ways one part of a project's name can be written, and what each is. */
  function spellings(own: string, placeholder: string, alsoLeft: readonly string[] = []) {
    const bare = placeholder.slice(1, -1);
    const otherCase = bare === bare.toLowerCase() ? bare.toUpperCase() : bare.toLowerCase();
    return [
      { is: "own", text: own },
      { is: "placeholder", text: placeholder },
      { is: "placeholder", text: `%7B${bare}%7d` },
      { is: "placeholder", text: `{${otherCase}}` },
      { is: "another placeholder", text: "{template_owner}" },
      { is: "another name", text: "acme" },
      { is: "another name", text: "{4f3c2a10-9b1d-4c7e-8a55-0d2e6f7b9c31}" },
      ...alsoLeft.map((text) => ({ is: "another placeholder", text })),
    ];
  }

  function combinations<T>(choices: readonly (readonly T[])[]): T[][] {
    return choices.reduce<T[][]>(
      (all, next) => all.flatMap((start) => next.map((one) => [...start, one])),
      [[]],
    );
  }

  function outcomeOf(run: () => ApiRoute): Outcome {
    try {
      return { route: run() };
    } catch (caught) {
      if (!(caught instanceof ForgeError)) throw caught;
      return { refused: caught.message };
    }
  }

  it("reads the host's placeholder as the task's own project, refuses any other placeholder, and takes no other name for it", () => {
    let cases = 0;
    let read = 0;
    for (const place of PLACES)
      for (const names of combinations(
        place.own.map((own, part) =>
          spellings(own, place.placeholders[part] ?? "", place.alsoLeft),
        ),
      ))
        for (const under of place.under)
          for (const method of ["GET", "POST", "PATCH", "PUT", "DELETE"])
            for (const has of [true, false]) {
              const raw = `${place.at(names.map((name) => name.text))}${under}`;
              const at = `${place.name}: ${method} ${raw}, ${has ? "a project" : "no project"}`;
              const got = outcomeOf(() => place.route(method, raw, has));
              const every = (is: string) => names.every((name) => name.is === is);
              const holds = names.some((name) => name.is.endsWith("placeholder"));
              cases++;
              if (has && every("placeholder")) {
                read++;
                const spelled = `${place.at(place.own)}${under}`;
                expect(got, at).toEqual(outcomeOf(() => place.route(method, spelled, has)));
                if ("route" in got) expect(got.route.own, at).toBe(true);
              } else if (holds) {
                expect("refused" in got && got.refused, at).toContain("placeholder");
              } else if ("route" in got) {
                expect(got.route.own, at).toBe(has && every("own"));
              }
            }
    // Three hosts name a project in two parts, and GitLab in one that holds two more spellings.
    expect(cases).toBe((3 * 7 * 7 + 7 + 2) * 3 * 5 * 2);
    expect(read).toBe((3 * 3 * 3 + 3) * 3 * 5);
  });
});
