/** Lucide's chevron: onward beside a door to a page, or `back` out of one. */
export function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className="fm-shared-chevron"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={back ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
    </svg>
  );
}
