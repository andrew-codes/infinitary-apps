# The Video generation choice and its requests

The Video generation list keeps its switch and model under the settings key `video-generation`, saved only once the person changes one (`docs/video-generation.md`).
An absent or unreadable value reads as on, with the standard model; a build without the list never reads the key and leaves it as it is.

Each video request is kept in `video-requests.json` in the app's data folder, here and on a computer that runs work.
A build without videos never reads the file.
Going back to such a build leaves a video still being made uncollected, and going forward again within 7 days collects it.
