/**
 * details.json (docs/public-ci.md, "The registry"): beside each listing, what its files hold
 * (./inside.mjs). It is a file of its own because the listing schema is strict, so an installed app
 * drops a listing with a field it does not know. Only ./settle.mjs writes it.
 */

export const DETAILS_PATH = "details.json";

/** The entries of the file's `text`; none where the branch holds no such file yet. */
export function readDetails(text) {
  if (text === undefined) return [];
  const { version, items } = JSON.parse(text);
  // Making it again would forget which pictures a maintainer took down.
  if (version !== 1 || !Array.isArray(items)) throw new Error(`${DETAILS_PATH} on the registry branch does not read as one`);
  return items;
}

/** Every entry by id, one a line. */
export function detailsText(items) {
  const lines = items.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((item) => `\n${JSON.stringify(item)}`);
  return `{"version":1,"items":[${lines.join(",")}${lines.length > 0 ? "\n" : ""}]}\n`;
}

/** `items` with `item` in place of the one with its id, still without each picture a maintainer took down. */
export function withItem(items, item) {
  const takenDown = items.find((each) => each.id === item.id)?.takenDown;
  const kept = !takenDown
    ? item
    : { ...item, pictures: (item.pictures ?? []).filter(({ sha256 }) => !takenDown.includes(sha256)), takenDown };
  return [...items.filter((each) => each.id !== item.id), kept];
}

/** `items` with the pictures of `id` taken down, or null when it shows none. */
export function withoutPictures(items, id) {
  const item = items.find((each) => each.id === id);
  if (!item?.pictures?.length) return null;
  const takenDown = [...(item.takenDown ?? []), ...item.pictures.map(({ sha256 }) => sha256)];
  return [...items.filter((each) => each.id !== id), { ...item, pictures: [], takenDown }];
}

/** The ids of the listings people can add whose newest version has no entry, such as one a maintainer merged. */
export function withoutDetails(listings, items) {
  const read = new Map(items.map(({ id, commit }) => [id, commit]));
  return listings.filter((each) => !each.withdrawn && read.get(each.id) !== each.versions.at(-1).commit).map(({ id }) => id);
}
