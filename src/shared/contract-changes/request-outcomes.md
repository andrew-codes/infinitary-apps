A view's request that sends a message may name `once`, an id of its own that no other request has, and a view whose connection dropped before the answer came asks `{ "t": "outcome", "id": …, "of": <once> }` on its next connection.
The home answers that question with the request's own `result`, once it has one, under the question's id, or refuses it with `missed: "never"` when the request never reached it, and then never carries that request out, however late it still arrives.
`missed: "forgotten"` says the home carried the request out and no longer keeps what it answered.
A view names `once` only to a home that lists this change, and asks only the run of the home it sent the request to; to any other home a request in flight when the connection drops is refused with nothing known of it, as before.
A home without this change reads no `once` field, and a view without it, such as a phone, sends none and is answered as before.
