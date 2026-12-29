# Windows 11 places for a batch

Repo rule: a requested Windows 11 check can wait up to about 35 extra minutes for a batch before it joins its priority queue.
The installer build and Windows-only tests run as usual.
After the request's installer is ready, a GitHub-hosted Ubuntu job reads active merge batches and their jobs every 30 seconds, without taking a Windows 11 or Mac place.
It gives way until each batch's two fresh Windows 11 jobs have started or ended, or the batch ends, stops Windows, or has no installer check to run.
A run that still lists no jobs ten minutes after its attempt started holds nothing, since GitHub can leave such a run queued for good.
The wait has a 35-minute job limit, separate from GitHub's ordinary queue time, and a wait failure does not suppress an otherwise eligible check.
Publishing releases and release rehearsals bypass the wait and keep their queues (see [The checks](../windows.md#the-checks)).
