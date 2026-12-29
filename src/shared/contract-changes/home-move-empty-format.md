A moved project with no refs can name its Git object format in `objectFormat`, since it has no bundle to carry that information.
An older sender omits it and an older receiver ignores it, leaving initialization to the receiving Git's default when the project has a remote.
