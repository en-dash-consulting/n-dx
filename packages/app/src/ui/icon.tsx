import type { CSSProperties } from "react";

/* The line drawings n-dx's own pages already use, one per idea. */
const FOLDER = "M3 6a2 2 0 012-2h4l2 3h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z";
const ICONS = {
  home: "M3 11l9-8 9 8v10H3z M9 21v-6h6v6",
  about: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10",
  pending: "M4 6h16 M4 12h16 M4 18h10",
  health: "M3 12h4l2-6 4 12 2-6h6",
  needs: "M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9 M10 21h4",
  projects: FOLDER,
  building: "M12 2l8.500 5v10L12 22l-8.500-5V7z M12 12l8.500-5 M12 12v10 M12 12L3.500 7",
  computer: "M3 4h18v12H3z M8 20h8 M12 16v4",
  usage: "M12 22a10 10 0 100-20 10 10 0 000 20z M12 7v5l3 3",
  ai: "M12 3v4 M12 17v4 M3 12h4 M17 12h4 M6 6l2.500 2.500 M15.500 15.500L18 18 M18 6l-2.500 2.500 M8.500 15.500L6 18",
  ideas: "M9 18h6 M10 21h4 M12 3a6 6 0 00-4 10.500c.8.8 1 1.500 1 2.500h6c0-1 .2-1.700 1-2.500A6 6 0 0012 3z",
  results: "M9 12l2 2 4-4 M5 4h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1z",
  plus: "M12 5v14 M5 12h14",
  close: "M6 6l12 12 M18 6L6 18",
  rail: "M4 4h16v16H4z M9 4v16",
  up: "M12 19V5 M6 11l6-6 6 6",
  down: "M6 9l6 6 6-6",
  fold: "M6 15l6-6 6 6",
  right: "M9 6l6 6-6 6",
  check: "M5 12.500l4.500 4.500L19 7.500",
  look: "M10.500 17a6.500 6.500 0 100-13 6.500 6.500 0 000 13z M15.500 15.500L21 21",
  people: "M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7z M3 20c0-4 2.500-6 6-6s6 2 6 6"
    + " M16 4.500a3.500 3.500 0 010 6 M18 14.500c2 .8 3 2.700 3 5.500",
  wrench: "M14.500 6.500a4 4 0 015-3.800L17 5.200l1.800 1.800 2.500-2.500a4 4 0 01-5.300 5L7.500 18a2 2 0 01-3-3l8.500-8.500z",
  flag: "M6 21V4 M6 5h12l-3 4 3 4H6",
  guide: "M4 5h16v11H9l-5 4z M8 9h8 M8 12.500h5",
  sun: "M12 17a5 5 0 100-10 5 5 0 000 10z M12 1v2 M12 21v2 M4.200 4.200l1.400 1.400 M18.400 18.400l1.400 1.400"
    + " M1 12h2 M21 12h2 M4.200 19.800l1.400-1.400 M18.400 5.600l1.400-1.400",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16, style }: { name: IconName; size?: number; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", ...style }}
    >
      <path d={ICONS[name]} />
    </svg>
  );
}
