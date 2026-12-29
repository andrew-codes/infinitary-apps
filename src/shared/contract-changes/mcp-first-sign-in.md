# An MCP server row's first sign-in

An integration row gains `firstSignIn` beside `signIn` when a web MCP server that has never signed in refused a request for want of a key, so its row offers Sign in rather than Sign in again.
`inf:integrations:sign-in-again` signs such a row in for the first time.
An older side ignores the new field and words the row as a sign-in again.
