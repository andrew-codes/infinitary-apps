import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// INF-17262: the crew summary held each row of its plan's short labels to 15 points, so at large text they ran into the
/// dots over them and the line under them. At every text size the iPhone offers, a row stays inside the plan dots' own
/// height, which the summary keeps ten points over that line, and past eight dots, where the labels stagger, both rows
/// stay clear of the dots between them.
///
/// INF-17316: a staggered line's first and last labels begin and end with the line, half a column off their dots, and ran
/// into the label beside them in their row. They keep the room the row's other labels keep.
@MainActor final class PhonePlanDotsTests: XCTestCase {
    /// The dots' own height, `PhonePlanMark`.
    private static let dots: CGFloat = 12
    /// The least room between two labels of a staggered row.
    private static let apart: CGFloat = 6
    /// The summary's widest, less its side padding.
    private static let width: CGFloat = 362

    func testTheLabelsStayBetweenTheDotsAndTheLineBelowThem() throws {
        for size in DynamicTypeSize.allCases {
            let (labels, height) = try drawn(["Brief", "Port", "Draw", "Photograph"], at: size)
            XCTAssertEqual(labels.count, 4, "\(size): the plan's labels")
            XCTAssertGreaterThanOrEqual(labels.map(\.minY).min() ?? 0, Self.dots - 0.5, "\(size): a label runs into the dots")
            XCTAssertLessThanOrEqual(labels.map(\.maxY).max() ?? .infinity, height + 0.5, "\(size): a label runs toward the line")
        }
    }

    func testStaggeredLabelsStayClearOfTheDotsAndTheLine() throws {
        for size in DynamicTypeSize.allCases {
            let shorts = ["Brief", "Read", "Port", "Draw", "Photograph", "Test", "Note", "Push", "Check", "Card"]
            let (labels, height) = try drawn(shorts, at: size)
            XCTAssertEqual(labels.count, shorts.count, "\(size): the plan's labels")
            let rows = labels.sorted { $0.minY < $1.minY }
            let above = rows.prefix(5), below = rows.suffix(5)
            XCTAssertGreaterThanOrEqual(above.map(\.minY).min() ?? -.infinity, -0.5, "\(size): a label runs into the row above the dots")
            XCTAssertGreaterThanOrEqual((below.map(\.minY).min() ?? 0) - (above.map(\.maxY).max() ?? 0), Self.dots - 0.5, "\(size): the rows run into the dots")
            XCTAssertLessThanOrEqual(below.map(\.maxY).max() ?? .infinity, height + 0.5, "\(size): a label runs toward the line")
        }
    }

    func testALongPlansEndLabelsStayClearOfTheLabelsBesideThem() throws {
        for size in DynamicTypeSize.allCases {
            let shorts = ["Photograph", "Read", "Photograph", "Draw", "Port", "Test", "Note", "Photograph", "Check", "Photograph"]
            let labels = try drawn(shorts, at: size).labels
            XCTAssertEqual(labels.count, shorts.count, "\(size): the plan's labels")
            let byRow = labels.sorted { $0.minY < $1.minY }
            let above = byRow.prefix(5).sorted { $0.minX < $1.minX }, below = byRow.suffix(5).sorted { $0.minX < $1.minX }
            XCTAssertGreaterThanOrEqual(above[1].minX - above[0].maxX, Self.apart - 0.5, "\(size): the first label runs into the one beside it")
            XCTAssertGreaterThanOrEqual(below[4].minX - below[3].maxX, Self.apart - 0.5, "\(size): the last label runs into the one beside it")
        }
    }

    /// Where the plan dots draw each label, in their own space, and how tall they stand.
    private func drawn(_ shorts: [String], at size: DynamicTypeSize) throws -> (labels: [CGRect], height: CGFloat) {
        let nodes = PhoneTaskFacts.planNodes(shorts.enumerated().map { index, short in
            PhoneTask.Plan.Item(label: "\(short) the work", state: index == 0 ? "done" : index == 1 ? "current" : "next", short: short, since: nil)
        })
        var labels: [CGRect] = [], height: CGFloat = 0
        let picture = ImageRenderer(content: PhonePlanDots(nodes: nodes).overlayPreferenceValue(Text.LayoutKey.self) { texts in
            GeometryReader { dots in
                // Read as the picture is laid out: `ImageRenderer` never makes a view appear.
                let _ = height = dots.size.height
                let _ = labels = texts.map { text in
                    let origin = dots[text.origin]
                    return text.layout.map(\.typographicBounds.rect).reduce(CGRect.null) { $0.union($1) }.offsetBy(dx: origin.x, dy: origin.y)
                }
                Color.clear
            }
        }.frame(width: Self.width).environment(\.dynamicTypeSize, size))
        XCTAssertNotNil(picture.cgImage)
        return (labels, height)
    }
}
