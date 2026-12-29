import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { skippedFrameAddresses, skippedSites } from "../scripts/frame-addresses.ts";

const ROOT = resolve(import.meta.dirname, "..");

/**
 * The browser door's review (frame-pictures-unmapped): the window's task files and a card note's
 * marked copy loaded a card's picture at its `app-frame:` address, which a paired browser cannot
 * load, and the Record panel's proof pictures arrived unmapped in the window's messages. The lint
 * finds each load site and frame post that skips the mapping.
 */
describe("frame addresses the window maps for a paired browser", () => {
  it("passes the window's code as it is", () => {
    expect(skippedFrameAddresses(ROOT)).toEqual([]);
  });

  it("refuses a card picture the task files load at the scheme's address", () => {
    const file = "src/renderer/src/cards/TaskFilesView.tsx";
    const text = `export const Thumb = ({ picture }) => (
  <button type="button" className="thumb">
    <img src={picture.src} alt="" draggable={false} />
  </button>
);
export const Mapped = ({ picture }) => <img src={windowFrameText(picture.src)} alt="" />;
`;
    expect(skippedSites(file, text)).toEqual([{ file, line: 3, site: "src={picture.src}" }]);
  });

  it("refuses a message posted to a frame outside postToFrame", () => {
    const file = "src/renderer/src/plugins/frames/FrameMount.tsx";
    const text = `const port = {
  post: (message) => {
    frameRef.current?.contentWindow?.postMessage(message, "*");
  },
};
worker.postMessage(request, [request.audio.buffer]);
`;
    expect(skippedSites(file, text)).toEqual([
      { file, line: 3, site: 'frameRef.current?.contentWindow?.postMessage(…, "*")' },
    ]);
  });
});
