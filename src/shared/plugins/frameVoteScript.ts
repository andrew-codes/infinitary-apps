import { z } from "zod";

/**
 * The vote drawing (INF-14427, docs/card-links.md, "Votes"): one script that runs inside a card's frame beside the
 * bridge and draws people's votes on the card's own questions - a share under each option, its count, which one is
 * yours - with a line under each question. The page a shared link opens runs it so people vote on the card itself,
 * and the app's own view of a shared card runs its author form (`FRAME_VOTE_AUTHOR_SCRIPT`) to show the author the
 * counts beside each option while the card still answers as it always does: the author form picks nothing, takes no
 * press and locks no field, and draws only numbers and the host's own words, never a name or a note.
 *
 * It is not part of the bridge: a frame that never shows votes never carries it, and the bridge's pinned hash and
 * every frame that pins it stay as they are. Its messages ride an envelope of their own (`infVotes`), which the
 * bridge's host ignores.
 *
 * What it tells the host: the questions it found (`questions`), a press on an option (`press`) and a press on one of
 * the line's own buttons (`act`). What it hears: `state`, the counts and words to draw, which the host worded. It holds
 * nothing of its own; a press changes nothing until the host's next `state` says so. Words a person types never come
 * into the frame: the script makes every typing field read-only, and the host takes notes outside.
 */
/** The most questions one card offers votes on: the share service keeps votes on no more. */
export const VOTE_QUESTIONS_MAX = 200;
/** The most options of one question the script offers votes on. */
export const VOTE_OPTIONS_MAX = 64;
/** The longest question name, option value or option words a vote message carries. */
export const VOTE_WORD_MAX = 200;

/**
 * The author form's answer to a host whose engine keeps stale accessibility names (`FrameVoteState`'s
 * `rebuildAccessibility`): Android's WebView keeps a radio's name from its label as it first read it, so a count drawn
 * into the label later never reaches TalkBack. Any change to aria-hidden makes Chromium build the element's subtree
 * again, as the bridge's `rebuildAccessibility` does at the first drawing; "false" hides nothing and the attribute is back
 * as it was. Only the author form carries it, so the link page's script and the share service's copy stay as they are.
 */
const AUTHOR_REBUILD = `
    if (data.rebuildAccessibility === true)
      Array.prototype.forEach.call(document.querySelectorAll('[data-inf-vote-row]'), function (row) {
        var was = row.getAttribute('aria-hidden');
        row.setAttribute('aria-hidden', 'false');
        if (was === null) row.removeAttribute('aria-hidden'); else row.setAttribute('aria-hidden', was);
      });`;

