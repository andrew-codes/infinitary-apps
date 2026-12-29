import type { CardLinkRefusal } from "@shared/cardLinks";
import type { UpdateChannel } from "@shared/updateChannel";
import { z } from "zod";

/**
 * The share service's requests the app makes (the infinitary-infra repository's `docs/share-service.md` is the
 * contract): whether sharing is open, and an owner's create, replace, decide and end. Every body that names a card is
 * sealed before it reaches here; this file sends bytes and reads answers, nothing more. A link's own preview is sealed
 * too, under a code the link's address carries, so the service can open it while it answers that address. The owner read and the owner's
 * live address carry the votes and sealed notes people left (docs/card-links.md, "What came in from the link").
 */

/** The share service and the page at one address, as `share.getinfinitary.com` serves both. */
export const SHARE_SERVICE_ADDRESS = "https://share.getinfinitary.com";

/** How long one request may take before the app says the service could not be reached. */
const REQUEST_MS = 30_000;
/** How long a preview may take: the card waits behind it on Update link, and never needs it. */
const PREVIEW_MS = 10_000;

const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const noteId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** The owner read (`GET /v1/links/:id/items`): every vote with its guest, and every sealed note. */
export const ownerItemsSchema = z.object({
  version: z.number().int().positive(),
  closed: z.boolean().optional(),
  votes: z
    .array(z.object({ q: digest, o: digest, guest: z.number().int().nonnegative() }))
    .max(100_000),
  notes: z
    .array(
      z.object({
        id: noteId,
        guest: z.number().int().nonnegative(),
        sealed: z.string().min(1).max(12_288),
        at: z.number().nonnegative(),
        parent: noteId.optional(),
      }),
    )
    .max(5_000),
});
export type OwnerItems = z.infer<typeof ownerItemsSchema>;

export type ServiceAnswer<T> = { ok: true; value: T } | { ok: false; refusal: CardLinkRefusal };

/** What the service takes now: links, and a preview of a link's own. */
export type ServiceStatus = { open: boolean; previews: boolean };

/** The service's refusal words, as the app shows them. */
function refusalOf(status: number, error: string | undefined): CardLinkRefusal {
  if (status === 404) return "gone";
  if (error === "open-links") return "open-links";
  if (status === 413) return "too-big";
  if (status === 429) return "too-many";
  if (error === "sharing-closed" || error === "sharing-stopped") return "closed";
  return "unavailable";
}

export class ShareServiceClient {
  constructor(
    private readonly address: string,
    private readonly fetcher: typeof fetch,
  ) {}

  /**
   * The page's address for a link: its id in the path, its key after `#`, which no browser sends. `code` opens the
   * link's own preview (`previewCode`).
   */
  linkUrl(id: string, linkKey: string, code?: string): string {
    return `${this.address}/c/${id}${code ? `/${code}` : ""}#${linkKey}`;
  }

  private async request(
    path: string,
    init: RequestInit,
    limitMs = REQUEST_MS,
  ): Promise<{ ok: true; response: Response } | { ok: false; refusal: CardLinkRefusal }> {
    const answer = await this.asked(path, init, limitMs);
    return answer.ok ? answer : { ok: false, refusal: answer.refusal };
  }

