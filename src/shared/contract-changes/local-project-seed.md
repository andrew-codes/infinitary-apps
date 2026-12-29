A home sends a task of a project it keeps on itself, with no origin, to a computer that runs work.
`inf:working-copy:seed` takes the optional `project` (`{ local, branch }`): that computer puts the commit in its repository for that project, `repos/local-<id>`, in place of its default workspace, and sets `branch` there to it.
`inf:working-copy:prepare` takes the optional `local`, the project whose repository the seed went into, and starts the working copy at the seed there.
`inf:working-copy:status` answers the optional `local` for a copy in such a repository, so the home keeps a leftover copy's work in that project.
A home sends `project` and `local` only to a computer that lists this change; an older computer's start waits for its update, and an older home sends neither.
