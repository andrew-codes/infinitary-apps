/**
 * A press in the card counts for what it went down on (docs/card-links.md, "A press while others vote and write"): one
 * script that runs in the card's frame beside the vote drawing (`FRAME_VOTE_SCRIPT`). The page narrows or moves the
 * frame and has the votes drawn again whenever other people write and vote, a press under way included, and a browser
 * then clicks only what holds both ends of the press, or nothing. So a press let go where its option, chart mark or
 * line button stood, with that control moved or drawn again since, clicks the control itself, and the browser's own
 * click for the press, if it sends one, is dropped: a second one would take the vote back.
 *
 * Where the pointer moved is read from its place on the screen, since its place in the frame changes when the frame
 * moves under a still pointer. The page cannot hold back for a press in here as it does for its own (./pressHold.ts):
 * it hears of one only after the fact.
 */
export const PRESS_KEPT_SCRIPT = `(function () {
  var press = null, clicked = false;
  function controlAt(target) {
    var control = target && target.closest ? target.closest('[data-inf-vote-act],[data-inf-tradeoff-pick],[data-inf-vote-option],label,input[type=radio],input[type=checkbox]') : null;
    if (!control || control.tagName !== 'LABEL') return control;
    return control.control && /^(radio|checkbox)$/.test(control.control.type) ? control : null;
  }
  // Every drawing replaces the lines' buttons, so one pressed before it is the one that now does the same.
  function standing(control) {
    if (control.isConnected) return control;
    return Array.prototype.find.call(document.querySelectorAll('[data-inf-vote-act]'), function (act) {
      return act.getAttribute('data-inf-vote-act') === control.getAttribute('data-inf-vote-act') &&
        act.getAttribute('data-inf-vote-name') === control.getAttribute('data-inf-vote-name');
    }) || null;
  }
  addEventListener('pointerdown', function (event) {
    clicked = false;
    var control = event.isTrusted && event.isPrimary && event.button === 0 ? controlAt(event.target) : null;
    press = control && {
      control: control, target: event.target, box: control.getBoundingClientRect(), id: event.pointerId,
      left: event.clientX - event.screenX, top: event.clientY - event.screenY
    };
  }, true);
  addEventListener('pointercancel', function () { press = null; }, true);
  addEventListener('pointerup', function (event) {
    var was = press;
    press = null;
    if (!was || !event.isTrusted || event.pointerId !== was.id) return;
    var x = was.left + event.screenX, y = was.top + event.screenY;
    if (x < was.box.left || x > was.box.right || y < was.box.top || y > was.box.bottom) return;
    if (was.target.isConnected && was.control.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
    var control = standing(was.control);
    if (!control) return;
    control.click();
    clicked = true;
  }, true);
  addEventListener('click', function (event) {
    if (!clicked || !event.isTrusted) return;
    clicked = false;
    event.preventDefault(); event.stopImmediatePropagation();
  }, true);
  addEventListener('keydown', function () { clicked = false; }, true);
})();`;