  /** `request` with the service's own error word beside the refusal. */
  private async asked(
    path: string,
    init: RequestInit,
    limitMs: number,
  ): Promise<
    { ok: true; response: Response } | { ok: false; refusal: CardLinkRefusal; error?: string }
  > {
    let response: Response;
    try {
      response = await this.fetcher(`${this.address}${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(limitMs),
      });
    } catch {
      return { ok: false, refusal: "unreachable" };
    }
    if (response.ok) return { ok: true, response };
    let error: string | undefined;
    try {
      const body = (await response.json()) as { error?: unknown };
      error = typeof body.error === "string" ? body.error : undefined;
    } catch {
      error = undefined;
    }
    return { ok: false, refusal: refusalOf(response.status, error), ...(error ? { error } : {}) };
  }

  /**
   * Whether sharing is open for a build on `channel`. `open` opens alpha builds; a stable build also needs `stable`, so
   * the service opens sharing to alpha builds first and to stable builds separately, without a new release. An answer
   * without `open` closes every build, as operators stopping sharing do. `previews` says a link may take a preview of
   * its own; a service older than them leaves it out.
   */
  async status(channel: UpdateChannel): Promise<ServiceAnswer<ServiceStatus>> {
    const answer = await this.request("/v1/status", { method: "GET" });
    if (!answer.ok) return answer;
    const body = (await answer.response.json().catch(() => undefined)) as
      | { open?: unknown; stable?: unknown; previews?: unknown }
      | undefined;
    const open = body?.open === true && (channel === "alpha" || body.stable === true);
    return { ok: true, value: { open, previews: open && body?.previews === true } };
  }

  /**
   * Adds or replaces a link's own preview. The service refuses bytes that begin like a picture, as sealed ones do once
   * in millions, so `sealed` seals again for the one retry.
   */
  async putPreview(
    id: string,
    owner: string,
    sealed: () => Uint8Array<ArrayBuffer>,
  ): Promise<ServiceAnswer<null>> {
    const put = () =>
      this.asked(
        `/v1/links/${id}/preview`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream", Authorization: bearer(owner) },
          body: sealed(),
        },
        PREVIEW_MS,
      );
    let answer = await put();
    if (!answer.ok && answer.error === "not-sealed") answer = await put();
    return answer.ok ? { ok: true, value: null } : { ok: false, refusal: answer.refusal };
  }

  /** Takes a link's own preview away, also while the service takes no new ones; the link then shows Sealed. */
  async deletePreview(id: string, owner: string): Promise<ServiceAnswer<null>> {
    const answer = await this.request(
      `/v1/links/${id}/preview`,
      { method: "DELETE", headers: { Authorization: bearer(owner) } },
      PREVIEW_MS,
    );
    return answer.ok ? { ok: true, value: null } : answer;
  }

  async create(
    sealed: Uint8Array<ArrayBuffer>,
    fingerprint: string,
    days: number,
  ): Promise<ServiceAnswer<{ id: string; owner: string; expires: number; unlimited: boolean }>> {
    const answer = await this.request("/v1/links", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Share-Fingerprint": fingerprint,
        "Share-Days": String(days),
      },
      body: sealed,
    });
    if (!answer.ok) return answer;
    const body = (await answer.response.json().catch(() => undefined)) as
      | { id?: unknown; owner?: unknown; expires?: unknown; openLinks?: unknown }
      | undefined;
    if (
      typeof body?.id !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(body.id) ||
      typeof body.owner !== "string" ||
      typeof body.expires !== "number"
    )
      return { ok: false, refusal: "unavailable" };
    return {
      ok: true,
      value: {
        id: body.id,
        owner: body.owner,
        expires: body.expires,
        // Only null says the service counts none: a service older than the field leaves it out.
        unlimited: body.openLinks === null,
      },
    };
  }

  async replace(
    id: string,
    owner: string,
    sealed: Uint8Array<ArrayBuffer>,
  ): Promise<ServiceAnswer<{ version: number }>> {
    const answer = await this.request(`/v1/links/${id}/card`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", Authorization: bearer(owner) },
      body: sealed,
    });
    if (!answer.ok) return answer;
    const body = (await answer.response.json().catch(() => undefined)) as
      | { version?: unknown }
      | undefined;
    return typeof body?.version === "number"
      ? { ok: true, value: { version: body.version } }
      : { ok: false, refusal: "unavailable" };
  }

  async decide(id: string, owner: string, decision?: string): Promise<ServiceAnswer<null>> {
    const answer = await this.request(`/v1/links/${id}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: bearer(owner) },
      body: JSON.stringify(decision ? { decision } : {}),
    });
    return answer.ok ? { ok: true, value: null } : answer;
  }

  /** Every vote and sealed note on a link, as its owner reads them. */
  async items(id: string, owner: string): Promise<ServiceAnswer<OwnerItems>> {
    const answer = await this.request(`/v1/links/${id}/items`, {
      method: "GET",
      headers: { Authorization: bearer(owner) },
    });
    if (!answer.ok) return answer;
    const body = ownerItemsSchema.safeParse(await answer.response.json().catch(() => undefined));
    return body.success ? { ok: true, value: body.data } : { ok: false, refusal: "unavailable" };
  }

  /** The author removes a note with its replies; a note or link already gone counts as removed. */
  async removeNote(id: string, owner: string, note: string): Promise<ServiceAnswer<null>> {
    const answer = await this.request(`/v1/links/${id}/notes/${encodeURIComponent(note)}`, {
      method: "DELETE",
      headers: { Authorization: bearer(owner) },
    });
    return answer.ok || answer.refusal === "gone" ? { ok: true, value: null } : answer;
  }

  /** The live address the author's app joins to hear each change as it happens. */
  liveUrl(id: string): string {
    const url = new URL(`${this.address}/v1/links/${encodeURIComponent(id)}/live`);
    url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
    return url.toString();
  }

  async end(id: string, owner: string): Promise<ServiceAnswer<null>> {
    const answer = await this.request(`/v1/links/${id}`, {
      method: "DELETE",
      headers: { Authorization: bearer(owner) },
    });
    return answer.ok || answer.refusal === "gone" ? { ok: true, value: null } : answer;
  }
}

/** The owner key as the share service reads it, in the HTTP authorization header. */
// i18n-exempt: an HTTP header, never shown to a person
const bearer = (owner: string): string => `Bearer ${owner}`;
