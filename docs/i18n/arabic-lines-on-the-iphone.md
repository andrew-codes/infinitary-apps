# Arabic lines on the iPhone

iOS gives each text the direction of its first letter.
That keeps an English message a person wrote reading left to right in the Arabic app, and would turn around an Arabic line of the app's own that opens with a Latin word, such as Infinitary's name.
So in a language read right to left the phone leads such a line of its own with a right-to-left mark (U+200F):

- `PhoneWords.format` leads the lines of its string files.
  It puts the mark in front of the message before its blanks are filled, since `String(format:)` sets a name apart (U+2068 to U+2069) only where the line so far reads right to left.
  A name that is not set apart loses its order when it holds a number and a hyphen, such as 16-inch MacBook Pro.
- `ledRightToLeft` leads the lines of the iPhone's Settings script (`docs/ios.md`, "Settings pages in the computer's words").
  It sets no name apart, and Android's build of the script leaves it out, because Compose lays a line out in the app's own direction.

A line with no right-to-left letter takes no mark.

## Rows joined from several texts

A row the phone joins from a name and its own words, such as a task's title and its state, takes the same mark when any of its parts holds a right-to-left letter.
Each part is also set apart, so the parts stand in the language's order and a Latin name keeps its own.
A row all in Latin letters, such as a file's name and its size, stays left to right, as on Android and the desktop.

- `PhoneWords.row` joins such a row in Swift, and answers its pieces so each keeps a style of its own.
  Its form for a task's key and title gives both the direction of the title's first letter, as Android's `PhoneWords.led` does.
- `PhoneWords.following` words a text drawn beside a name, so its separator stands toward the name.
- `joinedRow` joins the rows of the Settings script.
  Android's build of the script keeps it, since a rule's facts there take the direction of their first letter too.

A row whose words are all people's own, such as a step and the page it is on, keeps the direction of its first letter.

`PhoneLineDirectionTests` reads where Core Text draws every Arabic message, filled with names of both directions, and the parts of joined rows.
