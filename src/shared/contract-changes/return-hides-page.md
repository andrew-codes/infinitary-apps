Return control can keep the page a task's browser shows from its crewmate until the crewmate reloads it.
The core request `inf:browser:return` and the browser order `inf:task-browser:return` gain the optional `hidePage`.
A browser fact gains the optional `canHide`: the captain holds the browser, and the computer it runs on has this change.
A view offers the choice only on a fact with `canHide`: a computer or a home without the change passes none on, so neither is ever asked for it.
A home refuses in words to send `hidePage` to a computer whose fact carries no `canHide`.
