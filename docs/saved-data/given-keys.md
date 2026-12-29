# Keys given from Secrets

A kept secret handed to a service (`docs/secrets.md`, "The other places a key goes") is a vault record of that service's own kind with `source`, as in `connection-key-source.md`.
Web search, decision models, the live voice, the reporting connection, Discord, Google and code hosts name it by reference where they name a typed key's, so an older build reads those files as before.

A custom API connection names its entries under `kept` in `custom-auth.json`, with `key` and a secret header's `value` left empty, and each record carries `consumer: "custom-api"`.
A file written before has no `kept` and reads the same.
An older build finds no key there, so the connection fails until one is typed.
Its check refuses the record, so that build leaves it out of Secrets, never forgets it, and makes no recovery archive while one exists.

An MCP server's own app waits in `integrations/mcp-given-apps.json`, and `integrations/mcp-sign-in-raw-keys.json` names the sign-ins whose app secret is kept as it was given.
Both are 0600 and there only while they name something, and an older build reads neither.
It asks for the app's secret when it adds such a server, and a sign-in marked raw whose server takes Basic is refused at its next renewal there, until the person signs in again.
A damaged `mcp-given-apps.json` is left as it is, and no app is given while it cannot be read.
