# Your asks' read

The new request `inf:tasks:asks` answers each followed message of the captain's whose own work holds a task the board lists, newest first, at most 200, each with when it was sent, its words cut at 280 characters and its work's task ids, the rows of kept merged work the board no longer lists, and each merged or landed task's release fact (`taskAsksSchema`, `src/shared/taskAsks.ts`).
The new push `task_asks` carries the answer's `seq` when it moved with no board push saying so.
A view from before never asks the new request and ignores the push; a home from before refuses the request, and a view's task board then shows no Your asks view.
