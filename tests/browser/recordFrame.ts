import appFonts from "../../src/renderer/src/design/tokens/fonts.css?inline";
import { recordTemplate } from "../../src/renderer/src/plugins/builtin";
import script from "../../src/renderer/src/plugins/builtin/record/record.frame.js?raw";
import { frameStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";
import { inLanguage } from "../../src/shared/i18n/current";
import { textDirection } from "../../src/shared/i18n/languages";
import { wordedActivity, wordedRunsOn } from "../../src/shared/i18n/wordedActivity";
import type { TaskDetail } from "../../src/shared/tasks";
import { presentTask } from "../../src/shared/taskWaiting";

type RecordWindow = Window & typeof globalThis & { inf: unknown };

/** Waits for `view` to lay out and paint twice. */
function painted(view: Window): Promise<void> {
  return new Promise((done) =>
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => done())),
  );
}

/**
 * The record drawn as the window draws it in `tag`, on the requested tab; the
 * frame's own bridge is played as the host, which words and presents the
 * record as the window's `tasks.detail` read does. `secrets` is what a host
 * that draws hidden secrets as bars says of them (`RecordCard`).
 */
export async function drawRecord(
  tag: string,
  detail: TaskDetail,
  tab: "cards" | "info" | "activity",
  host: HTMLElement = document.body,
  secrets?: object,
): Promise<Document> {
  const template = inLanguage(tag, () => recordTemplate(detail.id));
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:600px;height:600px;border:0";
  frame.srcdoc = `<!doctype html><html lang="${tag}" dir="${textDirection(tag)}" data-theme="light"><head><style>${frameStylesheet()}\n${appFonts}</style></head><body data-theme="light">${template.html}</body></html>`;
  const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
  host.replaceChildren(frame);
  await loaded;
  const view = frame.contentWindow as RecordWindow;
  const doc = frame.contentDocument as Document;
  let publish: (value: TaskDetail) => void = () => {};
  view.inf = {
    state: { view: tab, ...(secrets ? { secrets } : {}) },
    onState: () => () => {},
    action: () => Promise.resolve(),
    subscribe(read: string, _args: unknown, onNext: (value: TaskDetail) => void) {
      if (read === "tasks.detail") publish = onNext;
      return { ready: Promise.resolve(), unsubscribe: () => Promise.resolve() };
    },
  };
  const program = doc.createElement("script");
  program.textContent = script;
  doc.body.append(program);
  publish(inLanguage(tag, () => presentTask(wordedRunsOn(wordedActivity(detail)), [])));
  await painted(view);
  await doc.fonts.ready;
  await painted(view);
  return doc;
}
