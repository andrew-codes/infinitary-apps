import { ON_SCREEN_HINT, ON_SCREEN_PATTERNS } from "../privateDetails";
import { FRAME_PRIVATE_ATTRIBUTE } from "./bridge";

const PATTERNS = JSON.stringify(
  ON_SCREEN_PATTERNS.map(({ kind, pattern, runs }) =>
    runs
      ? [kind, pattern.source, pattern.flags, runs.starts.source, runs.reach.source]
      : [kind, pattern.source, pattern.flags],
  ),
);

/**
 * `onScreenDetails` as a page's own script, which cannot import it: the same details for every text, held to it by
 * `privateDetails.test.ts`. A pattern sent with its run's `starts` and `reach` is read run by run, as `findRuns` reads
 * it.
 */
export const FRAME_PRIVATE_FINDER = `
  var PRIVATE_PATTERNS = ${PATTERNS}.map(function (each) {
    return { kind: each[0], pattern: new RegExp(each[1], each[2]), starts: each[3] ? new RegExp(each[3], "gu") : null, reach: each[4] ? new RegExp(each[4], "uy") : null };
  });
  var PRIVATE_HINT = new RegExp(${JSON.stringify(ON_SCREEN_HINT.source)});
  function privateRuns(text, each, all) {
    var next = 0;
    while (next <= text.length) {
      each.starts.lastIndex = next;
      var start = each.starts.exec(text);
      if (!start) return;
      each.pattern.lastIndex = start.index;
      var match = each.pattern.exec(text);
      if (match) { all.push({ kind: each.kind, start: start.index, end: start.index + match[0].length }); next = start.index + match[0].length; continue; }
      each.reach.lastIndex = start.index;
      var reach = each.reach.exec(text);
      next = start.index + Math.max(1, reach ? reach[0].length : 0);
    }
  }
  function privateDetails(text) {
    if (!PRIVATE_HINT.test(text)) return [];
    var all = [];
    PRIVATE_PATTERNS.forEach(function (each) {
      if (each.starts) { privateRuns(text, each, all); return; }
      each.pattern.lastIndex = 0;
      var match;
      while ((match = each.pattern.exec(text))) {
        if (!match[0]) { each.pattern.lastIndex++; continue; }
        all.push({ kind: each.kind, start: match.index, end: match.index + match[0].length });
      }
    });
    all.sort(function (a, b) { return a.start - b.start; });
    var joined = [];
    all.forEach(function (found) {
      var last = joined[joined.length - 1];
      var length = found.end - found.start;
      if (!last || found.start >= last.end) { found.longest = length; joined.push(found); return; }
      last.end = Math.max(last.end, found.end);
      if (length > last.longest) { last.kind = found.kind; last.longest = length; }
    });
    return joined.map(function (found) { return { kind: found.kind, start: found.start, end: found.end, text: text.slice(found.start, found.end) }; });
  }
`;

/**
 * Trusted bridge code that hides personal details in a card's page or a
 * panel (docs/private-details.md), as the window hides its own
 * (`privateOnScreen.ts`): every email, network address and key the page
 * draws sits under a bar, a CSS Custom Highlight over the words, so copying,
 * selecting and assistive technology keep them. It reads the same patterns
 * as the window (`ON_SCREEN_PATTERNS`) and finds the same details in them
 * (`FRAME_PRIVATE_FINDER`).
 *
 * A desktop window's page is born hiding (`FRAME_PRIVATE_ATTRIBUTE`), from
 * its first words, before the host has said anything, and the host's `theme`
 * message carries the window's choice (`private`): whether to hide, and the
 * words pointing at a bar or focusing a control says. A page born without
 * the attribute, a shared card's public page or a phone's, hides nothing
 * until a host says to. A change to the page is read in the observer's callback, before the
 * next frame is drawn, so no frame shows a detail that just arrived.
 *
 * Pointing at a bar shows a label saying what it hides; a click shows those
 * words, and so does Enter on a control holding them. Esc, while one shown is
 * still drawn here, in the window or another page (`FramePrivacy.shown`),
 * hides every one shown again everywhere (`private-shown` and `private-hide`
 * tell the window). A field holding a detail draws dots until it has the
 * focus.
 */
