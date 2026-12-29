# A failed Android journey's pictures

An emulator journey's `picture(name)` (`Journey.kt`, `StylusJourney.kt`) writes a screenshot to the app's external files folder on the emulator, in `journey-pictures`.
When a class fails,
`scripts/android-journeys.ts` copies that folder into the class's results folder,
`android/app/build/journey-results/<class>/journey-pictures/` (`keepJourneyPictures`),
so the job's `android-journeys-job-<n>` artifact holds the pictures beside the JUnit report,
`instrument.txt` and `bridge.log`.
The copy runs as soon as the class ends, before the next class's fresh install deletes the app's files.
A passing class keeps no pictures, since the workflow keeps the results only for a failed job.
A class that took no picture copies nothing, and a copy that fails is named in the job's log and changes no outcome.

To see a change drawn only on the emulator, make its journey fail at its last step on a throwaway branch and read the pictures from that run's artifact.
