/**
 * Every pairing of a control, a way the browser names it and a kind of field
 * whose text that name may take in, each with typed text of its own
 * (tests/e2e/task-browser-typed-names.spec.ts). The page is plain HTML, so
 * the engine under test builds every name.
 */

export type Pair = {
  /** Its place among the pairs, which its markup's own words (`Lead<at>`) and typed text carry. */
  at: number;
  /** The control and how it is named. */
  way: string;
  field: string;
  /** What the field holds: no other pair's, nor part of one. */
  typed: string;
  html: string;
};

/** A control's markup, with attributes and, where it takes any, content. */
type Control = (attributes: string, content?: string) => string;
type Field = (attributes: string, typed: string) => string;

/** Controls only a label or an attribute names. */
const LABELLED: Record<string, Control> = {
  radio: (a) => `<input type="radio" ${a}>`,
  checkbox: (a) => `<input type="checkbox" ${a}>`,
  list: (a) => `<select ${a}><option>One<option>Two</select>`,
  field: (a) => `<input ${a}>`,
};

/** Controls their own content names. */
const NAMED_BY_CONTENT: Record<string, Control> = {
  button: (a, c = "Go") => `<button type="button" ${a}>${c}</button>`,
  link: (a, c = "Go") => `<a href="/x" ${a}>${c}</a>`,
  heading: (a, c = "Go") => `<h2 ${a}>${c}</h2>`,
  ...Object.fromEntries(
    ["button", "link", "switch", "checkbox", "tab", "menuitem", "treeitem", "option"].map(
      (role): [string, Control] => [
        `role ${role}`,
        (a, c = "Go") => `<div role="${role}" tabindex="0" ${a}>${c}</div>`,
      ],
    ),
  ),
  row: (a, c = "Go") =>
    `<div role="grid"><div role="row" tabindex="0" ${a}><div role="gridcell">${c}</div></div></div>`,
  // Its content is its value, not its name.
  "drawn list": (a, c = "Go") =>
    `<div role="combobox" aria-expanded="false" tabindex="0" ${a}>${c}</div>`,
};

/** Parts of a page an attribute names. */
const PARTS: Record<string, Control> = Object.fromEntries(
  ["img", "region", "dialog", "group"].map((role): [string, Control] => [
    role,
    (a) => `<div role="${role}" ${a}>x</div>`,
  ]),
);

const FIELDS: Record<string, Field> = {
  text: (a, t) => `<input ${a} value="${t}">`,
  password: (a, t) => `<input type="password" ${a} value="${t}">`,
  "text area": (a, t) => `<textarea ${a}>${t}</textarea>`,
  number: (a, t) => `<input type="number" ${a} value="${t}">`,
  search: (a, t) => `<input type="search" ${a} value="${t}">`,
  completed: (a, t) => `<input list="countries" ${a} value="${t}">`,
  "field with a name": (a, t) => `<input aria-label="Inner" ${a} value="${t}">`,
  editable: (a, t) => `<span contenteditable ${a}>${t}</span>`,
  "editable blocks": (a, t) => `<div contenteditable ${a}><p>${t}<b>${t}</b></p><p>more</p></div>`,
  "drawn text box": (a, t) => `<span role="textbox" contenteditable ${a}>${t}</span>`,
  "drawn list box": (a, t) =>
    `<span role="combobox" aria-expanded="false" contenteditable ${a}>${t}</span>`,
  "drawn list around an editable": (a, t) =>
    `<span role="combobox" aria-expanded="false" ${a}><i contenteditable>${t}</i></span>`,
};

/** Ways a page keeps a part from being shown or read, which a label may still name a control by. */
const HIDDEN: Record<string, string> = {
  "not drawn": 'style="display:none"',
  invisible: 'style="visibility:hidden"',
  "hidden from readers": 'aria-hidden="true"',
  inert: "inert",
  "with the hidden attribute": "hidden",
  transparent: 'style="opacity:0"',
};

/** A list the page draws itself, with a name of its own, around a field. */
const namedList = (content: string): string =>
  `<span role="combobox" aria-expanded="false" tabindex="0" aria-label="Own">${content}</span>`;

/** A text box the page draws itself around a field, switched off: the tree has no node for the field. */
const inertBox = (content: string): string => `<div role="textbox" inert>${content}</div>`;

/** Markup in a shadow tree, whose slot shows `light`. */
const shadow = (tree: string, light = ""): string =>
  `<x-part>${light}<template shadowrootmode="open"><div>${tree}</div></template></x-part>`;

