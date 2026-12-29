import { type CardSection, sectionKey } from "@shared/cardSectionName";
import { FRAME_BRIDGE_VERSION as V } from "@shared/plugins/bridge";
import type { FramePort } from "./frameController";

/** Where something stands in a frame's document. */
type FrameBox = { top: number; height: number };

/** Where a section of a frame's page sits, and its words as offsets into the last `read`. */
export type FrameSection = FrameBox & { words?: { start: number; end: number } };

const boxOf = (message: { top?: number; height?: number }): FrameBox | undefined =>
  message.top !== undefined && message.height !== undefined
    ? { top: message.top, height: message.height }
    : undefined;

/**
 * Finding in one frame's page, for Find in this card and for bringing a
 * section into view: the page's words, its sections and the matches lit in
 * it. Each ask answers undefined when the page does not answer within
 * `answerMs`.
 */
export class FrameFind {
  private seq = 0;
  private marks = 0;
  private finding?: {
    seq: number;
    read?: (text: string | undefined) => void;
    mark?: (box: FrameBox | undefined) => void;
    markId?: number;
  };
  private sectionSeq = 0;
  private sectioning?: { seq: number; resolve: (where: FrameSection | undefined) => void };

  constructor(
    private readonly port: FramePort,
    /** The document that can answer now; undefined while none is born, and once the frame is gone. */
    private readonly document: () => string | undefined,
    private readonly answerMs: number,
  ) {}

  /**
   * The words the document shows, in reading order, for finding in the
   * shown card (docs/keyboard.md, "Finding in the shown card"); undefined
   * when the document is not born or does not answer. Each read starts a new
   * finding: the marks that follow name the words of this read.
   */
  read(): Promise<{ seq: number; text: string } | undefined> {
    const document = this.document();
    if (!document) return Promise.resolve(undefined);
    this.finding?.read?.(undefined);
    this.finding?.mark?.(undefined);
    const seq = ++this.seq;
    return new Promise((resolve) => {
      const timer = globalThis.setTimeout(() => finish(undefined), this.answerMs);
      const finish = (text: string | undefined) => {
        globalThis.clearTimeout(timer);
        if (this.finding?.seq === seq) this.finding = { seq };
        resolve(text === undefined ? undefined : { seq, text });
      };
      this.finding = { seq, read: finish };
      this.port.post({ fm: V, type: "find-read", document, seq });
    });
  }

  /**
   * Opens a section of the page with every fold holding it, and says where it
   * sits (docs/live-voice/sections.md); undefined when the page draws no such
   * section or does not answer. `read` is the read its words are counted in,
   * 0 for none.
   */
  section(section: CardSection, read: number): Promise<FrameSection | undefined> {
    const document = this.document();
    if (!document) return Promise.resolve(undefined);
    this.sectioning?.resolve(undefined);
    const seq = ++this.sectionSeq;
    return new Promise((resolve) => {
      const finish = (where: FrameSection | undefined) => {
        globalThis.clearTimeout(timer);
        if (this.sectioning?.seq === seq) this.sectioning = undefined;
        resolve(where);
      };
      const timer = globalThis.setTimeout(() => finish(undefined), this.answerMs);
      this.sectioning = { seq, resolve: finish };
      this.port.post({
        fm: V,
        type: "find-section",
        document,
        seq,
        read,
        kind: section.kind,
        key: sectionKey(section.name),
        nth: section.nth,
        of: section.of,
      });
    });
  }

  /**
   * Draws the matches of the read numbered `seq` - offsets into its words -
   * with `current` lit and its folded section open, and answers with the
   * current match's box in the document. No spans clears every match, and
   * `once` has the next key pressed in the page clear them.
   */
  mark(
    seq: number,
    spans: [number, number][],
    current: number,
    once: boolean,
  ): Promise<FrameBox | undefined> {
    const document = this.document();
    if (!document) return Promise.resolve(undefined);
    if (spans.length > 0 && this.finding?.seq !== seq) return Promise.resolve(undefined);
    this.finding?.mark?.(undefined);
    const mark = spans.length > 0 ? seq : ++this.seq;
    return new Promise((resolve) => {
      const timer = globalThis.setTimeout(() => finish(undefined), this.answerMs);
      const finish = (box: FrameBox | undefined) => {
        globalThis.clearTimeout(timer);
        if (this.finding?.seq === mark && this.finding.mark === finish)
          this.finding = { seq: mark };
        resolve(box);
      };
      const markId = ++this.marks;
      this.finding = { seq: mark, mark: finish, markId };
      this.port.post({
        fm: V,
        type: "find-mark",
        document,
        seq: mark,
        mark: markId,
        spans,
        current,
        ...(once ? { once } : {}),
      });
    });
  }

  heardText(message: { seq: number; text: string }): void {
    if (this.finding?.seq === message.seq) this.finding.read?.(message.text);
  }

  heardMark(message: { seq: number; mark: number; top?: number; height?: number }): void {
    if (this.finding?.seq === message.seq && this.finding.markId === message.mark)
      this.finding.mark?.(boxOf(message));
  }

  heardSection(message: {
    document: string;
    seq: number;
    top?: number;
    height?: number;
    start?: number;
    end?: number;
  }): void {
    if (message.document !== this.document() || this.sectioning?.seq !== message.seq) return;
    const box = boxOf(message);
    this.sectioning.resolve(
      box && message.start !== undefined && message.end !== undefined
        ? { ...box, words: { start: message.start, end: message.end } }
        : box,
    );
  }

  /** The frame is gone, so a section still asked for will not be answered. */
  stop(): void {
    this.sectioning?.resolve(undefined);
  }
}
