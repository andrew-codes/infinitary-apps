import UIKit
import WebKit
import XCTest
@testable import Infinitary

/// INF-17636: a finger held on a choice left it unpicked. Holding it selects its words, so the card's page takes first
/// responder with no text box typing, and UIKit still announces the keyboard's frame, off the screen. The card's reveal
/// answered that notice by bringing the selected words 16 points inside the card's edge. In phone run 51648560163 the row
/// stood a third of a point inside that edge: it moved 16 points under the still finger, which then came up between two rows.
/// A text box that does type still comes into view (`testCardBodyFieldKeyboard`).
@MainActor final class PhoneTypingRevealTests: XCTestCase {
    /// Records the moves asked of it and stays where the test put it.
    private final class CardScroller: UIScrollView {
        var moves: [CGFloat] = []
        override func setContentOffset(_ contentOffset: CGPoint, animated: Bool) { moves.append(contentOffset.y - self.contentOffset.y) }
    }

    func testWordsSelectedAtTheCardsTopEdgeLeaveTheCardStill() async throws { try await selectWords(insideTop: true) }
    func testWordsSelectedAtTheCardsFootLeaveTheCardStill() async throws { try await selectWords(insideTop: false) }

    private func selectWords(insideTop: Bool) async throws {
        var deadline = PhoneWaitDeadline(20)
        var connected: UIWindowScene?
        while connected == nil {
            connected = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
            if connected == nil, deadline.expired() { XCTFail("The app connected no scene"); return }
            if connected == nil { try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick)) }
        }
        let window = UIWindow(windowScene: try XCTUnwrap(connected))
        defer { window.isHidden = true; window.rootViewController = nil }
        let stage = UIViewController()
        window.rootViewController = stage
        window.makeKeyAndVisible()
        let scroller = CardScroller(frame: CGRect(x: 16, y: 157, width: 361, height: 497))
        scroller.contentInsetAdjustmentBehavior = .never
        scroller.contentSize = CGSize(width: 361, height: 1400)
        stage.view.addSubview(scroller)
        let body = PhoneTypingWebView(frame: CGRect(x: 16, y: 500, width: 329, height: 505), configuration: WKWebViewConfiguration())
        body.revealsTyping = true
        body.scrollView.contentInsetAdjustmentBehavior = .never
        scroller.addSubview(body)
        body.loadHTMLString("""
        <!doctype html><meta name="viewport" content="width=device-width"><style>body{font:16px -apple-system}</style>
        <p>Which harbour?</p><p>North Basin</p><p id="south">South Basin</p>
        <script>getSelection().selectAllChildren(document.getElementById("south"))</script>
        """, baseURL: nil)

        // The selected line in the window, once the page holds first responder and has told UIKit its selection.
        func line() -> CGRect? {
            guard let words = body.phoneFirstResponder() as? UITextInput, let range = words.selectedTextRange, !range.isEmpty else { return nil }
            let caret = words.caretRect(for: range.end)
            guard !caret.isNull, !caret.isInfinite, caret.height > 0 else { return nil }
            return (words.textInputView ?? body).convert(caret, to: window)
        }
        deadline = PhoneWaitDeadline(20)
        while line() == nil {
            if deadline.expired() { XCTFail("The page never held the selected words"); return }
            if !body.isLoading, body.phoneFirstResponder() == nil { body.becomeFirstResponder() }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }

        let selected = try XCTUnwrap(line()), room = scroller.convert(scroller.bounds, to: window), inside: CGFloat = 0.33
        scroller.contentOffset.y += insideTop ? selected.minY - room.minY - inside : selected.maxY - room.maxY + inside
        let placed = try XCTUnwrap(line())
        XCTAssertEqual(insideTop ? placed.minY - room.minY : room.maxY - placed.maxY, inside, accuracy: 0.5, "The words stand at the card's edge")
        scroller.moves = []

        // The notice of the failed run: a keyboard frame below the screen.
        let screen = window.screen.bounds
        NotificationCenter.default.post(name: UIResponder.keyboardDidChangeFrameNotification, object: nil, userInfo: [
            UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: CGRect(x: 0, y: screen.maxY, width: screen.width, height: 0)),
        ])
        // The reveal runs one turn of the main queue after its notice, ahead of anything queued here.
        for _ in 0..<2 { await withCheckedContinuation { turn in DispatchQueue.main.async { turn.resume() } } }
        XCTAssertEqual(scroller.moves, [], "The card moved under the finger holding the words")
    }
}
