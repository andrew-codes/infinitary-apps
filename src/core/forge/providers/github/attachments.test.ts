import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { movingBoxBytes } from "../../../../../tests/helpers/mp4Fixture";
import { type AttachmentDestination, AttachmentUploadError } from "../../attachments";
import type { ForgeLocation } from "../../forge";
import { GitHubAttachments, githubAttachmentUrl } from "./attachments";
import { GitHubForge } from "./githubForge";

// INF-92 / accepted INF-132: native, scoped uploads; no fallback or blind replay.
const receipt = "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-f0e5581165b2";
const repository = {
  id: 1422452335,
  full_name: "example-studio/evidence-sample",
  private: false,
  visibility: "public",
  permissions: { push: true },
};
const destination: AttachmentDestination = {
  host: "github.com",
  projectId: repository.id,
  fullName: repository.full_name,
  visibility: "public",
};
function attachment() {
  const bytes = movingBoxBytes();
  return {
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mediaType: "video/mp4" as const,
  };
}
function arrange(
  options: { token?: string; response?: () => Promise<Response>; repo?: unknown } = {},
) {
  const fetcher = vi.fn<typeof fetch>(
    options.response ?? (async () => Response.json({ url: receipt })),
  );
  const readRepository = vi.fn(async () => options.repo ?? repository);
  // The forge's own read of the key after a 401: here GitHub no longer answers for it.
  const unauthorized = vi.fn(async (): Promise<"sign-in" | "permission"> => "sign-in");
  return {
    fetcher,
    readRepository,
    unauthorized,
    client: new GitHubAttachments({
      fullName: repository.full_name,
      token: async () => options.token ?? "gho_test-only",
      readRepository,
      fetch: fetcher,
      unauthorized,
      readAttachment: async () => {
        throw new Error("No download expected");
      },
    }),
  };
}

