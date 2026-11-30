// One coherent set of square-capped 2px line icons (24px grid).
import type { ReactNode, SVGProps } from 'react';

const P: Record<string, ReactNode> = {
  home: <path d="M3 11 12 4l9 7v9h-6v-6H9v6H3z" />,
  learn: <><path d="M3 5h7v15H3zM14 5h7v15h-7z" /><path d="M6 9h1M17 9h1" /></>,
  practice: <><path d="M4 4h16v16H4z" /><path d="M8 12l3 3 5-6" /></>,
  revision: <><path d="M4 12a8 8 0 1 0 3-6.3" /><path d="M4 4v4h4" /><path d="M12 8v4l3 2" /></>,
  explore: <><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z" /><path d="m16 16 5 5" /></>,
  notebook: <><path d="M5 3h13v18H5z" /><path d="M9 3v18M12 8h3M12 12h3" /></>,
  analytics: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  plan: <><path d="M3 5h18v16H3z" /><path d="M3 10h18M8 3v4M16 3v4" /><path d="M7 14h2M11 14h2M15 14h2M7 17h2" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><path d="M14 4h4v6h-4zM6 14h4v6H6z" /></>,
  play: <path d="M7 4v16l13-8z" />,
  check: <path d="m4 12 5 5L20 6" />,
  x: <path d="M5 5l14 14M19 5 5 19" />,
  right: <path d="M4 12h15M13 6l6 6-6 6" />,
  left: <path d="M20 12H5M11 6l-6 6 6 6" />,
  clock: <><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" /><path d="M12 7v5l3 3" /></>,
  flag: <path d="M5 21V4h12l-2 4 2 4H5" />,
  download: <path d="M12 3v12M6 10l6 6 6-6M4 21h16" />,
  upload: <path d="M12 21V9M6 14l6-6 6 6M4 3h16" />,
  trash: <path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15" />,
  menu: <path d="M3 6h18M3 12h18M3 18h18" />,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  target: <><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" /><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" /><path d="M12 12h.01" /></>,
  alert: <><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17h.01" /></>,
  info: <><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" /><path d="M12 11v6M12 7h.01" /></>,
  layers: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
  minus: <path d="M5 12h14" />,
  database: <><path d="M4 5c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" focusable="false" {...rest}>
      {P[name]}
    </svg>
  );
}
