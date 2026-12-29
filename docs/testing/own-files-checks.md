# Checks that run for their own files

Linux Secrets (`linux-secrets.yml`),
the shared card page (`share-page.yml`),
the docs site (`docs-site.yml`) and the worker environments kit and journey (`worker-environments.yml`) each keep one list of their files,
the workflow's `on.pull_request.paths`.
A pull request starts each by GitHub's own filter on that list.
A pushed branch starts them through `ci.yml`:
its `journeys-list` job compares the branch's own changes,
from the change's base (`.github/actions/change-base`),
with each list (`scripts/own-files-checks.ts`) and calls the matching workflow.
GitHub's filter on a push compares it with the branch's last push, so after a rebase it would count every file main brought in.
A check whose files were not matched shows as skipped, under its caller's name such as `Branch push · Docs site`.
A change, list or diff that cannot be read starts the check.
The script reads each list without a YAML library, so keep a list a plain block of paths under `pull_request:`, with no `!` exclusion or anchor.
A newer push ends the older run.