describe("GitHub native evidence", () => {
  // INF-155: GitHub displays the upload name as the recording's visible header.
  it("sends verified recording bytes with numeric project identity and a short readable name", async () => {
    const { client, fetcher } = arrange();
    const file = attachment();
    expect(await client.destination()).toEqual(destination);
    expect(await client.upload(destination, file)).toEqual({ url: receipt });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const call = fetcher.mock.calls[0];
    if (!call) throw new Error("The upload was not sent");
    const [address, request] = call;
    const url = new URL(String(address));
    expect(url.origin + url.pathname).toBe("https://uploads.github.com/user-attachments/assets");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      repository_id: String(repository.id),
      content_type: file.mediaType,
      name: "recording.mp4",
    });
    expect(request).toMatchObject({
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/octet-stream" },
    });
    expect(Buffer.from(request?.body as Uint8Array).equals(file.bytes)).toBe(true);
  });

  it("records an access-read failure before sending as failed, never as an uncertain upload", async () => {
    const { client, readRepository, fetcher } = arrange();
    readRepository.mockRejectedValueOnce(new Error("The repository read lost its connection"));
    await expect(client.upload(destination, attachment())).rejects.toMatchObject({
      outcome: "failed",
    });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(client.upload(destination, attachment())).resolves.toEqual({ url: receipt });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["ghu_test-only", "ghs_test-only", "unknown-kind"])(
    "refuses unsupported sign-in %s before sending",
    async (token) => {
      const { client, fetcher } = arrange({ token });
      await expect(client.upload(destination, attachment())).rejects.toMatchObject({
        outcome: "failed",
        failure: "permission",
      });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...repository, permissions: { push: false } },
    { ...repository, id: repository.id + 1 },
    { ...repository, private: true, visibility: "private" },
    { ...repository, full_name: "someone-else/evidence-sample" },
    { ...repository, visibility: undefined },
  ])("refuses unproven, transferred or changed-audience destinations", async (repo) => {
    const { client, fetcher } = arrange({ repo });
    await expect(client.upload(destination, attachment())).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses changed bytes and recordings above the free-plan limit before sending", async () => {
    const { client, fetcher } = arrange();
    await expect(
      client.upload(destination, { ...attachment(), sha256: "0".repeat(64) }),
    ).rejects.toMatchObject({ outcome: "failed" });
    const bytes = new Uint8Array(10_000_000);
    await expect(
      client.upload(destination, {
        ...attachment(),
        bytes,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }),
    ).rejects.toMatchObject({ outcome: "failed" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 413, 422, 429])(
    "reports a confirmed refusal %s without retrying or exposing its body",
    async (status) => {
      const { client, fetcher, unauthorized } = arrange({
        response: async () => new Response("private response", { status }),
      });
      await expect(client.upload(destination, attachment())).rejects.toMatchObject({
        outcome: "failed",
        ...(status === 401 ? { failure: "sign-in" } : {}),
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(unauthorized).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    },
  );

  // INF-290 F5: an upload's 401 is a sign-in only when GitHub refuses the key itself.
  it("reads a 401 as a permission while GitHub still answers for the key", async () => {
    const { client, unauthorized } = arrange({
      response: async () => new Response("private response", { status: 401 }),
    });
    unauthorized.mockResolvedValueOnce("permission");
    await expect(client.upload(destination, attachment())).rejects.toMatchObject({
      outcome: "failed",
      failure: "permission",
    });
  });

  it.each([
    async () => {
      throw new Error("a transport error with a credential");
    },
    async () => new Response("gateway error", { status: 502 }),
    async () =>
      new Response(null, { status: 307, headers: { location: "https://elsewhere.example" } }),
    async () => new Response("not JSON"),
    async () => Response.json({ url: `${receipt}?token=secret` }),
    async () => Response.json({ url: "https://elsewhere.example/file" }),
    async () => Response.json({ url: "x".repeat(20_000) }),
  ])("holds an ambiguous upload instead of guessing or retrying", async (response) => {
    const { client, fetcher } = arrange({ response });
    const error = await client.upload(destination, attachment()).catch((caught) => caught);
    expect(error).toBeInstanceOf(AttachmentUploadError);
    expect(error.outcome).toBe("uncertain");
    expect(error.message).not.toContain("credential");
    expect(error.message).not.toContain("secret");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("accepts only an unsigned native receipt, never credentials, HTML, redirects or arbitrary paths", () => {
    expect(githubAttachmentUrl(receipt)).toBe(receipt);
    for (const url of [
      `${receipt}#fragment`,
      `${receipt}?signature=value`,
      `${receipt}/extra`,
      receipt.replace("https:", "http:"),
      receipt.replace("github.com", "github.com.evil.example"),
      receipt.replace("github.com", "name:password@github.com"),
      receipt.replace("github.com", "github.com:444"),
      `<img src="${receipt}">`,
    ])
      expect(githubAttachmentUrl(url)).toBeUndefined();
  });
});

// INF-169 F10: Enterprise Cloud internal media stays signed-in, not public.
it.each([true, false])(
  "accepts internal visibility with the app sign-in (private flag %s)",
  async (privateFlag) => {
    const at = arrange({ repo: { ...repository, private: privateFlag, visibility: "internal" } });
    const internal = await at.client.destination();
    expect(internal.visibility).toBe("internal");
    await at.client.upload(internal, attachment());
    expect(at.fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer gho_test-only",
    });
    at.readRepository.mockResolvedValue({ ...repository, private: true, visibility: "private" });
    await expect(at.client.upload(internal, attachment())).rejects.toThrow(/changed/);
    expect(at.fetcher).toHaveBeenCalledTimes(1);
  },
);

// INF-16716: someone else's story shows its pictures from the app's own copies, "downloaded
// under the captain's sign-in"; the sign-in goes to GitHub alone, and storage outside GitHub's
// own is never followed.
describe("reading a GitHub attachment", () => {
  const picture = "https://github.com/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313";
  const read = (answers: Response[]) => {
    const fetcher = vi.fn<typeof fetch>(async () => answers.shift() as Response);
    const forge = new GitHubForge(
      { host: "github.com", owner: "example-studio", name: "evidence-sample" } as ForgeLocation,
      { token: async () => "gho_test-only", fetch: fetcher, apiBaseUrl: "https://api.github.com" },
    );
    const headers = () =>
      fetcher.mock.calls.map(([url, init]) => [
        String(url),
        (init?.headers as Record<string, string> | undefined)?.Authorization,
      ]);
    return { fetcher, headers, get: (url = picture) => forge.attachments?.download(url, 1024) };
  };
  const to = (location: string) => new Response(null, { status: 302, headers: { location } });

  it("sends the sign-in to GitHub alone and follows its storage without it", async () => {
    const storage = "https://github-production-user-asset-6210df.s3.amazonaws.com/a/b.png?sig=1";
    const at = read([to(storage), new Response("picture")]);
    expect(Buffer.from((await at.get()) ?? []).toString()).toBe("picture");
    expect(at.headers()).toEqual([
      [picture, "Bearer gho_test-only"],
      [storage, undefined],
    ]);
  });

  it.each([
    "https://evil.test/b.png",
    "https://someone.s3.amazonaws.com/b.png",
    "https://github-production-user-asset-6210df.s3.amazonaws.com.evil.test/b.png",
    "http://a.githubusercontent.com/b.png",
  ])("never follows %s", async (location) => {
    const at = read([to(location)]);
    await expect(at.get()).rejects.toThrow("unsafe download address");
    expect(at.fetcher).toHaveBeenCalledTimes(1);
  });

  it("refuses another address before any request, and a file over its limit", async () => {
    const at = read([new Response("a".repeat(1025))]);
    await expect(at.get("https://github.com/o/r/raw/main/a.png")).rejects.toThrow();
    expect(at.fetcher).not.toHaveBeenCalled();
    await expect(at.get()).rejects.toThrow("read limit");
  });
});
