import { InfoMark } from "./InfoMark";

/** A project page row's name, with what it does in the info mark beside it. */
export function RowTitle({ title, note }: { title: string; note?: string | undefined }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--space-2)",
        fontSize: "var(--text-sm)",
        fontWeight: 500,
        color: "var(--fg-1)",
      }}
    >
      {title}
      {note && <InfoMark words={note} />}
    </div>
  );
}
