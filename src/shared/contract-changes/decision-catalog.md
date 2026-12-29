# Every decision provider, signed in or not

The Decisions view gains an optional `catalog`: every decision provider the app can ask, in a fixed order, `ready` exactly when `providers` carries it or `locked` with a closed reason code (`no-account`, `paused`, `signed-out`, `no-models`), each with the number of decision models its catalog lists.
An older view reads the view strictly, so the home leaves `catalog` out for a view whose hello lacks this change, and that view names only the providers its sign-ins reach, as before.
An older home sends no `catalog`, and a view then lists only the providers in `providers`, each as ready.
