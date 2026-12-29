# Saved batch controls

A project (`RepoView`) may carry `batchAsks`: the Start now, Pause and Resume presses still to be carried out on its batches, and why the last Start now failed.
Its batch record may carry `pushing`, a combined batch whose push is under way.
A project of `batches.list` may carry `starting`, when a Start now still to form its batch was asked, and `startFailed`, when and why the last one failed.
A view from before reads past all four: it shows the waiting line as it stands until the batch opens, and no reason when a start fails.
