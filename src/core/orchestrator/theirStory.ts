import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  cardDataFileName,
  cardMediaFileName,
  cardPictureFileName,
  isPictureTaskId,
  MAX_CARD_PICTURE_BYTES,
  parseCardMediaFileName,
  parseCardPictureFileName,
} from "@shared/cardPictures";
import { cardWindowLength } from "@shared/cardSize";
import type { Card } from "@shared/cards";
import type { MergeReview } from "@shared/mergeReview";
import { FRAME_TEMPLATE_MAX_BYTES } from "@shared/plugins/frameDocument";
import { splitSettleFacts } from "@shared/settleFacts";
import { z } from "zod";
import {
  type AuthorStoryHost,
  type AuthorStoryMedia,
  authorStoryMedia,
  authorStorySchema,
  readAuthorStory,
} from "../forge/authorStory";
import {
  keepContentFile,
  MAX_DEMO_BYTES,
  MAX_PICTURE_BYTES,
  type MediaProbe,
} from "../pi/cardImages";
import { readPicture } from "../pictureFormat";
import { readDemoVideo } from "../videoFormat";
import type { TheirStory } from "./theirChange";
import { theirStoryFold } from "./theirStoryFold";

/** How many of a story's pictures and recordings are fetched; the rest show as their words. */
const MEDIA_MAX = 40;
const AT_ONCE = 4;
/** The author's pictures never hold a crewmate's check longer than this. */
const DEADLINE_MS = 60_000;
/** The stories held in memory: far more than a stack shows, since a card drawn without its story reads it again. */
const KEPT_IN_MEMORY = 256;

const pictureName = z.string().refine((name) => parseCardPictureFileName(name) !== undefined);
const recordingName = z
  .string()
  .refine((name) => parseCardMediaFileName(name)?.contentType === "video/mp4");
const size = z.number().int().positive();
const keptMediaSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("picture"), file: pictureName, width: size, height: size }),
  z.strictObject({
    kind: z.literal("recording"),
    file: recordingName,
    poster: pictureName,
    width: size,
    height: size,
    durationMs: size,
    sound: z.literal(true).optional(),
  }),
]);
const keptStorySchema = z.strictObject({
  /** The SHA-256 of the description it was read from, so an unchanged one is not fetched again. */
  described: z.string(),
  story: authorStorySchema,
  /** The card's own copy of each address the story names; one with none could not be fetched. */
  media: z.record(z.string(), keptMediaSchema),
});
export type KeptAuthorStory = z.infer<typeof keptStorySchema>;
export type KeptAuthorMedia = z.infer<typeof keptMediaSchema>;

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/**
 * The stories other people's Infinitary wrote in their pull requests' own
 * descriptions (docs/forge.md, "Someone else's own story"): read when a
 * crewmate names the pull request, kept with copies of their pictures beside
 * the task's card pictures, and drawn into the stack's cards in a closed
 * fold. The one owner of those files; no model reads them.
 */
export class TheirStories {
  private readonly kept = new Map<string, KeptAuthorStory | undefined>();
  private readonly loading = new Set<string>();
  private readonly drawn = new Map<
    string,
    { body: string; key: string; with: string | undefined }
  >();

  constructor(
    private readonly options: {
      /** Where the task's card pictures live, which every surface already reads them from. */
      dir: (taskId: string) => string;
      /** Plays a recording and answers a frame of it; without one, recordings show as their words. */
      probe?: MediaProbe;
    },
  ) {}

  /**
   * The author's story in `description`, kept with its pictures, or
   * undefined when it holds none. `earlier` is the task's reviews of the same
   * pull request: an unchanged story keeps the version it was first read at,
   * and the copies already fetched. A picture that cannot be fetched is left
   * out and tried again at the next check; it never fails the check.
   */
  async keep(
    taskId: string,
    input: {
      description: string;
      host: AuthorStoryHost;
      /** The version the description was read at, or the one its author's record names. */
      head: string;
      earlier: readonly MergeReview[];
      download?: (url: string, maxBytes: number) => Promise<Uint8Array>;
    },
  ): Promise<{ ref: NonNullable<MergeReview["authorStory"]>; missing: number } | undefined> {
    if (!isPictureTaskId(taskId)) return undefined;
    const story = readAuthorStory(input.description, input.host);
    if (!story) return undefined;
    const described = digest(input.description);
    let same: { kept: KeptAuthorStory; head: string } | undefined;
    for (const { authorStory } of input.earlier) {
      const kept = authorStory && (await this.read(taskId, authorStory.file));
      if (kept?.described !== described) continue;
      same = { kept, head: authorStory?.head as string };
      break;
    }
    const named = authorStoryMedia(story);
    const media = { ...same?.kept.media };
    const wanted = named.slice(0, MEDIA_MAX).filter(({ url }) => !Object.hasOwn(media, url));
    if (wanted.length && input.download)
      Object.assign(media, await this.fetched(taskId, wanted, input.download));
    const kept: KeptAuthorStory = { described, story, media };
    const bytes = Buffer.from(JSON.stringify(kept));
    const file = cardDataFileName(`${taskId}-${digest(bytes).slice(0, 32)}`);
    await this.write(taskId, file, bytes);
    this.remember(`${taskId}/${file}`, kept);
    return {
      ref: { file, head: same?.head ?? input.head },
      missing: named.filter(({ url }) => !Object.hasOwn(media, url)).length,
    };
  }

