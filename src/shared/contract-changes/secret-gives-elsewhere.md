An ask from a computer that runs work, `inf:work:secret-ask`, may carry the order `{ op: "give", id, reason, secret, to }`, which asks the home to hand a kept secret, by its reference, to one of the home's program connections, by the connection's name and the variable its program reads.
The home raises its own card and answers `{ give }`: waiting, or unavailable with why; `give-status` and `give-cancel` read and withdraw a give by its id, and no order or answer carries a value.
The give's card has one allow, a `secrets-decision` button whose argument starts `allow-give:`, which a desktop view that lists this change draws, and signs where it approves.
A desktop view without the change is sent the card without that button, its words saying where to press it.
A computer sends these only to a home that lists this change; with an older home, its command answers that a give is not offered from there and nothing is asked.
