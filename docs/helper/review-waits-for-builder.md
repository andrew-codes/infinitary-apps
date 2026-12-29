# A review waits until its builder is taken up again

A computer that comes back takes its conversations up one at a time, so a review there can be ready before its builder is (`docs/helper.md`, "Independent reviews").
The review's lane then holds as if its own computer were out of reach, and its waiting messages stay on it.
`ReviewReads.awaitsBuilder` decides that, and `CrewFacts.laneHold` reads it.
Taking the builder up sweeps its open review's lane (`CrewSessionPlacement.placedSettled`), and the inbox tick does the same if that step is missed.
A first assignment is already prepared and does not wait.

A turn that already began can still lose the computer, while its builder is read or while its working copy takes the builder's newer commit.
It ends before its model hears anything, and its messages go back unspent (`ReviewReads.refreshReview`).
The computer can still read as in reach then: an older connection is cut after a newer one took over, or a closing one refuses orders before it says it went.
The lane therefore waits for its next sweep, so the turn never repeats without a pause.

A review of a closed builder does not wait for that builder, since its conversation may never be taken up again.
