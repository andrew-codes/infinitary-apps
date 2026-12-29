import UIKit
@preconcurrency import WebKit

/// A web view whose page can hold the keyboard inside a native scroller, the only scroller it moves in: a card's body
/// (`CardBodyView`) and a panel's page (`PanelWebHost`). It says when a field in its page holds the keyboard, and where it
/// reveals typing, a card's body and a panel's own card on Home (INF-6926), it keeps its page at its top and brings the
/// field into the room its scroller shows above the keyboard.
class PhoneTypingWebView: WKWebView {
    /// Whether a field in the page holds the keyboard, which steps the pager and the message box aside for it, as a card's
    /// reply does (INF-2568, INF-3468), and places a foldable's pages (INF-1208's direction C).
    var onTyping: ((Bool) -> Void)?
    /// Off for a panel's page on its own tab, whose column's scroller keeps moving as SwiftUI moves it.
    var revealsTyping = false
    override func didMoveToWindow() {
        super.didMoveToWindow()
        watchTyping(window != nil)
    }
    /// INF-3427, the captain: "when i tap on a textbox inside of a card body, the keyboard pops up, and the textbox would
    /// no longer be in the viewport.. it gets scrolled away. so i can't see what i type". WebKit reveals a focused field by
    /// moving the page inside the web view's own scroll view, which never scrolls (INF-944), so the page slid away from
    /// where the card's scroller draws it; and nothing moved the card's scroller to the field. The web view's page now
    /// stays at its top, and the card's scroller brings the caret's line, with room around it, into the room it shows.
    private var offsetWatch: NSKeyValueObservation?
    /// INF-3468: the card's content runs the margin further once the keyboard has made it overflow, after the first
    /// reveal ran, so a grown content size reveals the typing box again.
    private var contentWatch: NSKeyValueObservation?
    private weak var watchedScroller: UIScrollView?
    private var keyboardWatch: [NSObjectProtocol] = []
    /// INF-14160: the form bar's view and each view holding it, up to its window, while a field here holds the keyboard.
    /// When iOS's typing guide shows on a keyboard, its keys stand 64 points shorter, and its Continue grows them back and
    /// lifts the bar with no keyboard notice; the bar's container moving or resizing is the only sign of it in the app.
    /// Neither the window's keyboard layout guide nor the scroller's insets followed that move on the simulator.
    private var barWatch: [NSKeyValueObservation] = []
    private var revealQueued = false
    private func watchTyping(_ on: Bool) {
        keyboardWatch.forEach(NotificationCenter.default.removeObserver)
        keyboardWatch = []
        barWatch = []
        guard on else { readTyping(hides: true); keyboardFrame = nil; return }
        if revealsTyping {
            if offsetWatch == nil {
                offsetWatch = scrollView.observe(\.contentOffset) { [weak self] scroll, _ in
                    MainActor.assumeIsolated {
                        guard scroll.contentOffset != .zero else { return }
                        // WebKit asked to reveal what takes the keyboard: the card's own scroller does that instead.
                        scroll.contentOffset = .zero
                        self?.queueReveal()
                    }
                }
            }
            for name in [UIResponder.keyboardDidShowNotification, UIResponder.keyboardDidChangeFrameNotification] {
                keyboardWatch.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                    let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                    MainActor.assumeIsolated { self?.keyboardFrame = end; self?.watchBar(); self?.queueReveal() }
                })
            }
        }
        for name in [UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillChangeFrameNotification,
                     UIResponder.keyboardWillHideNotification] {
            let hides = name == UIResponder.keyboardWillHideNotification
            keyboardWatch.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.readTyping(hides: hides) }
            })
        }
    }
    private var typing = false
    private func readTyping(hides: Bool) {
        if hides { keyboardFrame = nil }
        let now = !hides && window != nil && phoneFirstResponder() != nil
        guard now != typing else { return }
        typing = now
        if !now { barWatch = [] }
        onTyping?(now)
    }
    private func watchBar() {
        barWatch = []
        guard typing, var link = phoneFirstResponder()?.inputAccessoryView else { return }
        while true {
            barWatch.append(link.layer.observe(\.position) { [weak self] _, _ in MainActor.assumeIsolated { self?.barMoved() } })
            barWatch.append(link.layer.observe(\.bounds) { [weak self] _, _ in MainActor.assumeIsolated { self?.barMoved() } })
            guard !(link is UIWindow), let holder = link.superview else { break }
            link = holder
        }
    }
    private func barMoved() { if typing { queueReveal() } }
    /// After the layout the keyboard brought, such as the stage shortening and the frame reshaping, has run.
    func queueReveal() {
        guard revealsTyping, !revealQueued else { return }
        revealQueued = true
        DispatchQueue.main.async { [weak self] in self?.revealQueued = false; self?.revealTyping() }
    }
    /// The keyboard's last frame on the screen as its last notice gave it, its accessory bar included: on an iPhone,
    /// WebKit's own bar with a form's previous, next and Done stands above the keys, and the card's scroller does not
    /// always count it as the keyboard's. A keyboard iOS resizes with no notice (INF-14160) leaves this frame stale, so the
    /// reveal also stops at the bar where it is drawn now.
    private(set) var keyboardFrame: CGRect?
    /// INF-3468: the page's focused text box, in the view's points, as its frame last reported it; nil while none has
    /// the focus.
    var focusedBox: CGRect? {
        didSet { if focusedBox != oldValue { queueReveal() } }
    }
    /// Scrolls the card to the caret of the page's field that types; a keyboard raised by anything else, words selected
    /// in the page, or a body beside the shown card, leaves it alone.
    private func revealTyping() {
        guard let window, let field = phoneFirstResponder() as? UITextInput,
              let range = field.selectedTextRange, let scroller = enclosingScroller() else { return }
        let caret = field.caretRect(for: range.end)
        guard !caret.isNull, !caret.isInfinite, caret.height > 0 else { return }
        let line = (field.textInputView ?? self).convert(caret, to: window)
        let box = focusedBox.map { convert($0, to: window) }
        let boxHoldsLine = box.map { $0.minY - 1 <= line.midY && line.midY <= $0.maxY + 1 } ?? false
        // Selected words give the page first responder and a caret as a field does, and UIKit posts a keyboard frame for
        // them though no keyboard shows. A finger held on a choice selects its words, and the card moving then took the
        // choice out from under it (INF-17636). A hardware keyboard can type in a box with no keyboard notice.
        guard typing || boxHoldsLine else { return }
        // The room the scroller shows, in the window: inside its insets, such as the bar's, and above the keyboard.
        let frame = scroller.convert(scroller.bounds, to: window)
        let inset = scroller.adjustedContentInset
        var top = frame.minY + inset.top, foot = frame.maxY - inset.bottom
        if let keyboardFrame {
            let keys = window.convert(keyboardFrame, from: window.screen.coordinateSpace)
            if keys.minY < window.bounds.maxY - 1 { foot = min(foot, keys.minY) }
        }
        if let bar = accessoryTop(in: window) { foot = min(foot, bar) }
        top = max(top, window.bounds.minY)
        var move: CGFloat = 0
        // INF-3468, the captain: "have a little margin between the focused textbox and the bottom edge of the card". The
        // whole box comes into view with the margin under it, when the box holds the caret and fits with its margin.
        if let box, boxHoldsLine, box.height + PhoneTyping.margin <= foot - top {
            if box.maxY + PhoneTyping.margin > foot { move = box.maxY + PhoneTyping.margin - foot }
            if box.minY - move < top { move = box.minY - top }
        } else {
            // The field's own padding and edge lie around its caret's line; where the room is short, the line comes first.
            let margin = min(PhoneTheme.space4, max(0, (foot - top - line.height) / 2))
            if line.maxY + margin > foot { move = line.maxY + margin - foot }
            if line.minY - margin - move < top { move = line.minY - margin - top }
        }
        if watchedScroller !== scroller {
            watchedScroller = scroller
            contentWatch = scroller.observe(\.contentSize, options: [.old, .new]) { [weak self] _, change in
                MainActor.assumeIsolated {
                    guard let self, self.typing, change.oldValue != change.newValue else { return }
                    self.queueReveal()
                }
            }
        }
        guard abs(move) > 0.5 else { return }
        let lowest = max(-inset.top, scroller.contentSize.height + inset.bottom - scroller.bounds.height)
        let y = min(max(scroller.contentOffset.y + move, -inset.top), lowest)
        scroller.setContentOffset(CGPoint(x: scroller.contentOffset.x, y: y), animated: true)
    }
    /// The top of the focused field's accessory bar, WebKit's bar with a form's previous, next and Done, in the window as
    /// it is drawn now; nil while no bar shows. The bar lives in the keyboard's own window, so its frame passes through the
    /// screen's space.
    private func accessoryTop(in window: UIWindow) -> CGFloat? {
        guard let bar = phoneFirstResponder()?.inputAccessoryView, let barWindow = bar.window, !bar.isHidden, bar.alpha > 0.01,
              bar.bounds.height > 0 else { return nil }
        let drawn = window.convert(bar.convert(bar.bounds, to: barWindow.screen.coordinateSpace), from: window.screen.coordinateSpace)
        guard drawn.minY > window.bounds.minY, drawn.minY < window.bounds.maxY - 1 else { return nil }
        return drawn.minY
    }
    func enclosingScroller() -> UIScrollView? {
        var parent = superview
        while let view = parent { if let scroller = view as? UIScrollView { return scroller }; parent = view.superview }
        return nil
    }
}

