Adds the event `stop_unasked`, which puts a line in Activity when a stop signal nobody asked for ended the first mate's run (`docs/run.md`, "A stop nobody asked for").
Its `held` says it was one stop too many within an hour, so the run stayed stopped until someone started it.
A view ignores an event type it does not know, so an older one shows no line.