/** Builds one way's markup from its field, the pair's place in the page and its typed text. */
type Way = (field: (attributes?: string) => string, at: number, typed: string) => string;

function ways(): [string, Way][] {
  const all: [string, Way][] = [];
  for (const [name, control] of Object.entries(LABELLED)) {
    all.push(
      [`${name}, label around it`, (f, i) => `<label>Lead${i} ${control("")} ${f()} tail</label>`],
      [
        `${name}, label for it`,
        (f, i) => `<label for="c${i}">Lead${i} ${f()}</label>${control(`id="c${i}"`)}`,
      ],
      [
        `${name}, label around it and a named list`,
        (f, i) => `<label>Lead${i} ${control("")} ${namedList(f())}</label>`,
      ],
      [
        `${name}, label around it and an inert drawn box`,
        (f, i) => `<label>Lead${i} ${control("")} ${inertBox(f())}</label>`,
      ],
    );
    for (const [how, hide] of Object.entries(HIDDEN)) {
      all.push(
        [
          `${name}, label around it, field ${how}`,
          (f, i) => `<label>Lead${i} ${control("")} <span ${hide}>${f()}</span></label>`,
        ],
        [
          `${name}, label around it, field itself ${how}`,
          (f, i) => `<label>Lead${i} ${control("")} ${f(hide)}</label>`,
        ],
        [
          `${name}, named by a field itself ${how}`,
          (f, i) =>
            `<span id="l${i}">Lead${i}</span>${f(`id="f${i}" ${hide}`)}${control(`aria-labelledby="l${i} f${i}"`)}`,
        ],
      );
    }
  }
  for (const [name, control] of Object.entries({ ...LABELLED, ...NAMED_BY_CONTENT, ...PARTS })) {
    const by = (i: number) => control(`aria-labelledby="p${i}"`);
    all.push(
      [
        `${name}, named by a part`,
        (f, i) => `<div id="p${i}">Lead${i} <i><b>${f()}</b></i></div>${by(i)}`,
      ],
      [
        `${name}, named by the field`,
        (f, i) =>
          `<span id="l${i}">Lead${i}</span>${f(`id="f${i}"`)}${control(`aria-labelledby="l${i} f${i}"`)}`,
      ],
      [
        `${name}, inside the part that names it`,
        (f, i) => `<div id="p${i}">Lead${i} ${f()} ${by(i)}</div>`,
      ],
      [
        `${name}, named by a part holding a button named elsewhere`,
        (f, i) =>
          `<div id="p${i}">Lead${i} <button type="button" aria-labelledby="q${i}">x</button></div><div id="q${i}">Far ${f()}</div>${by(i)}`,
      ],
      [
        `${name}, named by words inside an editable part`,
        (_f, i, typed) =>
          `<div contenteditable>a <strong id="p${i}">${typed}</strong></div><span id="l${i}">Lead${i}</span>${control(`aria-labelledby="l${i} p${i}"`)}`,
      ],
      [
        `${name}, named by a part with a title of its own`,
        (f, i) =>
          `<div role="group" id="p${i}" aria-labelledby="t${i}"><b id="t${i}">Lead${i}</b> ${f()}</div>${by(i)}`,
      ],
      [
        `${name}, named by a part around a tooltip`,
        (f, i) => `<div id="p${i}">Lead${i} <figure title="Tip">more ${f()}</figure></div>${by(i)}`,
      ],
      [
        `${name}, named by a part and a hidden one in it`,
        (f, i) =>
          `<div id="p${i}">Lead${i} <i id="q${i}" hidden>${f()}</i></div>${control(`aria-labelledby="p${i} q${i}"`)}`,
      ],
      [
        `${name}, named by a part of no role`,
        (f, i) => `<p role="none" id="p${i}">Lead${i} ${f()}</p>${by(i)}`,
      ],
      [
        `${name}, named by an inert field of no role`,
        (f, i) =>
          `<span id="l${i}">Lead${i}</span><p inert role="none"><b>${f(`id="f${i}"`)}</b></p>${control(`aria-labelledby="l${i} f${i}"`)}`,
      ],
      [
        `${name}, named by a part in a shadow tree`,
        (f, i) => shadow(`<b><span id="p${i}">Lead${i} ${f()}</span></b>${by(i)}`),
      ],
      [
        `${name}, named by a part showing a slot`,
        (f, i) => shadow(`<b><span id="p${i}">Lead${i} <slot></slot></span></b>${by(i)}`, f()),
      ],
    );
    for (const [how, hide] of Object.entries(HIDDEN)) {
      all.push([
        `${name}, named by a part ${how}`,
        (f, i) => `<div id="p${i}" ${hide}>Lead${i} <i><b>${f()}</b></i></div>${by(i)}`,
      ]);
    }
  }
  for (const [name, control] of Object.entries(NAMED_BY_CONTENT)) {
    all.push(
      [`${name}, holding it`, (f, i) => control("", `Lead${i} ${f()} tail`)],
      [`${name}, holding a named list`, (f, i) => control("", `Lead${i} ${namedList(f())}`)],
      [`${name}, holding an inert drawn box`, (f, i) => control("", `Lead${i} ${inertBox(f())}`)],
      [
        `${name}, holding it deep`,
        (f, i) => control("", `<span>Lead${i} <span><em>${f()}</em></span></span>`),
      ],
      [
        `${name}, holding it and named by itself`,
        (f, i) => control(`id="c${i}" aria-labelledby="c${i}"`, `Lead${i} ${f()}`),
      ],
      [
        `${name}, owning it from elsewhere`,
        (f, i) =>
          `${control("", `Lead${i} <span aria-owns="o${i}"></span>`)}<div id="o${i}">${f()}</div>`,
      ],
      [
        `${name}, holding a button named elsewhere`,
        (f, i) =>
          `${control("", `Lead${i} <span role="button" aria-labelledby="q${i}">x</span>`)}<div id="q${i}">Far ${f()}</div>`,
      ],
    );
    for (const [how, hide] of Object.entries(HIDDEN)) {
      all.push(
        [
          `${name}, holding it ${how}`,
          (f, i) => control("", `Lead${i} <span ${hide}>${f()}</span>`),
        ],
        [`${name}, holding it, itself ${how}`, (f, i) => control("", `Lead${i} ${f(hide)}`)],
      );
    }
  }
  all.push(
    ["group, legend", (f, i) => `<fieldset><legend>Lead${i} ${f()}</legend>x</fieldset>`],
    ["table, caption", (f, i) => `<table><caption>Lead${i} ${f()}</caption><tr><th>a<td>b</table>`],
    ["figure, caption", (f, i) => `<figure>x<figcaption>Lead${i} ${f()}</figcaption></figure>`],
    ["disclosure, summary", (f, i) => `<details><summary>Lead${i} ${f()}</summary>x</details>`],
    [
      "button, named by a part of a closed disclosure",
      (f, i) =>
        `<details><summary>s</summary><div id="p${i}">Lead${i} ${f()}</div></details><button aria-labelledby="p${i}">x</button>`,
    ],
    ["field, its own label", (f, i) => `<label>Lead${i} ${f()}</label>`],
    [
      "field, naming itself beside its label",
      (f, i) => `<span id="l${i}">Lead${i}</span>${f(`id="f${i}" aria-labelledby="l${i} f${i}"`)}`,
    ],
    [
      "checkbox, label in a shadow tree",
      (f, i) =>
        `<x-shadow><template shadowrootmode="open"><label>Lead${i} <input type="checkbox"> ${f()}</label></template></x-shadow>`,
    ],
    [
      "checkbox, label with a slotted field",
      (f, i) =>
        `<x-slot>${f()}<template shadowrootmode="open"><label>Lead${i} <input type="checkbox"> <slot></slot></label></template></x-slot>`,
    ],
  );
  return all;
}

export function typedNamePairs(): Pair[] {
  const pairs: Pair[] = [];
  for (const [way, build] of ways()) {
    for (const [field, markup] of Object.entries(FIELDS)) {
      const at = pairs.length;
      const typed = field === "number" ? String(7_000_000 + at) : `Typed${at}z`;
      const html = build((attributes = "") => markup(attributes, typed), at, typed);
      pairs.push({ at, way, field, typed, html });
    }
  }
  return pairs;
}

/** Every pair's typed text a reading holds. */
export function typedIn(text: string): Set<string> {
  return new Set(text.match(/Typed\d+z|(?<!\d)7\d{6}(?!\d)/g));
}

export function pageOfPairs(pairs: readonly Pair[]): string {
  return `<!doctype html><title>Pairs</title><datalist id="countries"><option>France</datalist>
${pairs.map(({ html }) => `<section>${html}</section>`).join("\n")}`;
}
