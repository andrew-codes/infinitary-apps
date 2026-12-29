import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Stand-ins for the services a kept secret is handed to as their key
 * (docs/secrets.md, "The other places a key goes"): each a local server that
 * takes one key where the real service reads it, answers in the service's
 * documented shape, and refuses any other key as the service does.
 */

type Asked = {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
  /** The key the request carried, where the service reads it. */
  key: string | undefined;
  status: number;
};

type Kind = {
  /** The header the key arrives in, in lower case, and what stands before it there. */
  header: string;
  lead?: string;
  takes: (body: string) => unknown;
  refuses: { status: number; body: unknown };
};

const KINDS = {
  brave: {
    header: "x-subscription-token",
    takes: () => ({
      type: "search",
      web: { results: [{ title: "A page", url: "https://example.com/", description: "" }] },
    }),
    refuses: { status: 422, body: { error: { code: "SUBSCRIPTION_TOKEN_INVALID" } } },
  },
  geminiLive: {
    header: "x-goog-api-key",
    takes: () => ({ models: [], name: "tokens/one" }),
    refuses: { status: 400, body: { error: { details: [{ reason: "API_KEY_INVALID" }] } } },
  },
  jev: {
    header: "authorization",
    lead: "Bearer ",
    takes: (body) => {
      const { questions } = JSON.parse(body) as {
        questions: Record<string, { criteria: Record<string, string> }>;
      };
      const answers = Object.fromEntries(
        Object.entries(questions).map(([id, { criteria }]) => {
          const choice = Object.keys(criteria)[0] ?? "";
          return [
            id,
            { type: "choice", choice, confidence: 0.95, probabilities: { [choice]: 0.95 } },
          ];
        }),
      );
      return { model: "jev-1.13.0", answers, usage: { input_tokens: 1, output_tokens: 0 } };
    },
    refuses: { status: 401, body: {} },
  },
  collector: {
    header: "x-api-key",
    takes: () => ({}),
    refuses: { status: 401, body: {} },
  },
  gitlab: {
    header: "authorization",
    lead: "Bearer ",
    takes: () => ({ username: "octo", id: 583231, name: "Octo" }),
    refuses: { status: 401, body: { message: "401 Unauthorized" } },
  },
} satisfies Record<string, Kind>;

export type KeyedService = {
  url: string;
  asked: Asked[];
  /** It takes this key alone from now on. */
  takes: (key: string) => void;
  close: () => Promise<void>;
};

export async function keyedService(kind: keyof typeof KINDS, first: string): Promise<KeyedService> {
  const { header, lead = "", takes, refuses }: Kind = KINDS[kind];
  let key = first;
  const asked: Asked[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const sent = request.headers[header];
      const carried =
        typeof sent === "string" && sent.startsWith(lead) ? sent.slice(lead.length) : undefined;
      const answer = carried === key ? { status: 200, body: takes(body) } : refuses;
      asked.push({
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body,
        key: carried,
        status: answer.status,
      });
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    takes: (next) => {
      key = next;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
