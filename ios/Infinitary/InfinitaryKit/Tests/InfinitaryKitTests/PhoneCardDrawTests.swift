import InfinitaryKit
import Testing

@Suite struct PhoneCardDrawTests {
    /// Cards on the phone: before reveal only a stopped note can take a press.
    @Test func presses() {
        for stopped in [false, true] {
            for choices in [false, true] {
                #expect(PhoneCardDraw.ready(revealed: true, stopped: stopped, hasChoices: choices))
                let early = PhoneCardDraw.ready(revealed: false, stopped: stopped, hasChoices: choices)
                #expect(early == (choices ? false : stopped))
            }
        }
    }
}
