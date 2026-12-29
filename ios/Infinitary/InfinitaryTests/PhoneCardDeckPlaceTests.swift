import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// INF-10796: in a right-to-left language a Swipe to decide card moved and leaned against the finger, because SwiftUI
/// mirrors the deck's offset and lean there, while the throw made the choice on the side the finger headed to. The deck
/// places a full-width card as a 60-point drag each way places it, in each layout direction, and the window's pixels
/// say where the card went, which way it leans and which edge the bookmark comes out of.
@MainActor final class PhoneCardDeckPlaceTests: XCTestCase {
    func testTheShownCardMovesAndLeansWithTheFingerInEitherLayoutDirection() async throws {
        for direction in [UITraitEnvironmentLayoutDirection.leftToRight, .rightToLeft] {
            for finger in [CGFloat(60), -60] {
                try await drag(finger, in: direction)
            }
        }
    }

    private func drag(_ finger: CGFloat, in direction: UITraitEnvironmentLayoutDirection) async throws {
        let rightToLeft = direction == .rightToLeft
        let named = "\(rightToLeft ? "right to left" : "left to right"), the finger \(finger > 0 ? "right" : "left")"
        let deck = PhoneCardDeckState()
        let probe = PhoneDeckPlaceProbe()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .light
        window.traitOverrides.layoutDirection = direction
        // Taken out of the scene as well as hidden: on the iPad simulator a hidden window left in the scene failed the
        // next window test, PhoneCardRowLeanTests, with an InvalidTransition error recorded outside its code.
        defer { window.isHidden = true; window.rootViewController = nil; window.windowScene = nil }
        window.rootViewController = UIHostingController(rootView: PhoneDeckPlaceStage(deck: deck, row: PhoneCardRow(), probe: probe))
        window.makeKeyAndVisible()
        let rest = try await steady("the card at rest, \(named)", in: window) { picture in
            try PhoneDeckReading(picture, card: probe.frame, finger: finger)
        }
        XCTAssertEqual(probe.layoutDirection, rightToLeft ? .rightToLeft : .leftToRight, "The deck reads the window's direction")
        let upright = probe.frame

        // As the deck's drag writes them for a finger `finger` points past the swipe's start (`deckSwiped`).
        let line = CGFloat(PhoneSwipeDecideMotion.decideDistance(cardWidth: Double(upright.width)))
        deck.offset = finger
        deck.lean = PhoneSwipeDecideMotion.leanDeg * Double(finger / line)
        deck.progress = Double(abs(finger) / line)
        deck.stampSide = PhoneSwipeSide.from(horizontalDelta: Double(finger), rightToLeft: rightToLeft)
        deck.stampWords = "Use the vegetable beds"
        deck.stampOpacity = 1
        deck.armed = true
        let moved = try await steady("the card moved, \(named)", in: window) { picture in
            try PhoneDeckReading(picture, card: upright, finger: finger)
        }
        let attachment = XCTAttachment(image: window.picture().image)
        attachment.name = "deck-\(rightToLeft ? "rtl" : "ltr")-\(finger > 0 ? "right" : "left")"
        attachment.lifetime = .keepAlways
        add(attachment)

        XCTAssertEqual(moved.lowerEdge - rest.lowerEdge, finger, accuracy: 5,
                       "\(named): the card's foot moves with the finger")
        XCTAssertGreaterThan((moved.upperEdge - moved.lowerEdge) * (finger > 0 ? 1 : -1), 10,
                             "\(named): the card's top leans the way the finger moves")
        XCTAssertGreaterThan(moved.bookmarkPoints, 20,
                             "\(named): the bookmark comes out of the edge the card moves away from")
    }

    /// Reads the window until two pictures in a row read the same, so the reading is of a drawing that has settled.
    private func steady(_ what: String, in window: UIWindow,
                        _ read: (PhoneWindowPicture) throws -> PhoneDeckReading) async throws -> PhoneDeckReading {
        var deadline = PhoneWaitDeadline(20)
        var last: PhoneDeckReading?
        while true {
            let reading = try? read(window.picture())
            if let reading, reading == last { return reading }
            last = reading
            if deadline.expired() { throw PhoneError.refused("Never settled: \(what), last read \(String(describing: last))") }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }
    }
}

/// Where the probe's card stands upright, and the layout direction the deck read.
@MainActor private final class PhoneDeckPlaceProbe {
    var frame = CGRect.zero
    var layoutDirection: LayoutDirection?
}

/// A card as wide as Home's, a solid red so its pixels stand apart from the white stage and the bookmark, placed by the
/// deck at the top of the deck's stage.
private struct PhoneDeckPlaceStage: View {
    let deck: PhoneCardDeckState
    let row: PhoneCardRow
    let probe: PhoneDeckPlaceProbe
    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        VStack(spacing: 0) {
            Color(red: 1, green: 0, blue: 0)
                .frame(height: 420)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { probe.frame = $0 }
                .modifier(PhoneCardDeckPlace(deck: deck, row: row, depth: 0, reduceMotion: false,
                                             rightToLeft: layoutDirection == .rightToLeft))
                .padding(.horizontal, PhoneTheme.space4)
                .padding(.top, 80)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.white)
        .onAppear { probe.layoutDirection = layoutDirection }
    }
}

/// The card's edge on the side it moves away from, near its top and near its foot, in window points, and how many
/// points of the bookmark's fill show beyond that edge along the bookmark's middle.
private struct PhoneDeckReading: Equatable {
    let upperEdge: CGFloat
    let lowerEdge: CGFloat
    let bookmarkPoints: Int

    /// `card` is where the card stands upright, of which only its top and foot are read: the window's pixels, never
    /// SwiftUI's frames, say where it is drawn across.
    init(_ picture: PhoneWindowPicture, card: CGRect, finger: CGFloat) throws {
        guard card.height > 0 else { throw PhoneError.refused("The card has no place yet") }
        let away = finger > 0
        func isCard(_ x: CGFloat, _ y: CGFloat) throws -> Bool {
            let pixel = try picture.color(x: x, y: y)
            return pixel.red > 0.8 && pixel.green < 0.25 && pixel.blue < 0.25
        }
        func edge(at y: CGFloat) throws -> CGFloat {
            let width = picture.image.size.width
            let xs = Array(stride(from: 0, to: width, by: 1 / picture.scale))
            guard let x = try (away ? xs : xs.reversed()).first(where: { try isCard($0, y) }) else {
                throw PhoneError.refused("No card on the line at \(y)")
            }
            return x
        }
        upperEdge = try edge(at: card.minY + 30)
        lowerEdge = try edge(at: card.maxY - 30)
        let middle = card.minY + CGFloat(PhoneSwipeBookmark.topPt + PhoneSwipeBookmark.heightPt / 2)
        let beside = try edge(at: middle)
        var points = 0
        for x in stride(from: away ? 0 : beside + 1, to: away ? beside : picture.image.size.width, by: 1) {
            let pixel = try picture.color(x: x, y: middle)
            let isCardPixel = pixel.red > 0.8 && pixel.green < 0.25 && pixel.blue < 0.25
            if !isCardPixel && (pixel.red + pixel.green + pixel.blue) / 3 < 0.7 { points += 1 }
        }
        bookmarkPoints = points
    }
}
