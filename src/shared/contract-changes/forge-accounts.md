Adds several sign-ins on one code host: each `inf:forges` sign-in row carries its own `key`, the host's name for its first account and `<host>+<id>` for each further one, and `user`, the host's permanent number for the account.
The requests that name a host (`inf:forges:sign-in`, `inf:forges:sign-out`, `inf:forges:commit-identity`, `inf:forges:projects` and `inf:forges:projects-listed`) also take a row's key in its place, up to 300 characters.
A project carries `forgeAccount`, the permanent number of the account it uses, once its host holds two accounts.
`inf:repos:setup`'s clone and adopt requests take `accountChoice`, the account the person chose, which decides only when more than one account could serve the project; `inf:repos:configure`'s `forgeAccount` sent with an address on another host plays the same part.
A view that does not list this change gets each host's first account's row alone, without `key` and `user`, as before.
A computer that runs work reports its own sign-ins' rows in `inf:sign-ins:list` with the same `key` and `user`, and `inf:sign-ins:forge`, `inf:sign-ins:commit-identity` and `inf:sign-ins:forge-out` take a row's key in place of its host.
`inf:working-copy:prepare` and `inf:working-copy:move-in` name the project's `account`, and that computer's git sends the project's requests with its own sign-in to that account alone.
A computer that runs work and does not list this change is sent no account, and is not given a task whose project records one: the task waits for that computer's update.
