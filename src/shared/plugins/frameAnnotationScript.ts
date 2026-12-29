import { BODY_PART_START } from "../cardNotes";

/** Trusted bridge code: targets and offsets only. Comments never enter this document. */
export const FRAME_ANNOTATION_SCRIPT = `
  var annotation = { enabled: false, mode: false, index: -1, current: null, queued: [], offered: false };
  var annotationControl = 'a,button,input,select,textarea,summary,label,[role=button],[contenteditable],[data-inf-action],[data-inf-draft]';
  function annotationParts() { return Array.from(document.querySelectorAll('[data-inf-target]')).filter(function(el) { return el.getClientRects().length && !el.matches(annotationControl); }); }
  // Selected words are read, never pressed: words in a link (a task key's two parts among them), a button,
  // a toggle's summary or an option's label belong to the part around them, while a press there keeps its
  // own action. Only a field the person types in keeps its words to itself.
  var annotationWordsControl = 'input,select,textarea,[contenteditable]';
  function annotationPart(node, words) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || el.closest(words ? annotationWordsControl : annotationControl)) return null;
    return el.closest('[data-inf-target]');
  }
  // Selected words always have a part, since a phone's menu offers Annotate on any: the part around them, else
  // the block the host marked outside every part, else the body itself (cardNoteParts, cardParts.ts).
  function annotationWordsPart(node) {
    var el = node.parentElement;
    if (!el || el.closest(annotationWordsControl)) return null;
    return el.closest('[data-inf-target],[data-inf-words]') || document.body;
  }
  function annotationAt(start) {
    if (start === ${BODY_PART_START}) return document.body;
    var found = document.querySelectorAll('[data-inf-target="' + start + '"],[data-inf-words="' + start + '"]');
    return found.length === 1 ? found[0] : null;
  }
  function annotationStart(el) {
    var start = el.getAttribute('data-inf-target') || el.getAttribute('data-inf-words');
    return start === null ? ${BODY_PART_START} : Number(start);
  }
  // A part's text nodes as the host counts them (partTexts, cardNoteWhere.ts): no script's or style's, and the
  // body's from its first words, since the served document opens its body with a line break the host never saw.
  function annotationTexts(el) {
    var walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), node, texts = [];
    while ((node = walk.nextNode())) {
      if (/^(script|style)$/i.test(node.parentNode.nodeName)) continue;
      if (el === document.body && !texts.length && !node.data.trim()) continue;
      texts.push(node);
    }
    return texts;
  }
  // The pieces of text a range holds, each with the characters it takes.
  function annotationPieces(range) {
    var root = range.commonAncestorContainer;
    return annotationTexts(root.nodeType === 1 ? root : root.parentElement).filter(function(node) { return range.intersectsNode(node); }).map(function(node) {
      return { node: node, from: node === range.startContainer ? range.startOffset : 0, to: node === range.endContainer ? range.endOffset : node.length };
    }).filter(function(piece) { return piece.to > piece.from; });
  }
  function annotationOffset(el, node, offset) {
    var texts = annotationTexts(el), before = 0;
    for (var i = 0; i < texts.length && texts[i] !== node; i++) before += texts[i].length;
    return before + offset;
  }
  function annotationBoundary(el, offset) {
    var texts = annotationTexts(el), remaining = offset;
    for (var i = 0; i < texts.length; i++) {
      if (remaining <= texts[i].length) return {node:texts[i],offset:remaining};
      remaining -= texts[i].length;
    }
    return null;
  }
  function annotationRange(el, span) {
    var last = span.endPart === undefined ? el : annotationAt(span.endPart);
    if (!last) return null;
    var start = annotationBoundary(el,span.start), end = annotationBoundary(last,span.end);
    if (!start || !end) return null;
    var range = document.createRange();range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);
    return range.collapsed ? null : range;
  }
  function paintAnnotations() {
    document.querySelectorAll('[data-inf-point-lit],[data-inf-point-queued]').forEach(function(el) { el.removeAttribute('data-inf-point-lit'); el.removeAttribute('data-inf-point-queued'); });
    var ranges = [], queued = [];
    function paint(note, pending) {
      var el = annotationAt(note.start);
      if (!el) return;
      if (note.span) { var range = annotationRange(el, note.span); if (range) (pending ? queued : ranges).push(range); }
      else el.setAttribute(pending ? 'data-inf-point-queued' : 'data-inf-point-lit', '');
    }
    annotation.queued.forEach(function(note) { paint(note, true); });
    if (annotation.current) paint(annotation.current, false);
    if (globalThis.CSS && CSS.highlights) {
      CSS.highlights.set('inf-point', new Highlight(...ranges));
      CSS.highlights.set('inf-point-queued', new Highlight(...queued));
    }
  }
  // A row's own text runs its cells' words together ("Browser testsLinuxFailed"), so a whole row reads each
  // cell's words apart; the host reads a row's words the same way to find the note's place (cardNoteWhere.ts).
  function annotationWords(el) {
    if (el.tagName !== 'TR') return el.textContent;
    return Array.from(el.cells, function(cell) { return cell.textContent.replace(/\\s+/g, ' ').trim(); }).filter(Boolean).join(' \\u00b7 ');
  }
  // keys: picked by keys in visual mode, so the host gives focus back to the words after Queue.
  function pickAnnotation(el, span, focusComment, keys) {
    if (!el) return;
    var range = span ? annotationRange(el, span) : null;
    if (span && !range) return;
    var rect = (range || el).getBoundingClientRect();
    var text = range ? annotationPieces(range).map(function(piece) { return piece.node.data.slice(piece.from, piece.to); }).join('') : annotationWords(el) || el.getAttribute('alt') || el.getAttribute('aria-label') || 'Picture';
    var note = { start: annotationStart(el), kind: span ? 'text' : ({P:'paragraph',PRE:'code',BLOCKQUOTE:'quote',LI:'list item',DT:'list item',DD:'list item',TR:'table row',FIGURE:'figure',IMG:'picture',PICTURE:'picture',SVG:'drawing',CANVAS:'drawing',FIELDSET:'question',LABEL:'question',H1:'heading',H2:'heading',H3:'heading',H4:'heading',H5:'heading',H6:'heading'})[el.tagName] || 'question', excerpt: text.slice(0,240) };
    if (span) note.span = span;
    annotation.current = note; paintAnnotations();
    post({ type: 'annotate', document: documentId, target: note, focus: focusComment !== false, keys: keys === true, box: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } });
  }
  document.addEventListener('pointermove', function(event) {
    // A picked part stays lit while its note editor is open; a click on another part still picks it.
    if (!annotation.enabled || !annotation.mode || annotation.current?.kind || window.getSelection()?.toString()) return;
    var el = annotationPart(event.target);
    annotation.current = el ? { start: Number(el.getAttribute('data-inf-target')) } : null;
    paintAnnotations();
  });
  // A click on a queued note's mark, with Point at off, opens that note; controls keep their own click.
  function queuedMark(event) {
    if (event.target.closest?.(annotationControl)) return null;
    for (var i = 0; i < annotation.queued.length; i++) {
      var note = annotation.queued[i], el = annotationAt(note.start);
      var range = el && note.span ? annotationRange(el, note.span) : null;
      if (range && Array.from(range.getClientRects()).some(function(r) { return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom; })) return { el: el, span: note.span };
    }
    var part = annotationPart(event.target);
    return part && annotation.queued.some(function(note) { return !note.span && note.start === Number(part.getAttribute('data-inf-target')); }) ? { el: part } : null;
  }
  document.addEventListener('click', function(event) {
    if (!annotation.enabled || event.metaKey || event.ctrlKey) return;
    if (window.getSelection()?.toString()) return;
    if (!annotation.mode) {
      var mark = queuedMark(event);
      if (mark) { event.preventDefault(); event.stopImmediatePropagation(); pickAnnotation(mark.el, mark.span, true); }
      return;
    }
    var el = annotationPart(event.target);
    if (!el) return;
    event.preventDefault(); event.stopImmediatePropagation(); pickAnnotation(el);
  }, true);
  function selectedAnnotation(focusComment, keys) {
    if (!annotation.enabled) return false;
    var selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
    // The note runs from the first word to the last: three presses on a paragraph end the selection in the next
    // block without taking a word of it, and Select all starts and ends on the body rather than in its words.
    var pieces = annotationPieces(selection.getRangeAt(0)).filter(function(piece) { return piece.node.data.slice(piece.from, piece.to).trim() && annotationWordsPart(piece.node); });
    if (!pieces.length) return false;
    var first = pieces[0], end = pieces[pieces.length - 1];
    var el = annotationWordsPart(first.node), last = annotationWordsPart(end.node);
    // An end inside the other's block is counted in that block, since the host reads a start's block to its foot.
    if (el.contains(last)) last = el; else if (last.contains(el)) el = last;
    var span = {start:annotationOffset(el, first.node, first.from),end:annotationOffset(last, end.node, end.to)};
    if (last !== el) span.endPart = annotationStart(last);
    annotation.offered = focusComment !== true;
    pickAnnotation(el, span, focusComment === true, keys);
    return true;
  }
  document.addEventListener('pointerup', function() { selectedAnnotation(); });
  document.addEventListener('keyup', function(event) { if (event.shiftKey) selectedAnnotation(); });
  // A press in the card closes the host's note editor and its Copy and Annotate offer, keeping the note's words.
  document.addEventListener('pointerdown', function(event) { if (event.isTrusted && annotation.enabled) post({ type: 'pointer-down', document: documentId }); }, true);
  // The host's Copy and Annotate offer leaves with the selection it was offered for.
  document.addEventListener('selectionchange', function() {
    if (annotation.offered && window.getSelection()?.isCollapsed !== false) { annotation.offered = false; post({ type: 'selection-cleared', document: documentId }); }
  });
  document.addEventListener('keydown', function(event) {
    if (annotation.enabled && window.getSelection()?.toString() && !event.target.closest?.(annotationControl) && (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) && selectedAnnotation(true)) {
      event.preventDefault(); event.stopImmediatePropagation();
      return;
    }
    if (!annotation.enabled || !annotation.mode || event.target.closest?.(annotationControl)) return;
    var parts = annotationParts();
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault(); event.stopImmediatePropagation();
      annotation.index = Math.max(0, Math.min(parts.length - 1, annotation.index + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1)));
      var el = parts[annotation.index];
      if (el) { annotation.current = {start:Number(el.getAttribute('data-inf-target'))}; paintAnnotations(); el.scrollIntoView({block:'nearest'}); }
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopImmediatePropagation(); pickAnnotation(parts[annotation.index] || parts[0]);
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation(); annotation.mode = false; annotation.current = null; paintAnnotations(); post({type:'point-exit',document:documentId});
    }
  }, true);
  // A lit part is a rounded tint reaching 4 px past its words on every side, inside the body's 4 px inset (the
  // card's own padding, here given to its top and foot too), so no edge cuts it and lighting moves no text; a queued
  // part's 2 px bar sits in that inset where its line starts, so it mirrors in a right-to-left language; a box-shadow
  // has no logical side, so a queued picture's bar flips by :dir(rtl). A shadow takes its box's corners less its
  // spread, so the picture's bar, spread in by --radius-s, keeps square ends on a rounded thumbnail and stops that far
  // short of each corner. The Mac and the phone draw both alike (INF-3746).
  // A queued row's bar sits on its first cell: Chromium lays out a positioned ::before on a tr as one more cell
  // at the row's start, which pushed the row's own cells a column to the right (#1099).
  var annotationStyle = document.createElement('style');
  annotationStyle.textContent = 'body:has([data-inf-target]){padding-block:var(--space-1)}[data-inf-point-lit]{background:var(--accent-dim)!important;border-radius:var(--radius-xs);box-shadow:0 0 0 3px var(--accent-dim),0 0 0 4px var(--line-2)}[data-inf-point-queued]:not(tr),tr[data-inf-point-queued]>:first-child{position:relative}[data-inf-point-queued]:not(tr)::before,tr[data-inf-point-queued]>:first-child::before{content:"";position:absolute;inset-inline-start:calc(-1 * var(--space-1));top:2px;bottom:2px;width:2px;background:var(--accent);pointer-events:none}img[data-inf-point-queued]{box-shadow:calc(-2px - var(--radius-s)) 0 0 calc(-1 * var(--radius-s)) var(--accent)}img[data-inf-point-queued]:dir(rtl){box-shadow:calc(2px + var(--radius-s)) 0 0 calc(-1 * var(--radius-s)) var(--accent)}::highlight(inf-point),::highlight(inf-point-reveal){background:var(--accent-dim);text-decoration:underline;text-decoration-color:var(--accent)}::highlight(inf-point-queued){text-decoration:underline;text-decoration-color:var(--accent);text-decoration-thickness:2px}';
  document.head.appendChild(annotationStyle);
`;
