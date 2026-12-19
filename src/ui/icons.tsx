import type { SVGProps } from 'react';

/**
 * Original 24×24 line icons (stroke = currentColor). Replace every emoji in the UI.
 */
type P = SVGProps<SVGSVGElement> & { size?: number };

const paths: Record<string, JSX.Element> = {
  fuel: (
    <>
      <path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" />
      <path d="M3 21h13M7 8h5" />
      <path d="M15 10h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3" />
    </>
  ),
  wrench: <path d="M14.5 5.5a4 4 0 0 0 4.9 5L21 12l-9 9-3-3 9-9-1.5-1.6a4 4 0 0 0-5-4.9l2.6 2.6-2.3 2.3L8.2 4.8" />,
  health: <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" />,
  cash: (
    <>
      <rect x="2.5" y="6" width="19" height="12" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9v6M18 9v6" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  flag: <path d="M5 21V4h11l-1.5 4L16 12H5" />,
  pin: (
    <>
      <path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" />
    </>
  ),
  car: (
    <>
      <path d="M3 16v-4l2.2-5.2A2 2 0 0 1 7 5.5h10a2 2 0 0 1 1.8 1.3L21 12v4" />
      <path d="M2.5 16h19v2.5h-19zM3.5 12h17" />
      <circle cx="7" cy="16" r="1.8" />
      <circle cx="17" cy="16" r="1.8" />
    </>
  ),
  taxi: (
    <>
      <path d="M3 16v-4l2.2-5.2A2 2 0 0 1 7 5.5h10a2 2 0 0 1 1.8 1.3L21 12v4H3z" />
      <path d="M9.5 5.5V3h5v2.5M3.5 12h17" />
      <circle cx="7" cy="16.5" r="1.8" />
      <circle cx="17" cy="16.5" r="1.8" />
    </>
  ),
  box: (
    <>
      <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
      <path d="M3 7.5 12 12l9-4.5M12 12v9M7.5 5.2l9 4.5" />
    </>
  ),
  parking: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" />
      <path d="M9.5 17V7h3.5a3 3 0 0 1 0 6H9.5" />
    </>
  ),
  timer: (
    <>
      <circle cx="12" cy="13.5" r="7.5" />
      <path d="M12 9.5v4l2.5 2.5M9.5 2.5h5M19 5.5l1.5 1.5" />
    </>
  ),
  wave: <path d="M2 9c2.5 0 2.5-2.5 5-2.5S9.5 9 12 9s2.5-2.5 5-2.5S19.5 9 22 9M2 15c2.5 0 2.5-2.5 5-2.5s2.5 2.5 5 2.5 2.5-2.5 5-2.5 2.5 2.5 5 2.5M2 21h20" />,
  cap: (
    <>
      <path d="M2 9.5 12 5l10 4.5-10 4.5z" />
      <path d="M6 11.5V16c2 2 10 2 12 0v-4.5M21 10v5" />
    </>
  ),
  arrowL: <path d="M14 5 7 12l7 7" />,
  arrowR: <path d="m10 5 7 7-7 7" />,
  indL: <path d="M3 12l7-7v4h11v6H10v4z" />,
  indR: <path d="M21 12l-7-7v4H3v6h11v4z" />,
  beam: (
    <>
      <path d="M10 5.5C6 5.5 4 8.5 4 12s2 6.5 6 6.5z" />
      <path d="M13 7.5h8M13 10.5h8M13 13.5h8M13 16.5h8" />
    </>
  ),
  hazard: <path d="M12 3.5 21.5 20h-19zM12 10v4.5M12 17.2v.3" />,
  warning: <path d="M12 3.5 21.5 20h-19zM12 10v4.5M12 17.2v.3" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.3" />
    </>
  ),
  check: <path d="m4.5 12.5 4.5 4.5 10.5-10.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  save: (
    <>
      <path d="M4 4h13l3 3v13H4z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2" y="6" width="20" height="12" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </>
  ),
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  map: <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20" />,
  camera: (
    <>
      <path d="M3 7.5h4l1.5-2.5h7L17 7.5h4V19H3z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  cloud: <path d="M7 18.5h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6-1.2A4.6 4.6 0 0 0 7 18.5z" />,
  rain: (
    <>
      <path d="M7 15h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6-1.2A4.6 4.6 0 0 0 7 15z" />
      <path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3" />
    </>
  ),
  fog: <path d="M3 8h18M5 12h14M3 16h18M7 20h10" />,
  dust: <path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8" />,
  food: <path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 21V3c-2.5 1.5-3.5 4-3.5 8h3.5" />,
  bag: (
    <>
      <path d="M4.5 8h15l-1 13h-13z" />
      <path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10" />
    </>
  ),
  cross: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" />
      <path d="M12 7.5v9M7.5 12h9" />
    </>
  ),
  mosque: <path d="M4 21V11h16v10M12 3c-3 2-5 4-5 8h10c0-4-2-6-5-8zM2 21h20M2 21V8M22 21V8M10 21v-4a2 2 0 0 1 4 0v4" />,
  bank: <path d="M3 9.5 12 4l9 5.5M4.5 9.5h15M6 10v8M10 10v8M14 10v8M18 10v8M3 20.5h18" />,
  tree: <path d="M12 21v-6M12 15c-4 0-6.5-2.5-6.5-5.5S8 3 12 3s6.5 3.5 6.5 6.5S16 15 12 15zM9 21h6" />,
  star: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1-4.4-4.3 6.1-.9z" />,
  school: <path d="M3 21V10l9-6 9 6v11M3 21h18M9 21v-6h6v6M12 10.5v.01" />,
  landmark: <path d="M12 2.5 13.5 7h-3zM9 21V9.5h6V21M6 21v-6h3M15 15h3v6M4 21h16" />,
  route: (
    <>
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" />
    </>
  ),
  play: <path d="M7 4.5v15l12-7.5z" />,
  resume: <path d="M7 4.5v15l12-7.5z" />,
  exit: <path d="M14 4h6v16h-6M10 8l-4 4 4 4M6 12h11" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />,
  locate: (
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" />
      <path d="M12 1.5v3.5M12 19v3.5M1.5 12H5M19 12h3.5" />
    </>
  ),
  turnL: <path d="M17 21v-8a4 4 0 0 0-4-4H6M10 5 6 9l4 4" />,
  turnR: <path d="M7 21v-8a4 4 0 0 1 4-4h7M14 5l4 4-4 4" />,
  slightL: <path d="M15 21v-6.5a4 4 0 0 0-1.2-2.8L7 5M7 11V5h6" />,
  slightR: <path d="M9 21v-6.5a4 4 0 0 1 1.2-2.8L17 5M17 11V5h-6" />,
  straight: <path d="M12 21V4M6 10l6-6 6 6" />,
  uturn: <path d="M8 21V9a4.5 4.5 0 0 1 9 0v6M13 11l4 4 4-4" />,
  arrive: (
    <>
      <path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  signal: (
    <>
      <rect x="8" y="2.5" width="8" height="19" />
      <circle cx="12" cy="7" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="12" cy="17" r="1.6" />
    </>
  ),
};

export type IconName = keyof typeof paths;

export function Icon({ name, size, className, ...rest }: P & { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={`icon ${className ?? ''}`}
      width={size}
      height={size}
      aria-hidden="true"
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}

export function stepIconName(type: string | undefined): IconName {
  return (
    ({ left: 'turnL', right: 'turnR', 'slight-left': 'slightL', 'slight-right': 'slightR', uturn: 'uturn', straight: 'straight', arrive: 'arrive' } as Record<string, IconName>)[type ?? ''] ?? 'straight'
  );
}

export function weatherIconName(w: string): IconName {
  return ({ sunny: 'sun', cloudy: 'cloud', fog: 'fog', rain: 'rain', dust: 'dust' } as Record<string, IconName>)[w] ?? 'sun';
}

export function missionIconName(t: string): IconName {
  return ({ taxi: 'taxi', delivery: 'box', parking: 'parking', timetrial: 'timer', coastal: 'wave', school: 'cap' } as Record<string, IconName>)[t] ?? 'target';
}
