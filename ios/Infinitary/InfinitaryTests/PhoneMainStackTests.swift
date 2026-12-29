import Darwin
import XCTest

/// INF-17193: 0.33.0 ran out of main-thread stack as it opened on a phone, and every journey passed on a simulator's
/// 8 MB. The app every part tests has a phone's 1,008 KB instead (docs/ios.md, "The main thread's stack"), the size of
/// the stack in that phone's crash logs, so a view that outgrows it fails the journey that draws it.
@MainActor final class PhoneMainStackTests: XCTestCase {
    func testTheAppUnderTestHasAPhonesMainStack() {
        XCTAssertEqual(pthread_main_np(), 1, "This reads the app's main thread")
        XCTAssertLessThanOrEqual(pthread_get_stacksize_np(pthread_self()), 1_008 * 1_024)
    }
}