/// INF-3468: the page's focused text box, read in a content world of its own from every frame of the page, as
/// `CardClaims` reads its sideways controls, invisible to the page's own scripts. A box is an input that takes typed
/// words, a text area or an editable element; anything else that holds the focus reports none. The page's own frame sits
/// at the view's top left, so a frame's box is in the view's points.
@MainActor enum CardFocus {
    static let world = WKContentWorld.world(name: "card-focus")
    static let handler = "cardFocus"

    static let script = WKUserScript(source: """
    (() => {
      if (window === window.top) return;
      const unTyped = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);
      const typed = (element) => !!element && (element.localName === "textarea" || element.isContentEditable
        || (element.localName === "input" && !unTyped.has(element.type)));
      let queued = false, last = "";
      const measure = () => {
        queued = false;
        const element = document.activeElement;
        let box = null;
        if (typed(element)) {
          const rect = element.getBoundingClientRect();
          // Rounded outward, so the box's reported foot is never above the edge the screen draws, which the margin is under.
          if (rect.width > 0 && rect.height > 0) {
            const left = Math.floor(rect.left), top = Math.floor(rect.top);
            box = [left, top, Math.ceil(rect.right) - left, Math.ceil(rect.bottom) - top];
          }
        }
        const said = JSON.stringify(box);
        if (said === last) return;
        last = said;
        try { window.webkit.messageHandlers.\(handler).postMessage(box ?? []); } catch {}
      };
      const queue = () => { if (!queued) { queued = true; requestAnimationFrame(measure); } };
      addEventListener("focusin", queue, true);
      addEventListener("focusout", queue, true);
      addEventListener("input", queue, true);
      new ResizeObserver(queue).observe(document.documentElement);
    })();
    """, injectionTime: .atDocumentEnd, forMainFrameOnly: false, in: world)
}

@MainActor final class CardFocusReader: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !message.frameInfo.isMainFrame, let page = message.webView as? PhoneTypingWebView,
              let box = message.body as? [NSNumber] else { return }
        page.focusedBox = box.count == 4
            ? CGRect(x: box[0].doubleValue, y: box[1].doubleValue, width: box[2].doubleValue, height: box[3].doubleValue) : nil
    }
}
