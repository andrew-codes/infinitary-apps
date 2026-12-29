/** One stop signal nobody asked for (docs/run.md, "A stop nobody asked for"), as the run's last stop keeps it and the next start tells it. */
export type UnaskedStop = {
  signal: string;
  /** When the signal came, and when the run had stopped its crew after it. */
  at: number;
  stoppedAt: number;
  /** How many came within the hour, this one included. */
  count: number;
  /** It was the one the limit keeps stopped. */
  held: boolean;
};
