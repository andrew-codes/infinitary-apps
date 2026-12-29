Adds OpenAI's Persistent reasoning level for crew conversations, saved as Max plus a separate optional mark.
The request `inf:models:reasoning:persistent:set` saves Persistent as one model's reasoning in one level.
The model slots state, its view, a reasoning fact and a task's shape gain optional Persistent fields beside the Max they keep, so an older side reads Max.
A computer's served model gains an optional `persistentUntil`, how long its list's naming of Persistent stays fresh.
The open order gains an optional `persistent`, and the requests `inf:work:persistent` and `inf:work:persistent-note` read the home's Persistent ask before each request and record what each request went at.
A computer without this change is sent no `persistent` and runs the conversation at Max, which the home's record says.
