import type { SessionImage } from "../session/session";

/**
 * Pi carries user-turn images in PromptOptions.images / steer's second
 * argument as flat `{ type, data, mimeType }` parts - never as a content
 * array in the text position (its prompt() does string work on `text`).
 * The rebind contract test pins this call shape.
 */
export function toImageContents(
  images: SessionImage[] | undefined,
): Array<{ type: "image"; data: string; mimeType: string }> | undefined {
  if (!images || images.length === 0) return undefined;
  return images.map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }));
}

export type PromptParts = ReturnType<typeof toImageContents>;

/**
 * A model that says it takes no pictures refuses them by name: the words
 * and the picture stay with the message, never sent as words alone. A model
 * that does not say is tried - its provider's own answer decides.
 */
export function refuseUnreadablePictures(
  model: { name?: string; id?: string; input?: readonly string[] } | undefined,
  images: SessionImage[] | undefined,
): void {
  if (!images?.length || !model?.input || model.input.includes("image")) return;
  throw new Error(
    `${model.name ?? model.id ?? "This model"} cannot read pictures. Choose a model that can, or send the words without the picture.`,
  );
}
