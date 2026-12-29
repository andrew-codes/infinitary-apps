A phone that started a call may tell the home where it plays the first mate's voice on the new request `inf:call:output`: the call's id and one of `loudspeaker`, `earpiece`, `wired`, `bluetooth` or `other`, never a device's name, at the call's start and on each change.
The home keeps it only in the call-start trace, as a line with the event `output`.
An older home answers no `inf:call:output`, so a phone sends it only to a home whose welcome lists this change, and an older phone never sends it.
