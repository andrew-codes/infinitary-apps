/**
 * The run's file for its one migrated database image, named and removed by
 * tests/helpers/vitestGlobalSetup.ts and filled as the first test file that needs
 * it loads (tests/helpers/database.ts). An isolated file has a module cache of its
 * own, so without the run's image each one ran every migration again inside
 * its first case and counted that against the case's time limit. Unset in
 * watch mode, where an edited migration would leave the image stale.
 */
export const MIGRATED_DATABASE_FILE = "INFINITARY_MIGRATED_DATABASE_FILE";
