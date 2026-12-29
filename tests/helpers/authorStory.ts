/**
 * Someone else's pull request description as their own Infinitary writes it:
 * a prepared story drawn by the app's own writer (`tieredPresentationMarkdown`),
 * with a changed view's two pictures and a new view's recording at the host's
 * upload addresses. Shared by the story's reader, fold and delivery tests and
 * the desktop journey.
 */
import { createHash } from "node:crypto";
import type { ChangePresentation } from "@shared/changePresentation";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { tieredPresentationMarkdown } from "../../src/core/forge/presentationTiers";
import { DEMO_RECORDING } from "../e2e/demoFixtures";
import { encodePng } from "../e2e/pictureFixtures";

const HEAD = "5b69b7e32257d7e49adb27d02ea21019ca45d3f4";

const picture = (wide: boolean) =>
  encodePng(480, 270, (x, y) =>
    y > 200 && x < (wide ? 440 : 200) ? [0x7c, 0xc4, 0xfa] : [0x16, 0x18, 0x1d],
  );
/** The footer before and after the fix, and the recording of the new drag. */
export const AUTHOR_MEDIA = {
  before: { bytes: picture(false), type: "image/png" as const },
  after: { bytes: picture(true), type: "image/png" as const },
  drag: { bytes: Buffer.from(DEMO_RECORDING.bytes), type: "video/mp4" as const },
};
type Name = keyof typeof AUTHOR_MEDIA;

const GITHUB: Record<Name, string> = {
  before: "https://github.com/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313",
  after: "https://github.com/user-attachments/assets/48ee7ecf-3f02-410d-acb9-047230ab1966",
  drag: "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-f0e5581165b2",
};
const GITLAB: Record<Name, string> = {
  before: "/uploads/66dbcd21ec5d24ed6ea225176098d52b/picture.png",
  after: "/uploads/0f3b5a7c9d1e2f4a6b8c0d1e2f3a4b5c/picture.png",
  drag: "/uploads/a1b2c3d4e5f60718293a4b5c6d7e8f90/recording.mp4",
};
export const AUTHOR_URLS = { github: GITHUB, gitlab: GITLAB };
export const AUTHOR_WHY = "The footer cut its last word on narrow windows (seen at 1,280 px).";

export function authorChange(
  host: "github" | "gitlab" = "github",
  patch: Partial<ChangePresentation> = {},
): ChangePresentation {
  const entry = (asset: Name, alt: string, poster?: string) => ({
    asset,
    alt,
    captureHead: HEAD,
    ...(poster ? { poster } : {}),
  });
  const asset = (id: Name, extra: { width: number; height: number; durationMs?: number }) => {
    const { bytes, type } = AUTHOR_MEDIA[id];
    const sha = createHash("sha256").update(bytes).digest("hex");
    return {
      id,
      file: `${id}.${type === "video/mp4" ? "mp4" : "png"}`,
      mediaType: type,
      sourceSha256: sha,
      uploadSha256: sha,
      bytes: bytes.length,
      ...extra,
    };
  };
  return {
    version: 2,
    taskId: "ab12cd34",
    revision: 1,
    title: "fix(footer): keep the last word on one line",
    squash: { subject: "fix(footer): keep the last word on one line", body: "" },
    base: HEAD,
    head: HEAD,
    destination: {
      host: host === "github" ? "github.com" : "gitlab.com",
      projectId: 1422452335,
      fullName: "example-studio/evidence-sample",
      visibility: "public",
    },
    why: [AUTHOR_WHY],
    whatChanged: ["The footer takes the free width first, then a second line."],
    before: ["The last word was cut."],
    after: ["The whole line reads at every width."],
    views: [
      {
        id: "footer",
        kind: "changed",
        caption: "The card's footer",
        layout: "adjacent",
        before: [entry("before", "The footer with its last word cut")],
        after: [entry("after", "The footer with its whole line")],
      },
      {
        id: "drag",
        kind: "new",
        caption: "Dragging the divider",
        before: [],
        after: [entry("drag", "The divider moves right with the pointer", "after")],
      },
    ],
    assets: [
      asset("before", { width: 480, height: 270 }),
      asset("after", { width: 480, height: 270 }),
      asset("drag", {
        width: DEMO_RECORDING.width,
        height: DEMO_RECORDING.height,
        durationMs: DEMO_RECORDING.durationMs,
      }),
    ],
    pictures: [],
    verification: ["Resized the window from 1,440 px to 900 px and read the footer."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension, index) => [
        dimension,
        index === 0
          ? { level: "medium", why: "Every card draws this footer." }
          : { level: "low", why: "Layout only; no saved data moves." },
      ]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: ["The Android footer keeps its own layout."],
    projectText: "",
    ...patch,
  };
}

/** The description that story's pull request carries, its media at `urls`. */
export function authorDescription(
  host: "github" | "gitlab" = "github",
  patch: Partial<ChangePresentation> = {},
  urls: Record<string, string> = AUTHOR_URLS[host],
): string {
  return tieredPresentationMarkdown(authorChange(host, patch), new Map(Object.entries(urls)));
}

/** What the app's player answers for the recording, with a frame of it as its poster. */
export const playsWithPoster = async () => ({
  ok: true as const,
  width: DEMO_RECORDING.width,
  height: DEMO_RECORDING.height,
  durationMs: DEMO_RECORDING.durationMs,
  poster: `data:image/jpeg;base64,${POSTER_JPEG}`,
});
/** A real 1 by 1 JPEG. */
const POSTER_JPEG =
  "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/n/ooooA/9k=";