function frameVoteScript(author: boolean): string {
  return `(function () {
  var VERSION = 1, QUESTIONS = ${VOTE_QUESTIONS_MAX}, OPTIONS = ${VOTE_OPTIONS_MAX}, WORD = ${VOTE_WORD_MAX}, AUTHOR = ${author};
  var state = null;
  var questions = [];
  var TYPED = 'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=tel],input[type=number],input[type=password],input[type=date],input[type=time],input[type=datetime-local],input[type=month],input[type=week],textarea,[contenteditable]:not([contenteditable=false])';
  function post(message) { message.infVotes = VERSION; parent.postMessage(message, '*'); }
  function words(el) { return (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, WORD); }
  function rowOf(control) { return control.closest('label') || control.parentElement; }
  // Past the bounds the host checks, the script leaves a question or option out rather than send a message the host
  // refuses whole, so the rest of the card still votes.
  function find() {
    var groups = {}, order = [];
    Array.prototype.forEach.call(document.querySelectorAll('input[type=radio][name],input[type=checkbox][name]'), function (control) {
      var name = control.name;
      if (!name || name.length > WORD || (control.value || 'on').length > WORD) return;
      var group = groups[name];
      if (!group) {
        if (order.length >= QUESTIONS) return;
        group = groups[name] = { name: name, many: control.type === 'checkbox', options: [], controls: [] }; order.push(group);
      }
      if (group.options.length >= OPTIONS) return;
      group.controls.push(control);
      group.options.push({ value: control.value || 'on', label: words(rowOf(control)) });
    });
    Array.prototype.forEach.call(document.querySelectorAll('select[name]'), function (select) {
      if (!select.name || select.name.length > WORD || groups[select.name] || order.length >= QUESTIONS) return;
      var group = groups[select.name] = { name: select.name, many: select.multiple, options: [], controls: [], select: select };
      order.push(group);
      // The author answers with the select itself: its options are only named, and the line under it says the counts.
      if (AUTHOR) {
        Array.prototype.forEach.call(select.options, function (option) {
          if (!option.value || option.value.length > WORD || group.options.length >= OPTIONS) return;
          group.options.push({ value: option.value, label: words(option) });
        });
        return;
      }
      var list = document.createElement('div');
      list.setAttribute('data-inf-vote-list', '');
      Array.prototype.forEach.call(select.options, function (option) {
        if (!option.value || option.value.length > WORD || group.options.length >= OPTIONS) return;
        var row = document.createElement('button');
        row.type = 'button';
        row.setAttribute('data-inf-vote-option', option.value);
        row.textContent = option.textContent;
        list.appendChild(row);
        group.controls.push(row);
        group.options.push({ value: option.value, label: words(option) });
      });
      select.hidden = true;
      select.after(list);
    });
    questions = order;
  }
  function lock() {
    if (AUTHOR) return;
    Array.prototype.forEach.call(document.querySelectorAll(TYPED), function (field) {
      if ('readOnly' in field) field.readOnly = true; else field.setAttribute('contenteditable', 'false');
      field.setAttribute('aria-readonly', 'true');
      field.setAttribute('data-inf-vote-typed', '');
    });
  }
  function valueOf(control) { return control.getAttribute('data-inf-vote-option') || control.value || 'on'; }
  function groupOf(control) {
    for (var i = 0; i < questions.length; i++) if (questions[i].controls.indexOf(control) >= 0) return questions[i];
    return null;
  }
  function controlFrom(target) {
    if (!target || !target.closest) return null;
    var row = target.closest('[data-inf-vote-option]');
    if (row) return row;
    var input = target.closest('input[type=radio],input[type=checkbox]');
    if (input) return input;
    var label = target.closest('label');
    return label && label.control && /^(radio|checkbox)$/.test(label.control.type) ? label.control : null;
  }
  document.addEventListener('click', function (event) {
    if (AUTHOR) return;
    if (event.target.closest && event.target.closest('[data-inf-vote-act]')) {
      var act = event.target.closest('[data-inf-vote-act]');
      event.preventDefault(); event.stopImmediatePropagation();
      var message = { type: 'act', act: act.getAttribute('data-inf-vote-act'), name: act.getAttribute('data-inf-vote-name') };
      // The line sits right after its question; a note saying why points at that part, as a note on it would.
      var line = act.closest('[data-inf-vote-under]'), asked = line && line.previousElementSibling;
      if (asked && !asked.hasAttribute('data-inf-target')) asked = null;
      if (asked) message.part = { start: Number(asked.getAttribute('data-inf-target')), kind: 'question', excerpt: words(asked.querySelector('legend') || asked) };
      post(message);
      return;
    }
    var control = controlFrom(event.target);
    var group = control && groupOf(control);
    if (!group) return;
    // The control keeps what the votes say, never what the press would set: only the host's state changes it.
    event.preventDefault(); event.stopImmediatePropagation();
    if (!state || state.readOnly || state.closed) return;
    post({ type: 'press', name: group.name, value: valueOf(control) });
  }, true);
  // A radio group's arrow keys move the focus along the options and pick nothing; Space or Enter votes.
  document.addEventListener('keydown', function (event) {
    if (AUTHOR) return;
    var control = event.target;
    if (!control || control.type !== 'radio' || !groupOf(control)) return;
    var group = groupOf(control), at = group.controls.indexOf(control);
    var step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (step) {
      event.preventDefault(); event.stopImmediatePropagation();
      var next = group.controls[(at + step + group.controls.length) % group.controls.length];
      next.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault(); control.click();
    }
  }, true);
  // A question drawn as a tradeoff chart hides its option rows behind the chart's marks, so its votes are drawn on
  // the marks: the bridge's chart script forwards a press on a mark to the option's own control.
  function markOf(control, value) {
    var scope = control.closest && control.closest('fieldset');
    if (!scope) return null;
    return Array.prototype.find.call(scope.querySelectorAll('[data-inf-tradeoff-pick]'), function (mark) {
      return mark.getAttribute('data-inf-tradeoff-pick') === value;
    }) || null;
  }
  function clear(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-inf-vote-fill],[data-inf-vote-count],[data-inf-vote-under]'), function (el) { el.remove(); });
  }
  function drawCount(row, mark, seen, value, most) {
    var count = seen.counts[value] || 0;
    var fill = document.createElement('span');
    fill.setAttribute('data-inf-vote-fill', '');
    fill.setAttribute('aria-hidden', 'true');
    fill.style.inlineSize = (most ? Math.round(100 * count / most) : 0) + '%';
    var number = document.createElement('span');
    number.setAttribute('data-inf-vote-count', '');
    number.textContent = seen.countWords[value] || String(count);
    if (mark) {
      (mark.querySelector('p') || mark).append(number);
      return;
    }
    row.prepend(fill);
    row.append(number);
  }
  function draw() {
    clear(document);
    if (!state) return;
    questions.forEach(function (group) {
      var seen = state.questions[group.name];
      if (!seen) return;
      var most = 0;
      group.options.forEach(function (option) { most += seen.counts[option.value] || 0; });
      group.controls.forEach(function (control, index) {
        var value = group.options[index].value, mine = seen.mine.indexOf(value) >= 0;
        var row = control.getAttribute('data-inf-vote-option') ? control : rowOf(control);
        var mark = markOf(control, value);
        if (AUTHOR) {
          if (!seen.shown) return;
          row.setAttribute('data-inf-vote-row', '');
          drawCount(row, mark, seen, value, most);
          return;
        }
        if ('checked' in control && control.type) control.checked = mine;
        row.setAttribute('data-inf-vote-row', '');
        if (mine) row.setAttribute('data-inf-vote-mine', ''); else row.removeAttribute('data-inf-vote-mine');
        control.setAttribute('aria-disabled', state.closed || state.readOnly ? 'true' : 'false');
        if (mark) mark.toggleAttribute('data-inf-tradeoff-picked', mine);
        if (!seen.shown) return;
        drawCount(row, mark, seen, value, most);
      });
      var under = document.createElement('div');
      under.setAttribute('data-inf-vote-under', '');
      var line = document.createElement('span');
      line.textContent = seen.line;
      // The author's select keeps its own look, so its options' counts are named on the line under it.
      if (AUTHOR && group.select && seen.shown) line.textContent += ' · ' + group.options.map(function (option) {
        return option.label + ' ' + (seen.countWords[option.value] || String(seen.counts[option.value] || 0));
      }).join(' · ');
      under.appendChild(line);
      (seen.acts || []).forEach(function (act) {
        var button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('data-inf-vote-act', act.act);
        button.setAttribute('data-inf-vote-name', group.name);
        button.textContent = act.label;
        under.appendChild(button);
      });
      var last = group.select ? (AUTHOR ? group.select : group.select.nextElementSibling) : group.controls[group.controls.length - 1];
      var holder = last && (last.closest('fieldset') || (last.getAttribute('data-inf-vote-list') !== null ? last : rowOf(last)));
      if (holder) holder.after(under);
    });
  }
  addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== parent || !data || data.infVotes !== VERSION || data.type !== 'state') return;
    state = data;
    draw();${author ? AUTHOR_REBUILD : ""}
  });
  var style = document.createElement('style');
  style.textContent = '[data-inf-vote-row]{position:relative;isolation:isolate}' +
    '[data-inf-vote-fill]{position:absolute;inset-block:0;inset-inline-start:0;z-index:-1;background:var(--accent-dim);border-radius:inherit;pointer-events:none}' +
    '[data-inf-vote-count]{margin-inline-start:var(--space-2);font-family:var(--font-mono);color:var(--fg-1)}' +
    '[data-inf-vote-mine]{outline:1px solid var(--accent);outline-offset:2px;border-radius:var(--radius-s)}' +
    '[data-inf-vote-under]{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-1) var(--space-3);margin-block:var(--space-1) var(--space-3);font-size:var(--text-sm);color:var(--fg-3)}' +
    '[data-inf-vote-under] button{border:0;background:none;padding:0;min-height:24px;color:var(--accent);font:inherit;cursor:pointer}' +
    '@media (pointer:coarse){[data-inf-vote-under] button{min-height:44px}}' +
    '[data-inf-vote-under] button:hover{text-decoration:underline}' +
    '[data-inf-vote-list]{display:grid;gap:var(--space-1)}' +
    '[data-inf-vote-list] button{display:flex;align-items:center;min-height:44px;text-align:start;padding:var(--space-1) var(--space-3);border:1px solid var(--line-1);border-radius:var(--radius-m);background:var(--bg-1);color:var(--fg-1);font:inherit;cursor:pointer}' +
    '[data-inf-vote-typed]{opacity:.6;cursor:not-allowed}';
  document.head.appendChild(style);
  function start() { find(); lock(); post({ type: 'questions', questions: questions.map(function (group) { return { name: group.name, many: group.many, options: group.options }; }) }); }
  // The app swaps a revised card's markup into the frame it already has, so the author's drawing finds the questions
  // again after any change but its own, and the host answers with the counts.
  function own(node) {
    return node.nodeType === 1 && (node.hasAttribute('data-inf-vote-fill') || node.hasAttribute('data-inf-vote-count') || node.hasAttribute('data-inf-vote-under'));
  }
  function watch() {
    if (!AUTHOR || typeof MutationObserver !== 'function' || !document.body) return;
    var again = 0;
    new MutationObserver(function (records) {
      var changed = records.some(function (record) {
        return Array.prototype.some.call(record.addedNodes, function (node) { return !own(node); }) ||
          Array.prototype.some.call(record.removedNodes, function (node) { return !own(node); });
      });
      if (!changed) return;
      clearTimeout(again);
      again = setTimeout(function () { start(); draw(); }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  }
  function begin() { start(); watch(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin); else begin();
})();`;
}

