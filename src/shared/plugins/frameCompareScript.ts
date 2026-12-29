/**
 * Trusted bridge code for a Before and After pair of pictures
 * (docs/card-authoring.md, "Before and After pictures"), spliced into
 * `FRAME_BRIDGE_SCRIPT` (./frameScript.ts) after `FRAME_PICTURE_SCRIPT`, whose
 * `openPicture` it calls.
 *
 * A pair is a row of two pictures in a `table[data-inf-compare]`, which a
 * merge card's saved story writes for each changed view whose states are all
 * still pictures, or a `figure[data-inf-compare]` around exactly two pictures,
 * which any card may write. Once both pictures decode, each pair draws as one
 * picture split by a line: Before at the line's start side, After at its end.
 * The same two `img` elements move into it, Before first, so the picture
 * viewer's order, find in card and a note on the part keep them; a pair
 * whose picture fails to decode stays as written.
 *
 * Each pair's header holds its own Slider and Side by side switch, a group of
 * two radio buttons with no form name, so it is never a card's answer; Side
 * by side lays the two pictures in two columns, as the table did, and every
 * pair opens on Slider. Nothing remembers a pick.
 *
 * The line follows a hovering mouse, trackpad or pen with no press, gliding
 * to the pointer only as it arrives (`--dur-fast`), and stays where it was
 * when the pointer leaves (the plan's Pointer leaves pick, Stays put). A
 * finger drags it sideways; the stage's `touch-action: pan-y` leaves an
 * up-down drag to the card's scroll. A press that moved the line is no
 * click; a still click, tap, Enter or Space opens the viewer on After. The
 * stage is one Tab stop with the slider role: arrows move 10%, Shift arrows
 * 2%, Home shows all After and End all Before.
 *
 * One value moves the line: `--inf-compare-split` on the stage, the share of
 * the width Before shows, read by the Before layer's clip and the line's
 * transform, so a move lays nothing out.
 *
 * The bridge carries no words: the switch's, the slider's spoken value and
 * the hatch's come from the document's `<html>` (`FRAME_COMPARE_WORDS_ATTRIBUTE`
 * in ./bridge.ts, written by ./frameDocument.ts), and the stylesheet draws a
 * shown word from `data-inf-word`, so the body's own text holds none of them.
 */
import { FRAME_COMPARE_MAX_HEIGHT, FRAME_COMPARE_WORDS_ATTRIBUTE } from "./bridge";

/**
 * How the two pictures of a pair are fitted, as source the bridge runs and a
 * test evaluates as written (`frameCompareScript.test.ts`): `compareScale(before,
 * after, room, maxHeight)` takes each picture's natural `{ w, h }`, the width
 * the stage may take and its tallest height, and answers each picture's drawn
 * `{ w, h }` and the stage's `width` and `height`.
 *
 * Both pictures are drawn from the stage's top start corner at one scale, so
 * whatever both show lands in the same place. A pair of the same shape at
 * two pixel counts (a 1x and a 2x screenshot) is drawn at one size instead,
 * since one scale would draw the 2x twice as large. Neither is drawn past the
 * room, the tallest height, or larger than the larger picture's own pixels.
 */
export const FRAME_COMPARE_SCALE = `function compareScale(before, after, room, maxHeight) {
    var shape = after.w / after.h;
    if (Math.abs(before.w / before.h - shape) / shape < 0.01) {
      var w = Math.min(room, Math.max(before.w, after.w), maxHeight * shape);
      var h = w / shape;
      return { before: { w: w, h: h }, after: { w: w, h: h }, width: w, height: h };
    }
    var s = Math.min(room / Math.max(before.w, after.w), maxHeight / Math.max(before.h, after.h), 1);
    var b = { w: before.w * s, h: before.h * s };
    var a = { w: after.w * s, h: after.h * s };
    return { before: b, after: a, width: Math.max(b.w, a.w), height: Math.max(b.h, a.h) };
  }`;

