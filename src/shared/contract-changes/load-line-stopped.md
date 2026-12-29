# load-line-stopped

A computer's answer to the `inf:computer:load` order may carry `stopped`: its line refuses every claim because its saved holds could not be kept, with the cause and since when on that computer's wall clock.
The cause is one of `disk-full`, `not-writable`, `unreadable` and `other`.
While `stopped` is set, the home reads that computer's line as unknown, keeping its last runs, and writes one Activity line naming the computer and the cause.
An older computer whose line stopped answers the order with an error, so the home reads its line as unknown with no cause.
An older home drops the field and reads that line's runs as fresh, where before the failed order left them unknown.
