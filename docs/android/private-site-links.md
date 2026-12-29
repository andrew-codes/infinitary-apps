# Links to listed private sites

Plain http to a name on the captain's Private sites list links in a card and its thread,
as on the iPhone:
`PhoneSession.privateSites` reads the list once per welcome and follows the `inf:browser:private-sites` push,
`CardBack` passes it to `linkedWords`,
and `CardBody` sends it to the shared card host,
whose `isSafeCardHref` gates a body's press.
