# A screen at rest for the language sweep

Repo rule: this is how this repository's browser tests read a screen, and no app behavior reads it.

The language sweep (`tests/browser/languageSweep.ts`) reads each screen once in each language,
so its findings are the same on every run only when the screen has finished drawing.
A change of language draws the whole window again from the start, over several frames.
A crew name mounts after its character and fades in from nothing.
A card draws its files whole, then folds them to one counting row when its body leaves them too little room.
A read between two of those steps misses the overflow of the later one,
which a fast computer rarely shows and a busy one does.

So the sweep first waits for what the screen has started:

- every card body drawn, since a sandboxed frame draws in a process of its own while the page stands still;
- every font loaded;
- every animation that ends, ended.

It then reads the screen until five frames in a row change no element and no word and give the same findings.
An attribute written on its own does not count, since the crew's painter writes some on every frame.

A screen still changing after 10 seconds of load time fails the test and says what still moves.
Give the test an end to that motion; never read the screen sooner.
