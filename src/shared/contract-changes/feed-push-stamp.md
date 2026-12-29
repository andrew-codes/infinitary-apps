# Activity's changes stamped on the push

A numbered `inf:event` push whose event changes what Activity holds carries `changesFeed: true` beside its payload, from the home's own `changesFeed` (`src/shared/feed.ts`).
A view reads Activity again on the stamp, so a new kind of Activity line needs no new build of the view.
An older view ignores the field and reads Activity again on the event types it knows.
A view meeting an older home, which lists no `feed-push-stamp`, keeps reading Activity again on the event types it knows.
