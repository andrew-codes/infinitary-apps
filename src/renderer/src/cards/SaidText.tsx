import type { SecretMark } from "@shared/hiddenSecrets";
import type React from "react";
import { type SecretSource, SecretText } from "../app/SecretText";
import { readSaid, type SaidBlock, type SaidInline } from "./saidMarks";

/**
 * A crewmate's own words on the Crewmate tab, drawn from the marks
 * `readSaid` reads as React elements, never as HTML. `tail` sits at the very
 * end of the last words - the working caret while the words still stream -
 * so it stays on their last line rather than below a list or a heading.
 */

type DrawWords = (words: string, key?: number) => React.ReactNode;

/**
 * Reading the marks moves and drops characters, so a hidden secret's place in the text says nothing about its place in
 * a block. Each one is read as its number between two characters the text does not hold, and drawn from that number.
 */
function secretsAside(
  text: string,
  hidden: readonly SecretMark[] | undefined,
  from: SecretSource,
): { words: string; draw: DrawWords } {
  if (!hidden?.length) return { words: text, draw: (words) => words };
  let code = 0xe000;
  while (text.includes(String.fromCharCode(code))) code += 1;
  const edge = String.fromCharCode(code);
  let words = "";
  let at = 0;
  hidden.forEach(({ start, end }, index) => {
    if (start < at || end > text.length) return;
    words += `${text.slice(at, start)}${edge}${index}${edge}`;
    at = end;
  });
  words += text.slice(at);
  return {
    words,
    draw: (part, key) => {
      const pieces = part.split(edge);
      if (pieces.length === 1) return part;
      let whole = "";
      const marks: SecretMark[] = [];
      pieces.forEach((piece, index) => {
        const mark = index % 2 ? hidden[Number(piece)] : undefined;
        if (!mark) {
          whole += piece;
          return;
        }
        const start = whole.length;
        whole += text.slice(mark.start, mark.end);
        marks.push({ ...mark, start, end: whole.length });
      });
      // The first secret's number keeps one block's places apart from another's.
      return (
        <SecretText
          key={key}
          text={whole}
          hidden={marks}
          from={{ ...from, id: `${from.id}:${pieces[1]}` }}
        />
      );
    },
  };
}

function inline(parts: SaidInline[], draw: DrawWords): React.ReactNode[] {
  return parts.map((part, at) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: one text's parts never reorder.
    if (part.kind === "bold") return <strong key={at}>{inline(part.parts, draw)}</strong>;
    // biome-ignore lint/suspicious/noArrayIndexKey: one text's parts never reorder.
    if (part.kind === "code") return <code key={at}>{draw(part.text)}</code>;
    return draw(part.text, at);
  });
}

function drawBlocks(
  blocks: SaidBlock[],
  draw: DrawWords,
  tail: React.ReactNode,
): React.ReactNode[] {
  return blocks.map((block, at) => {
    const end = at === blocks.length - 1 ? tail : null;
    if (block.kind === "text")
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: one text's blocks never reorder.
        <p key={at}>
          {inline(block.parts, draw)}
          {end}
        </p>
      );
    if (block.kind === "heading")
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: one text's blocks never reorder.
        <p key={at} data-said-heading="">
          {inline(block.parts, draw)}
          {end}
        </p>
      );
    if (block.kind === "code")
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: one text's blocks never reorder.
        <pre key={at}>
          <code>{draw(block.text)}</code>
          {end}
        </pre>
      );
    const items = block.items.map((item, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: one text's items never reorder.
      <li key={index}>
        {drawBlocks(item.blocks, draw, index === block.items.length - 1 ? end : null)}
      </li>
    ));
    return block.ordered ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: one text's blocks never reorder.
      <ol key={at} start={block.start}>
        {items}
      </ol>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: one text's blocks never reorder.
      <ul key={at}>{items}</ul>
    );
  });
}

export function SaidText({
  text,
  hidden,
  from,
  tail = null,
  className,
  ...hooks
}: {
  text: string;
  hidden: readonly SecretMark[] | undefined;
  from: SecretSource;
  tail?: React.ReactNode;
  className: string;
} & Record<`data-${string}`, string | undefined>) {
  const { words, draw } = secretsAside(text, hidden, from);
  const blocks = readSaid(words);
  return (
    <div className={className} {...hooks}>
      {blocks.length > 0 ? drawBlocks(blocks, draw, tail) : tail}
    </div>
  );
}
