import type { ReplayCard } from "../calls.ts";

const NAME_QUESTION = [
  "<p>The new board needs a name before the docs go out.</p>",
  "<fieldset><legend>Board name</legend>",
  '<label><input type="radio" name="board_name" value="deck" required data-inf-recommended> Deck</label>',
  '<label><input type="radio" name="board_name" value="board" required> Board</label>',
  '<label><input type="radio" name="board_name" value="other" data-inf-write-in> Something else</label>',
  "</fieldset>",
].join("");

export default {
  title: "Name the new board",
  body: NAME_QUESTION,
  actions: [
    { id: "save", label: "Save the name", default: true },
    { id: "later", label: "Not now" },
  ],
} satisfies ReplayCard;
