# Play commits while Google reviews

Every commit the Android release makes to Google Play, the upload's, the listing's and a move's, sends `changesInReviewBehavior` `ERROR_IF_IN_REVIEW`.
While Google reviews earlier changes,
such as a production release,
Play then refuses the commit and keeps that review running;
without the value,
Play cancels the review and sends everything for review again.
The refused job fails with Play's reason and deletes its edit, so Play keeps nothing of it, and a new request goes once Google decides.

Gradle Play Publisher's own commit cannot send that value, so `android/app/build.gradle.kts` sets `play.commit` to false.
The plugin then leaves its edit open,
with the edit's id in `android/app/build/gpp/`,
and the next step of the job,
`node scripts/android-release.ts commit upload` or `commit listing`,
commits it and removes that folder,
since the plugin reopens an edit the folder still names.
A move commits through the script itself.

`android.yml`'s checks job runs `node scripts/android-play-handover.ts`,
which runs the plugin's listing and upload tasks and the release script's commit against a stand-in for Play on the runner,
reached through a proxy that answers for Play's host,
with a made-up service account.
It fails when the plugin commits its own edit, leaves none for the script, or the script's commit lacks `ERROR_IF_IN_REVIEW`, so a plugin upgrade that changes the handover fails before any upload.
It sends nothing to Google.
