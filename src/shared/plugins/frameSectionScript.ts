import { SECTION_KEY_CHARS, SECTION_NAMED_BY, SECTION_SILENT_TAGS } from "../cardSectionName";

/**
 * Trusted bridge code for bringing a section of the shown card into view, for
 * a call's voice or Go to a section (docs/live-voice/sections.md). On
 * `find-section` the host names one the way `cardSections` reads a body: its
 * kind, its name without spaces, and which of how many of that kind and name
 * it is. The bridge reads the page's own sections by the same rules, opens
 * the section and every closed fold holding it, and answers with where it
 * sits and which of the newest `find-read`'s words stand in it. A page that
 * holds another number of that kind and name than the host counted answers
 * without a place and opens nothing: the host's section is no longer drawn
 * as it read it.
 */
export const FRAME_SECTION_SCRIPT = `
  var SECTION_SILENT = ${JSON.stringify(SECTION_SILENT_TAGS)};
  var SECTION_NAMED = ${JSON.stringify(SECTION_NAMED_BY)};
  function sectionSilent(element) {
    return SECTION_SILENT.indexOf(element.localName) >= 0 || element.hasAttribute("hidden");
  }
  function sectionWords(node) {
    if (node.nodeType === 3) return node.data;
    if (node.nodeType !== 1 || sectionSilent(node)) return "";
    var words = "";
    for (var at = node.firstChild; at; at = at.nextSibling) words += sectionWords(at);
    return words;
  }
  function sectionKeyOf(words) { return words.replace(/\\s+/gu, "").slice(0, ${SECTION_KEY_CHARS}); }
  // outer: the section the element stands in, or null; name: the child naming the element, whose headings are that name.
  function pageSections(element, outer, into, name) {
    for (var at = element.firstElementChild; at; at = at.nextElementSibling) {
      if (at === name || sectionSilent(at)) continue;
      if (/^h[1-6]$/.test(at.localName)) {
        var title = sectionKeyOf(sectionWords(at));
        if (title) into.push({ kind: "heading", key: title, element: at, outer: outer });
        continue;
      }
      var holder = Object.prototype.hasOwnProperty.call(SECTION_NAMED, at.localName) ? SECTION_NAMED[at.localName] : null;
      var named = null, held = outer;
      if (holder) {
        for (var child = at.firstElementChild; child && !named; child = child.nextElementSibling) if (child.localName === holder.by) named = child;
        var key = named ? sectionKeyOf(sectionWords(named)) : "";
        if (!key && at.localName === "figure") key = sectionKeyOf(at.getAttribute("aria-label") || "");
        if (key) { held = { kind: holder.kind, key: key, element: at, outer: outer }; into.push(held); }
      }
      pageSections(at, held, into, named);
    }
    return into;
  }
  // The section's words among the last read's, as offsets into them: all an element holds, or
  // from a heading to the next one as high in the same section, or that section's end.
  function sectionSpan(section, all) {
    var stop = null, level = section.element.localName;
    if (section.kind === "heading") {
      for (var i = all.indexOf(section) + 1; i < all.length && !stop; i++)
        if (all[i].kind === "heading" && all[i].outer === section.outer && all[i].element.localName <= level) stop = all[i].element;
    }
    var start = -1, end = -1;
    finding.nodes.forEach(function (node, n) {
      if (section.kind !== "heading") { if (!section.element.contains(node)) return; }
      else {
        if (!section.element.contains(node) && !(section.element.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
        if (section.outer && !section.outer.element.contains(node)) return;
        if (stop && (stop.contains(node) || stop.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
      }
      if (start < 0) start = finding.starts[n];
      end = finding.starts[n] + node.data.length;
    });
    return start < 0 ? null : { start: start, end: end };
  }
  function findSection(data) {
    var all = document.body ? pageSections(document.body, null, [], null) : [];
    var same = all.filter(function (section) { return section.kind === data.kind && section.key === data.key; });
    var section = same.length === data.of ? same[data.nth - 1] : null;
    if (!section) { post({ type: "section-found", seq: data.seq }); return; }
    // An opening fold's words slide into place (reveals.css), and no script sees that transition: these
    // open with none, so the box answered is where the section rests, and the host scrolls there.
    var opened = [];
    for (var at = section.element; at; at = at.parentElement) if (at.tagName === "DETAILS" && !at.open) {
      opened.push({ fold: at, styled: at.hasAttribute("style"), was: at.style.getPropertyValue("--dur-fast") });
      at.style.setProperty("--dur-fast", "0ms");
      at.open = true;
    }
    resize();
    requestAnimationFrame(function () {
      var element = section.element, drawn = element.isConnected && element.getClientRects().length > 0;
      opened.forEach(function (one) {
        one.fold.style.setProperty("--dur-fast", one.was);
        if (!one.styled) one.fold.removeAttribute("style");
      });
      // A section the page's own styles hide moves nothing, so its folds go back as they were.
      if (!drawn) {
        opened.forEach(function (one) { one.fold.open = false; });
        resize();
        post({ type: "section-found", seq: data.seq });
        return;
      }
      var rect = element.getBoundingClientRect();
      var span = data.read === finding.seq ? sectionSpan(section, all) : null;
      post({
        type: "section-found", seq: data.seq,
        top: Math.max(0, rect.top + window.scrollY), height: Math.max(0, rect.height),
        start: span ? span.start : undefined, end: span ? span.end : undefined
      });
    });
  }
`;
