import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { REGISTRY, ShareGitHubStandIn } from "../helpers/shareGitHub";
import { STUB_LOGIN, STUB_USER_ID, startGitHubStub } from "./githubStub";

/**
 * GitHub for the share journey (docs/listing-share.md): the shared stand-in
 * answers the sign-in, and the share's own answers the author's repositories,
 * the fork and the listing pull request, whose git is real and on disk.
 */
export async function startShareForge(root: string) {
  const base = await startGitHubStub();
  const hub = new ShareGitHubStandIn(join(root, "github"), Date.now, {
    id: STUB_USER_ID,
    login: STUB_LOGIN,
  });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString();
    const method = req.method ?? "GET";
    const path = req.url ?? "/";
    const send = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body);
    };
    try {
      const said = await hub.call(method, path, raw || undefined);
      if (said.status !== 404 || path.startsWith("/repos/") || path.startsWith("/repositories/"))
        return send(said.status, said.body);
      const answer = await fetch(`${base.url}${path}`, {
        method,
        headers: {
          ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}),
          ...(raw ? { "content-type": "application/json" } : {}),
        },
        ...(raw ? { body: raw } : {}),
      });
      send(answer.status, await answer.text());
    } catch (error) {
      send(500, JSON.stringify({ message: String(error) }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    hub,
    env: { ...base.env, INFINITARY_GITHUB_API_URL: url },
    /** The app's own git reaches these two owners' repositories on disk. */
    owners: [STUB_LOGIN, REGISTRY.split("/")[0] as string].map((owner) => ({
      origin: `https://github.com/${owner}/`,
      local: `file://${join(hub.root, owner)}/`,
    })),
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await base.close();
    },
  };
}