/** The page's vote drawing, where a press votes. */
export const FRAME_VOTE_SCRIPT = frameVoteScript(false);

/**
 * The author's form, which the app runs in a shared card's own frame: counts beside each option and a line under each
 * question, nothing picked, every press and typed word left to the card as it always is.
 */
export const FRAME_VOTE_AUTHOR_SCRIPT = frameVoteScript(true);

/**
 * The author form's CSP hash, pinned as the bridge's is (`FRAME_BRIDGE_SHA256`): a frame built in the window names it
 * in its policy without hashing at run time. `frameVoteScript.test.ts` fails when an edit moves it; re-pin it then.
 */
export const FRAME_VOTE_AUTHOR_SHA256 = "sha256-xvVOIAcjxmObk2TiGuz8yL/JNn8aE5oWkYOqPEwNY84=";

/** The words a vote message may carry: an option's label is the words of its row, cut where the script cuts them. */
const voteWordSchema = z.string().max(VOTE_WORD_MAX);

/** What the vote script tells its host; the host checks each before it acts. */
export const frameVoteMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    infVotes: z.literal(1),
    type: z.literal("questions"),
    questions: z
      .array(
        z.strictObject({
          name: voteWordSchema.min(1),
          many: z.boolean(),
          options: z
            .array(z.strictObject({ value: voteWordSchema.min(1), label: voteWordSchema }))
            .max(VOTE_OPTIONS_MAX),
        }),
      )
      .max(VOTE_QUESTIONS_MAX),
  }),
  z.strictObject({
    infVotes: z.literal(1),
    type: z.literal("press"),
    name: voteWordSchema.min(1),
    value: voteWordSchema.min(1),
  }),
  z.strictObject({
    infVotes: z.literal(1),
    type: z.literal("act"),
    act: z.enum(["unvote", "why", "name"]),
    name: voteWordSchema.min(1),
    part: z
      .strictObject({
        start: z.number().int().nonnegative(),
        kind: z.literal("question"),
        excerpt: voteWordSchema,
      })
      .optional(),
  }),
]);
export type FrameVoteMessage = z.infer<typeof frameVoteMessageSchema>;
export type FrameVoteQuestion = Extract<
  FrameVoteMessage,
  { type: "questions" }
>["questions"][number];

/** One question as the script draws it: whether its split shows, each option's count and words, yours, its line. */
export type FrameVoteQuestionState = {
  shown: boolean;
  counts: Record<string, number>;
  /** Each option's count as words in the reader's language; the script writes the bare number when one is missing. */
  countWords: Record<string, string>;
  mine: string[];
  line: string;
  acts: { act: "unvote" | "why" | "name"; label: string }[];
};

/** What the host tells the vote script: every question's state, and whether pressing may vote. */
export type FrameVoteState = {
  infVotes: 1;
  type: "state";
  readOnly: boolean;
  closed: boolean;
  questions: Record<string, FrameVoteQuestionState>;
  /** The host's engine keeps stale accessibility names, so the author form rebuilds each row it drew (`AUTHOR_REBUILD`). */
  rebuildAccessibility?: true;
};