export const FRAME_PRIVATE_SCRIPT = `
  var privacy = { on: document.documentElement.hasAttribute("${FRAME_PRIVATE_ATTRIBUTE}"), words: null, found: new Map(), revealed: new Set(), showing: false, elsewhere: false, hidden: null, figures: new Set(), label: null, pointing: null, queued: false, x: 0, y: 0, pressed: null };
${FRAME_PRIVATE_FINDER}
  // Never read: code, and parts a person types in; text fields draw dots (PRIVATE_FIELDS), a list box and an editable region draw neither (docs/private-details.md). A secret of the task record has a bar of its own (record.frame.js).
  var PRIVATE_SKIP = "script,style,noscript,template,textarea,input,select,[contenteditable],[data-inf-secret]";
  var PRIVATE_FIELDS = "textarea,input:not([type]),input[type=text],input[type=email],input[type=search],input[type=url]";
  function privateReadNode(node, checked) {
    var parent = node.parentElement;
    if (!parent || (!checked && parent.closest(PRIVATE_SKIP))) { privacy.found.delete(node); return; }
    var details = privateDetails(node.data);
    if (!details.length) { privacy.found.delete(node); return; }
    privacy.found.set(node, details.map(function (detail) {
      var range = document.createRange();
      range.setStart(node, detail.start);
      range.setEnd(node, detail.end);
      detail.node = node;
      detail.range = range;
      return detail;
    }));
  }
  function privateMarkField(field) {
    var dotted = privacy.on && field !== document.activeElement && privateDetails(field.value || "").length > 0;
    if (field.hasAttribute("data-inf-private-field") !== dotted) field.toggleAttribute("data-inf-private-field", dotted);
  }
  function privateMarkFields(root) {
    if (!root.querySelectorAll) return;
    if (root.matches && root.matches(PRIVATE_FIELDS)) privateMarkField(root);
    root.querySelectorAll(PRIVATE_FIELDS).forEach(privateMarkField);
  }
  function privateReadTree(root) {
    if (root.nodeType === 3) { privateReadNode(root, false); return; }
    if (root.nodeType !== 1 || !root.isConnected) return;
    if (root.closest(PRIVATE_SKIP)) { privateMarkFields(root); return; }
    var walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        return node.nodeType === 1 ? (node.matches(PRIVATE_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT;
      },
    });
    var node;
    while ((node = walk.nextNode())) privateReadNode(node, true);
    privateMarkFields(root);
  }
  // The window hears whether this page draws a shown detail, so its Esc hides this page's too (privateOnScreen.ts).
  function privateShowing(showing) {
    if (showing === privacy.showing) return;
    privacy.showing = showing;
    privateMarkShown();
    post({ type: "private-shown", shown: showing });
  }
  // The root says whether Esc here would hide a shown detail, as a reader outside the page can see.
  function privateMarkShown() {
    document.documentElement.toggleAttribute("data-inf-private-shown", privacy.showing || privacy.elsewhere);
  }
  // A figure's text draws its fill whatever a highlight's color says, so the bar alone leaves its words readable: a
  // figure's text element (a <text> or its <tspan>) holding a hidden detail draws no words while its bar covers the detail.
  function privateMarkFigures(lines) {
    privacy.figures.forEach(function (line) { if (!lines.has(line)) line.removeAttribute("data-inf-private-figure"); });
    lines.forEach(function (line) { if (!line.hasAttribute("data-inf-private-figure")) line.setAttribute("data-inf-private-figure", ""); });
    privacy.figures = lines;
  }
  function privatePaint() {
    if (!globalThis.CSS || !CSS.highlights) return;
    if (!privacy.on) { CSS.highlights.delete("inf-private"); privateMarkFigures(new Set()); privateShowing(false); return; }
    var bars = new Highlight();
    var lines = new Set();
    var showing = false;
    privacy.found.forEach(function (details, node) {
      if (!node.isConnected) { privacy.found.delete(node); return; }
      details.forEach(function (detail) {
        if (privacy.revealed.has(detail.text)) { showing = true; return; }
        bars.add(detail.range);
        var line = node.parentElement;
        if (line instanceof SVGElement && line.closest("text")) lines.add(line);
      });
    });
    // Above Find's own highlights, whose current match would otherwise draw the words in its color.
    bars.priority = 2;
    CSS.highlights.set("inf-private", bars);
    privateMarkFigures(lines);
    privateShowing(showing);
  }
  // A composite widget keeps the focus on itself and lights one row (aria-activedescendant): that row is the control.
  function privateControl(element) {
    if (!element || element === document.body || element === document.documentElement || element.matches(PRIVATE_SKIP)) return null;
    var lit = element.getAttribute("aria-activedescendant");
    return lit ? document.getElementById(lit) : element;
  }
  function privateChanged(records) {
    if (!privacy.on) return;
    var touched = false;
    records.forEach(function (record) {
      if (record.type === "characterData") { if (record.target.nodeType === 3) privateReadNode(record.target, false); touched = true; }
      else if (record.type === "attributes") privateMarkFields(record.target);
      else {
        record.addedNodes.forEach(privateReadTree);
        if (record.addedNodes.length || record.removedNodes.length) touched = true;
      }
    });
    if (touched) privatePaint();
  }
  function privateAt(x, y) {
    if (!privacy.on || !privacy.found.size) return null;
    var node = null, offset = 0;
    var position = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
    if (position) { node = position.offsetNode; offset = position.offset; }
    else if (document.caretRangeFromPoint) { var caret = document.caretRangeFromPoint(x, y); if (caret) { node = caret.startContainer; offset = caret.startOffset; } }
    var details = node && privacy.found.get(node);
    if (!details) return null;
    for (var i = 0; i < details.length; i++) {
      var detail = details[i];
      if (privacy.revealed.has(detail.text) || offset < detail.start || offset > detail.end) continue;
      var boxes = detail.range.getClientRects();
      for (var j = 0; j < boxes.length; j++) {
        var box = boxes[j];
        if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return { detail: detail, box: box };
      }
    }
    return null;
  }
  function privateLabel(words, box) {
    if (!privacy.label || !privacy.label.isConnected) {
      var label = document.createElement("div");
      label.setAttribute("data-inf-private-label", "");
      label.setAttribute("aria-hidden", "true");
      label.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;padding:2px 8px;border-radius:var(--radius-s);border:1px solid var(--line-2);background:var(--bg-3);color:var(--fg-1);font-family:var(--font-ui);font-size:var(--text-sm);line-height:1.4;max-width:360px;white-space:normal";
      (document.body || document.documentElement).appendChild(label);
      privacy.label = label;
    }
    privacy.label.textContent = words;
    privacy.label.hidden = false;
    var height = privacy.label.offsetHeight, width = privacy.label.offsetWidth;
    var top = box.top - height - 6;
    if (top < 8) top = box.bottom + 6;
    var left = Math.max(8, Math.min(box.left + box.width / 2 - width / 2, innerWidth - width - 8));
    privacy.label.style.top = top + "px";
    privacy.label.style.left = left + "px";
  }
  function privateUnlabel() { if (privacy.label) privacy.label.hidden = true; }
  function privatePoint(hit) {
    var detail = hit ? hit.detail : null;
    if (detail === privacy.pointing) return;
    privacy.pointing = detail;
    document.documentElement.toggleAttribute("data-inf-private-pointing", !!detail);
    if (!detail || !privacy.words) { privateUnlabel(); return; }
    privateLabel(privacy.words.point[detail.kind], hit.box);
  }
  function privateReveal(words) {
    words.forEach(function (each) { privacy.revealed.add(each); });
    privatePoint(null);
    privatePaint();
  }
  function privateInside(element) {
    var inside = [];
    privacy.found.forEach(function (details, node) {
      if (node.isConnected && element.contains(node)) details.forEach(function (detail) { if (!privacy.revealed.has(detail.text)) inside.push(detail); });
    });
    return inside;
  }
  function privateSet(state) {
    if (!state || typeof state !== "object") return;
    if (state.words && state.words.point && state.words.focus) privacy.words = state.words;
    privacy.elsewhere = state.shown === true;
    privateMarkShown();
    // The window's count moves when its Esc hid every shown detail, this page's included.
    if (typeof state.hidden === "number" && state.hidden !== privacy.hidden) {
      var hid = privacy.hidden !== null;
      privacy.hidden = state.hidden;
      if (hid && privacy.revealed.size) { privacy.revealed.clear(); privatePaint(); }
    }
    var on = state.hide !== false;
    if (on === privacy.on) return;
    privacy.on = on;
    privacy.revealed.clear();
    privacy.found.clear();
    if (on) privateReadTree(document.documentElement);
    privatePoint(null);
    privatePaint();
    privateMarkFields(document.documentElement);
  }
  new MutationObserver(privateChanged).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["value"] });
  if (privacy.on) privateReadTree(document.documentElement);
  privatePaint();
  document.addEventListener("pointermove", function (event) {
    if (event.pointerType !== "mouse") return;
    privacy.x = event.clientX; privacy.y = event.clientY;
    if (privacy.queued || (!privacy.pointing && !privacy.found.size)) return;
    privacy.queued = true;
    requestAnimationFrame(function () { privacy.queued = false; privatePoint(privateAt(privacy.x, privacy.y)); });
  }, { passive: true });
  document.addEventListener("pointerdown", privateUnlabel, true);
  // Read at the press and its release, as the window reads its own (privateOnScreen.ts): the page may move before the click.
  window.addEventListener("pointerdown", function (event) { privacy.pressed = privateAt(event.clientX, event.clientY); }, true);
  window.addEventListener("pointerup", function (event) {
    var hit = privateAt(event.clientX, event.clientY);
    if (!hit || !privacy.pressed || hit.detail.text !== privacy.pressed.detail.text) privacy.pressed = null;
  }, true);
  window.addEventListener("click", function (event) {
    var hit = event.detail > 0 ? privacy.pressed : privateAt(event.clientX, event.clientY);
    if (!hit) return;
    // The press shows the words and does nothing else.
    event.preventDefault();
    event.stopImmediatePropagation();
    privateReveal([hit.detail.text]);
  }, true);
  window.addEventListener("keydown", function (event) {
    // Secrets wait for their own press whatever the switch says, so Esc tells the window while details show too. A
    // page no window sent its privacy to, such as a shared one, has none to tell.
    if (event.isComposing || (!privacy.on && privacy.hidden === null)) return;
    if (event.key === "Escape") {
      // Every Esc hides every shown detail, in this page and through the window in every page; Esc is taken only while
      // a shown detail is still drawn, and otherwise goes on.
      var showing = privacy.showing || privacy.elsewhere;
      privacy.revealed.clear();
      privatePaint();
      post({ type: "private-hide" });
      if (!showing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!privacy.on || event.key !== "Enter" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    var control = privateControl(document.activeElement);
    if (!control) return;
    var inside = privateInside(control);
    if (!inside.length) return;
    // Enter shows the words a control holds before it acts, as a click on them does.
    event.preventDefault();
    event.stopImmediatePropagation();
    privateUnlabel();
    privateReveal(inside.map(function (detail) { return detail.text; }));
  }, true);
  document.addEventListener("focusin", function (event) {
    var target = event.target;
    if (!target || target.nodeType !== 1) return;
    if (target.matches(PRIVATE_FIELDS)) { privateMarkField(target); return; }
    if (!target.matches(":focus-visible") || !privacy.words) return;
    var control = privateControl(target);
    if (!control) return;
    var inside = privateInside(control);
    if (inside.length) privateLabel(privacy.words.focus[inside[0].kind], target.getBoundingClientRect());
  }, true);
  document.addEventListener("focusout", function (event) {
    var target = event.target;
    privateUnlabel();
    if (target && target.nodeType === 1 && target.matches(PRIVATE_FIELDS)) queueMicrotask(function () { privateMarkField(target); });
  }, true);
  document.addEventListener("input", function (event) {
    var target = event.target;
    if (target && target.nodeType === 1 && target.matches(PRIVATE_FIELDS)) privateMarkField(target);
  }, true);
  var privateStyle = document.createElement("style");
  privateStyle.textContent = "::highlight(inf-private){background-color:var(--fg-3);color:transparent;-webkit-text-fill-color:transparent;text-shadow:none}[data-inf-private-field]{-webkit-text-security:disc}[data-inf-private-figure]{fill:transparent!important;stroke:transparent!important}:root[data-inf-private-pointing],:root[data-inf-private-pointing] *{cursor:pointer}";
  document.head.appendChild(privateStyle);
`;
