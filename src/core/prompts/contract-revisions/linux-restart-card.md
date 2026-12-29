# Secrets locked after a Linux restart

The approved Linux restart plan calls for the first mate to point to the app’s own card rather than writing an unlock script.
The `secrets_locked` section of the first mate’s context is the one home of that instruction, present only while the startup lock lasts, so it adds nothing to fixed context.
