A paired browser takes card notifications (`docs/browser-door.md`, "Notifications").
A browser asks `inf:browsers:push-key` for the computer's public push key, which its subscription is bound to, and hands that subscription, or null once it has none, with `inf:browsers:push`.
Each is answered only on the asking browser's own connection, and refused to every other window and device.
`inf:browsers:push` answers `kept`, or why not: `off` for null, `service` for an address that is no browser push service the computer posts to, `gone` for a subscription its service already ended.
A browser in `inf:browsers:list` and the `inf:browsers` push gains the optional `notifications`: whether they are on, and when one last showed there.
A view without the change shows no notifications line on a browser's row.
A home without the change refuses both requests and says no `notifications`, and the page of a browser is always the home's own build, so no page asks one.