  /**
   * The card as the views draw it: the author's story in a closed fold after
   * the crew's words and before the host's fact strip. The card as it was
   * when the story is gone or the two together would not open in a frame.
   * Drawing never waits for a file: a story not in memory yet, as after a
   * restart, is read behind it, and `loaded` asks for the card again.
   */
  draw(card: Card, theirs: TheirStory | undefined, loaded: () => void): Card {
    if (!theirs || !card.taskId) return card;
    const at = `${card.taskId}/${theirs.file}`;
    const kept = this.kept.get(at);
    if (!kept) {
      if (!this.kept.has(at) && !this.loading.has(at)) {
        this.loading.add(at);
        void this.read(card.taskId, theirs.file).then((read) => {
          this.loading.delete(at);
          if (read) loaded();
        });
      }
      return card;
    }
    const key = digest(`${theirs.file} ${theirs.earlier} ${theirs.handle}`).slice(0, 32);
    const before = this.drawn.get(card.id);
    const told = (body: string): Card => ({
      ...card,
      body,
      ...(card.theirs ? { theirs: { ...card.theirs, story: key } } : {}),
    });
    if (before?.body === card.body && before.key === key)
      return before.with === undefined ? card : told(before.with);
    const facts = splitSettleFacts(card.body)?.at ?? card.body.length;
    const fold = theirStoryFold(kept, theirs);
    const body = `${card.body.slice(0, facts)}${fold}${card.body.slice(facts)}`;
    const opens = cardWindowLength(body) <= FRAME_TEMPLATE_MAX_BYTES;
    this.drawn.delete(card.id);
    this.drawn.set(card.id, { body: card.body, key, with: opens ? body : undefined });
    trim(this.drawn);
    return opens ? told(body) : card;
  }

  private async read(taskId: string, file: string): Promise<KeptAuthorStory | undefined> {
    const key = `${taskId}/${file}`;
    if (this.kept.has(key)) return this.kept.get(key);
    let kept: KeptAuthorStory | undefined;
    try {
      const parsed = keptStorySchema.safeParse(
        JSON.parse(await readFile(join(this.options.dir(taskId), file), "utf8")),
      );
      kept = parsed.success ? parsed.data : undefined;
    } catch {
      kept = undefined;
    }
    this.remember(key, kept);
    return kept;
  }

  private remember(key: string, kept: KeptAuthorStory | undefined): void {
    this.kept.set(key, kept);
    trim(this.kept);
  }

  private async fetched(
    taskId: string,
    wanted: readonly AuthorStoryMedia[],
    download: (url: string, maxBytes: number) => Promise<Uint8Array>,
  ): Promise<Record<string, KeptAuthorMedia>> {
    const found: Record<string, KeptAuthorMedia> = {};
    let left = MAX_CARD_PICTURE_BYTES;
    let over = false;
    const queue = [...wanted];
    const worker = async () => {
      for (let next = queue.shift(); next && !over; next = queue.shift()) {
        const { url, kind } = next;
        try {
          const bytes = Buffer.from(
            await download(url, kind === "picture" ? MAX_PICTURE_BYTES : MAX_DEMO_BYTES),
          );
          if (over || bytes.length > left) continue;
          left -= bytes.length;
          const media =
            kind === "picture"
              ? await this.keepPicture(taskId, bytes)
              : await this.keepRecording(taskId, bytes);
          if (media && !over) found[url] = media;
        } catch {
          // The story still shows, with this picture's words in its place.
        }
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(Array.from({ length: AT_ONCE }, worker)),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, DEADLINE_MS);
      }),
    ]);
    clearTimeout(timer);
    over = true;
    return { ...found };
  }

  private async keepPicture(taskId: string, bytes: Buffer) {
    const picture = readPicture(bytes);
    if (!picture) return undefined;
    const file = cardPictureFileName(
      `${taskId}-${digest(bytes).slice(0, 32)}`,
      picture.format.extension,
    );
    await this.write(taskId, file, bytes);
    return { kind: "picture" as const, file, ...picture.size };
  }

  private async keepRecording(taskId: string, bytes: Buffer): Promise<KeptAuthorMedia | undefined> {
    const read = readDemoVideo(bytes);
    if (!read.ok) return undefined;
    const played = await this.options.probe?.({ bytes, contentType: "video/mp4", poster: true });
    const frame = played?.ok && /^data:image\/jpeg;base64,(.+)$/.exec(played.poster ?? "")?.[1];
    const poster = frame ? await this.keepPicture(taskId, Buffer.from(frame, "base64")) : undefined;
    if (!poster) return undefined;
    const file = cardMediaFileName(`${taskId}-${digest(bytes).slice(0, 32)}`, "mp4");
    await this.write(taskId, file, bytes);
    return {
      kind: "recording",
      file,
      poster: poster.file,
      width: poster.width,
      height: poster.height,
      durationMs: read.video.durationMs,
      ...(read.video.sound ? { sound: true as const } : {}),
    };
  }

  private async write(taskId: string, file: string, bytes: Buffer): Promise<void> {
    const dir = this.options.dir(taskId);
    await mkdir(dir, { recursive: true });
    keepContentFile(join(dir, file), bytes);
  }
}

/** Drop the oldest entries past what a stack shows. */
function trim(map: Map<string, unknown>): void {
  for (const key of map.keys()) {
    if (map.size <= KEPT_IN_MEMORY) return;
    map.delete(key);
  }
}
