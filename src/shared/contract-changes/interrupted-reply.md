# A message whose turn the person interrupted

A message's reply line, in `inf:last-turn` and the `firstmate_reply` event, gains an optional `interrupted`: the person interrupted the turn that was on that message, and the message waits for their Try again.
`text` keeps the English word beside it, and a view words the line in its own language.
An older view or phone ignores the field and shows `text` as the reply line; an older home never sends it.
