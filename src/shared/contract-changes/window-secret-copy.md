# The window writes Copy value for its first mate

A first mate a command started asks the window opened beside it the new `secret-copy` kind of `inf:own-window:ask`, since on Linux the command draws on a display of its own whose clipboard no desktop app reads.
Its `write` step names only a single-use token, because the ask reaches every connection; the window takes the value once with the new `inf:own-window:secret-copy` request, which the first mate answers only to the connection that said it is this computer's own window, and writes it with its own clipboard writer.
Its `clear` step asks the window to take that value off its clipboard while the clipboard still holds it.
The window answers with the new `secret-copy` answer, saying whether its writer put the value there.
A first mate asks only a window that lists this change; with a window from before, or none open, it writes with its own clipboard writer as before.