export const FRAME_COMPARE_SCRIPT = `  var COMPARE_MAX_HEIGHT = ${FRAME_COMPARE_MAX_HEIGHT};
  ${FRAME_COMPARE_SCALE}
  function compareWords() {
    var words;
    try { words = JSON.parse(document.documentElement.getAttribute(${JSON.stringify(FRAME_COMPARE_WORDS_ATTRIBUTE)}) || "{}"); } catch (error) { words = {}; }
    return words && typeof words === "object" ? words : {};
  }
  function compareWord(words, name) {
    return typeof words[name] === "string" ? words[name] : "";
  }
  function compareText(element) {
    return element ? (element.textContent || "").replace(/\\s+/g, " ").trim() : "";
  }
  // A pair's own pictures: none in a control or a demo, so a press on the pair is the pair's.
  function comparePictures(holder) {
    if (holder.querySelector("figure[data-inf-demo], video, " + PICTURE_CONTROL)) return null;
    var found = holder.querySelectorAll("img");
    var pictures = [];
    for (var i = 0; i < found.length; i++) if (!found[i].closest("figcaption")) pictures.push(found[i]);
    return pictures;
  }
  // The pairs not yet drawn: each row of two lone pictures in a marked table,
  // and each marked figure of exactly two pictures.
  function comparePairs() {
    var pairs = [];
    var tables = document.querySelectorAll("table[data-inf-compare]:not([data-inf-compare-read])");
    for (var t = 0; t < tables.length; t++) {
      var table = tables[t];
      table.setAttribute("data-inf-compare-read", "");
      var heads = table.tHead ? table.tHead.querySelectorAll("th") : [];
      var caption = table.previousElementSibling && table.previousElementSibling.localName === "p" ? compareText(table.previousElementSibling) : "";
      var rows = [];
      for (var b = 0; b < table.tBodies.length; b++) for (var r = 0; r < table.tBodies[b].rows.length; r++) rows.push(table.tBodies[b].rows[r]);
      var paired = 0;
      for (var i = 0; i < rows.length; i++) {
        var cells = rows[i].cells;
        if (cells.length !== 2) continue;
        var first = comparePictures(cells[0]);
        var second = comparePictures(cells[1]);
        if (!first || !second || first.length !== 1 || second.length !== 1) continue;
        paired++;
        pairs.push({ table: table, row: rows[i], before: first[0], after: second[0], caption: caption,
          labels: [compareText(heads[0]), compareText(heads[1])], rows: rows.length });
      }
      table.setAttribute("data-inf-compare-pairs", String(paired));
    }
    var figures = document.querySelectorAll("figure[data-inf-compare]:not([data-inf-compare-read])");
    for (var f = 0; f < figures.length; f++) {
      var figure = figures[f];
      figure.setAttribute("data-inf-compare-read", "");
      var pictures = comparePictures(figure);
      if (!pictures || pictures.length !== 2 || figure.querySelector("figure[data-inf-compare]")) continue;
      pairs.push({ figure: figure, before: pictures[0], after: pictures[1],
        caption: compareText(figure.querySelector("figcaption")) || figure.getAttribute("aria-label") || "", labels: ["", ""] });
    }
    return pairs;
  }
  function compareMs(name) {
    var raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    var value = parseFloat(raw);
    if (!(value > 0)) return 0;
    return raw.slice(-2) === "ms" ? value : value * 1000;
  }
  function compareElement(name, className) {
    var element = document.createElement(name);
    if (className) element.className = className;
    return element;
  }
  function compareSay(element, word) {
    element.setAttribute("data-inf-word", word);
  }
  // Only a new width changes a pair's scale, and the layout waits a frame: a
  // layout inside the observer's own call changes the block's height, which
  // the browser reports as a loop it could not finish.
  var compareSizes = typeof ResizeObserver === "function" ? new ResizeObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var compare = entries[i].target.infCompare;
      if (compare && compare.width !== entries[i].target.clientWidth) requestAnimationFrame(compare.layout);
    }
  }) : null;
  function drawCompare(pair, words) {
    var before = pair.before, after = pair.after;
    var labels = [pair.labels[0] || compareWord(words, "before"), pair.labels[1] || compareWord(words, "after")];
    var block = compareElement("div", "inf-compare");
    block.infCompare = { width: 0, layout: function () { layout(); } };
    var head = compareElement("div", "inf-compare-head");
    var beforeLabel = compareElement("span");
    beforeLabel.setAttribute("data-inf-compare-label", "before");
    compareSay(beforeLabel, labels[0]);
    var afterLabel = compareElement("span");
    afterLabel.setAttribute("data-inf-compare-label", "after");
    compareSay(afterLabel, labels[1]);
    var modes = compareElement("div", "inf-compare-switch");
    modes.setAttribute("role", "radiogroup");
    modes.setAttribute("aria-label", pair.caption ? compareWord(words, "modes") + ": " + pair.caption : compareWord(words, "modes"));
    var buttons = {};
    ["slider", "side"].forEach(function (mode) {
      var button = compareElement("button");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.setAttribute("data-inf-compare-to", mode);
      compareSay(button, compareWord(words, mode));
      button.setAttribute("aria-label", compareWord(words, mode));
      modes.appendChild(button);
      buttons[mode] = button;
    });
    head.appendChild(beforeLabel);
    head.appendChild(modes);
    head.appendChild(afterLabel);
    var stage = compareElement("div", "inf-compare-stage");
    stage.tabIndex = 0;
    stage.setAttribute("role", "slider");
    stage.setAttribute("aria-valuemin", "0");
    stage.setAttribute("aria-valuemax", "100");
    stage.setAttribute("aria-label", pair.caption ? pair.caption + ": " + compareWord(words, "pair") : compareWord(words, "pair"));
    var layers = { before: compareElement("div", "inf-compare-layer"), after: compareElement("div", "inf-compare-layer") };
    var cells = { before: compareElement("div"), after: compareElement("div") };
    var ends = { before: compareElement("span", "inf-compare-ends"), after: compareElement("span", "inf-compare-ends") };
    ["before", "after"].forEach(function (side, at) {
      layers[side].setAttribute("data-inf-compare-side", side);
      layers[side].setAttribute("data-inf-compare-where", labels[at]);
      cells[side].setAttribute("data-inf-compare-side", side);
      cells[side].setAttribute("data-inf-compare-where", labels[at]);
      ends[side].hidden = true;
      compareSay(ends[side], compareWord(words, side + "Ends"));
      layers[side].appendChild(ends[side]);
      stage.appendChild(layers[side]);
    });
    var line = compareElement("div", "inf-compare-line");
    line.appendChild(compareElement("span", "inf-compare-grip"));
    stage.appendChild(line);
    var side = compareElement("div", "inf-compare-columns");
    side.appendChild(cells.before);
    side.appendChild(cells.after);
    block.appendChild(head);
    block.appendChild(stage);
    block.appendChild(side);

    var mode = "slider";
    var shown = 50, target = 50, glide = null, frame = 0;
    var spoken = -1;
    var value = compareWord(words, "value");
    var percent = null;
    try { percent = new Intl.NumberFormat(document.documentElement.lang || undefined, { style: "percent", maximumFractionDigits: 0 }); } catch (error) { percent = null; }
    function said(share) {
      return percent ? percent.format(share / 100) : share + "%";
    }
    function draw(share, moving) {
      stage.style.setProperty("--inf-compare-split", share + "%");
      var whole = Math.round(share);
      if (whole !== spoken) {
        spoken = whole;
        stage.setAttribute("aria-valuenow", String(whole));
        stage.setAttribute("aria-valuetext", value.split("{before}").join(said(whole)).split("{after}").join(said(100 - whole)));
      }
      // The line's own moves are not the body changing size.
      if (moving) sizeWatch.takeRecords();
    }
    function step(now) {
      frame = 0;
      if (glide) {
        var t = glide.ms > 0 ? Math.min(1, (now - glide.start) / glide.ms) : 1;
        shown = glide.from + (target - glide.from) * (1 - Math.pow(1 - t, 4));
        if (t >= 1) glide = null;
        else frame = requestAnimationFrame(step);
      } else shown = target;
      draw(shown, true);
    }
    function moveTo(share, ms) {
      target = Math.max(0, Math.min(100, share));
      glide = ms > 0 ? { from: shown, start: performance.now(), ms: ms } : null;
      if (!frame) frame = requestAnimationFrame(step);
    }
    function reversed() {
      return getComputedStyle(stage).direction === "rtl";
    }
    // The share of the stage's width Before shows at the pointer: from its start side.
    function shareAt(event) {
      var box = stage.getBoundingClientRect();
      if (!(box.width > 0)) return target;
      var from = reversed() ? box.right - event.clientX : event.clientX - box.left;
      return (from / box.width) * 100;
    }
    function layout() {
      if (mode !== "slider") return;
      var room = block.clientWidth;
      if (!(room > 0)) return;
      block.infCompare.width = room;
      var fit = compareScale({ w: before.naturalWidth, h: before.naturalHeight }, { w: after.naturalWidth, h: after.naturalHeight }, room, COMPARE_MAX_HEIGHT);
      stage.style.width = Math.floor(fit.width) + "px";
      stage.style.height = Math.floor(fit.height) + "px";
      before.style.width = fit.before.w + "px";
      before.style.height = fit.before.h + "px";
      after.style.width = fit.after.w + "px";
      after.style.height = fit.after.h + "px";
      // The words show only where the gap below the shorter picture holds them
      // whole: the stage hides what overflows it, so a thinner gap would cut them.
      [["before", fit.before.h], ["after", fit.after.h]].forEach(function (drawn) {
        var note = ends[drawn[0]];
        note.style.top = Math.round(drawn[1]) + "px";
        note.hidden = false;
        var needs = note.offsetHeight + (parseFloat(getComputedStyle(note).marginTop) || 0);
        note.hidden = !(fit.height - drawn[1] >= needs);
      });
    }
    function show(next) {
      mode = next;
      block.setAttribute("data-inf-compare-mode", mode);
      ["slider", "side"].forEach(function (name) {
        var on = name === mode;
        buttons[name].setAttribute("aria-checked", on ? "true" : "false");
        buttons[name].tabIndex = on ? 0 : -1;
      });
      [["before", before], ["after", after]].forEach(function (pictured) {
        var picture = pictured[1];
        if (mode === "slider") {
          layers[pictured[0]].insertBefore(picture, layers[pictured[0]].firstChild);
          picture.setAttribute("tabindex", "-1");
        } else {
          picture.style.width = "";
          picture.style.height = "";
          cells[pictured[0]].appendChild(picture);
          if (caps.pictures) {
            picture.setAttribute("data-inf-picture", "");
            picture.setAttribute("tabindex", "0");
          } else picture.removeAttribute("tabindex");
        }
      });
      stage.hidden = mode !== "slider";
      side.hidden = mode === "slider";
      layout();
      draw(shown);
    }

    var inside = false, press = null, moved = false;
    function hovers(event) {
      return event.pointerType !== "touch";
    }
    stage.addEventListener("pointerenter", function (event) {
      if (!hovers(event)) return;
      inside = true;
      moveTo(shareAt(event), compareMs("--dur-fast"));
    });
    stage.addEventListener("pointermove", function (event) {
      if (hovers(event)) {
        if (!inside) {
          inside = true;
          moveTo(shareAt(event), compareMs("--dur-fast"));
          return;
        }
        if (!glide) moveTo(shareAt(event), 0);
        else target = Math.max(0, Math.min(100, shareAt(event)));
        if (press && Math.abs(event.clientX - press.x) > 4) moved = true;
        return;
      }
      if (!press || event.pointerId !== press.id) return;
      var across = event.clientX - press.x, along = event.clientY - press.y;
      if (!press.dragging) {
        if (Math.abs(across) < 8 || Math.abs(across) <= Math.abs(along)) return;
        press.dragging = true;
        moved = true;
        try { stage.setPointerCapture(event.pointerId); } catch (error) {}
        moveTo(shareAt(event), compareMs("--dur-fast"));
        return;
      }
      if (!glide) moveTo(shareAt(event), 0);
      else target = Math.max(0, Math.min(100, shareAt(event)));
    });
    stage.addEventListener("pointerdown", function (event) {
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
      moved = false;
    });
    stage.addEventListener("pointerup", function () { press = null; });
    stage.addEventListener("pointercancel", function () { press = null; moved = false; });
    stage.addEventListener("pointerleave", function (event) {
      if (hovers(event)) inside = false;
    });
    // A press that moved the line is no click; a still one opens the viewer on After.
    stage.addEventListener("click", function (event) {
      event.preventDefault();
      if (moved) {
        moved = false;
        return;
      }
      openPicture(after);
    });
    stage.addEventListener("keydown", function (event) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      var by = event.shiftKey ? 2 : 10;
      var toward = reversed() ? -1 : 1;
      if (event.key === "ArrowRight") moveTo(target + by * toward, compareMs("--dur-fast"));
      else if (event.key === "ArrowLeft") moveTo(target - by * toward, compareMs("--dur-fast"));
      else if (event.key === "Home") moveTo(0, compareMs("--dur-fast"));
      else if (event.key === "End") moveTo(100, compareMs("--dur-fast"));
      else if (event.key === "Enter" || event.key === " ") {
        if (!event.repeat) openPicture(after);
      } else return;
      event.preventDefault();
    });
    modes.addEventListener("click", function (event) {
      var button = event.target.closest && event.target.closest("[data-inf-compare-to]");
      if (!button) return;
      event.preventDefault();
      var next = button.getAttribute("data-inf-compare-to");
      if (next !== mode) show(next);
    });
    modes.addEventListener("keydown", function (event) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      var next = mode === "slider" ? "side" : "slider";
      show(next);
      buttons[next].focus();
    });

    if (pair.table) {
      var cell = compareElement("td");
      cell.colSpan = 2;
      cell.setAttribute("data-inf-compare-cell", "");
      for (var c = pair.row.cells.length - 1; c >= 0; c--) pair.row.cells[c].hidden = true;
      cell.appendChild(block);
      pair.row.appendChild(cell);
      var drawn = Number(pair.table.getAttribute("data-inf-compare-drawn") || "0") + 1;
      pair.table.setAttribute("data-inf-compare-drawn", String(drawn));
      // Every row is a pair with its own header: the table's header would only repeat it.
      if (pair.table.tHead && drawn === pair.rows) pair.table.tHead.hidden = true;
    } else {
      var caption = pair.figure.querySelector(":scope > figcaption");
      pair.figure.insertBefore(block, caption && caption === pair.figure.firstElementChild ? caption.nextSibling : caption);
    }

    if (compareSizes) compareSizes.observe(block);
    show("slider");
  }
  function drawCompares() {
    // A pair is read once, so it waits for the whole body: mid-parse, a figure may
    // hold only its first picture and a table only its first rows.
    if (!document.body || document.readyState === "loading") return;
    var pairs = comparePairs();
    if (!pairs.length) return;
    var words = compareWords();
    pairs.forEach(function (pair) {
      Promise.all([pair.before.decode(), pair.after.decode()]).then(function () {
        if (pair.before.isConnected && pair.after.isConnected && pair.before.naturalWidth > 0 && pair.after.naturalWidth > 0) drawCompare(pair, words);
      }, function () {});
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", drawCompares, { once: true });
  else drawCompares();
  new MutationObserver(drawCompares).observe(document.documentElement, { childList: true, subtree: true });
`;
