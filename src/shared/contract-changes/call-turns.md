A call's live push `inf:call:live` gains the kind `turn`, one exchange of the call as the home holds it: the person's words by the provider's item, the requests that took them, the voice's presses and words, the first mate's answer and whether it still takes words.
Its `audio` push gains an optional `reply`, the reply that piece of speech belongs to, which the turn holding the voice's words names too.
The home sends both only to a window or phone whose connection lists this change, so an older one hears exactly the pushes it heard before, `words` included.
A spoken message's `user_turn` event, its last round and its conversation round gain an optional `callTurn`, the key of the turn it was spoken in; an older side ignores it.
An older home sends no turn and names no reply, and a newer window keeps drawing the call's words from its `words` pushes.
