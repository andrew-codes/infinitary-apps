# A custom model's provider name

A custom connection's model may carry an optional `providerName` in `custom-auth.json` and in a connection file's definition, the provider the usage report names for it (`docs/custom-api.md`).
A model saved before has none and reads as having none, so the report names its protocol's provider; the check fingerprint never includes it, so no model is checked again for it.
An older app drops the field when it reads the file and keeps its proofs.
The format revision stays at 1.
