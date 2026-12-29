import type { ReactNode } from "react";
import type { PhoneTab } from "./phoneStore";

/** The phone bar's marks, drawn as the app's other icons are: Lucide shapes on a 24-unit grid at 1.5 px lines. */
function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const TAB_ICONS: Record<PhoneTab, ReactNode> = {
  home: (
    <Icon>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" />
      <path d="M10 21v-6h4v6" />
    </Icon>
  ),
  tasks: (
    <Icon>
      <path d="m3 7 2 2 3-3.5M3 17l2 2 3-3.5" />
      <path d="M12 7h9M12 17h9" />
    </Icon>
  ),
  activity: (
    <Icon>
      <path d="M2 12h4l3-8 5 16 3-8h5" />
    </Icon>
  ),
  panels: (
    <Icon>
      <rect x="3" y="4" width="18" height="7" rx="1.5" />
      <rect x="3" y="15" width="8" height="5" rx="1.5" />
      <rect x="15" y="15" width="6" height="5" rx="1.5" />
    </Icon>
  ),
};

/** The system filter symbol's shape: three shortening lines in a circle, solid while a project is focused. */
export function FilterIcon({ on }: { on: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="9.5"
        fill={on ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M7.5 9.5h9M9.5 12.5h5M11 15.5h2"
        stroke={on ? "var(--on-accent)" : "currentColor"}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export const CHEVRON = (
  <Icon size={16}>
    <path d="m9 6 6 6-6 6" />
  </Icon>
);
export const CHECK = (
  <Icon size={18}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);
export const CLOSE = (
  <Icon size={18}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Icon>
);
export const COMPUTER = (
  <Icon>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </Icon>
);

export const INFO = (
  <Icon size={16}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Icon>
);
