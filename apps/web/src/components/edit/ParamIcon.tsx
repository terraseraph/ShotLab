// ShotLab: an icon and a soft colour per setting, so chips and the swipe list can be told apart at a glance.
// Colours are muted on purpose: amber stays the colour of "selected" and "changed".

interface Look { d: string; c: string; /** Filled (a colour swatch) rather than drawn as a line. */ f?: boolean }

const L: Record<string, Look> = {
  // Light: warm to neutral, light to dark
  exposure: { c: '#f2c55c', d: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z' },
  contrast: { c: '#cdbdf5', d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v18M12 7h4M12 11h6M12 15h6M12 19h3' },
  highlights: { c: '#f6dd8e', d: 'M4 17h16M7 13a5 5 0 0 1 10 0M12 4v2M5.6 7.6l1.4 1.4M18.4 7.6 17 9' },
  shadows: { c: '#8fa6ee', d: 'M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z' },
  whites: { c: '#efeae0', d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM12 9v6M9 12h6' },
  blacks: { c: '#9aa0aa', d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM9 12h6' },
  // Colour: each in its own hue
  temp: { c: '#f39a5b', d: 'M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0ZM12 9v7' },
  tint: { c: '#df7ad3', d: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11ZM6.5 14h11' },
  vibrance: { c: '#62d2a6', d: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11ZM18.5 4l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6Z' },
  saturation: { c: '#f07a7a', d: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11ZM9 15a3 3 0 0 0 3 3' },
  hue: { c: '#f58bbf', d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v9l7.8 4.5M12 12l-7.8 4.5' },
  wash: { c: '#eea365', d: 'M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8ZM7.5 11h.01M10 7.5h.01M15 7.5h.01' },
  // Detail & effects: cool blues, effects in their own tints
  sharpen: { c: '#7cc8f5', d: 'M12 3 21 20H3ZM12 9v5' },
  clarity: { c: '#a3d4f2', d: 'M12 3 20 12 12 21 4 12ZM12 8v8M8.5 12h7' },
  glow: { c: '#f6cf7e', d: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' },
  halation: { c: '#f08a5d', d: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Z' },
  grain: { c: '#c9c3b8', d: 'M6 6h.01M12 5h.01M18 7h.01M9 10h.01M15 11h.01M5 14h.01M11 15h.01M18 16h.01M8 19h.01M14 19h.01' },
  // Grain sub-settings: size = a big and a small speck; roughness = a jagged wave
  grainSize: { c: '#c9c3b8', d: 'M8 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM17 15h.01M17.5 7h.01M15 19h.01' },
  grainRough: { c: '#c9c3b8', d: 'M3 14l3-4 3 5 3-6 3 7 3-5 3 3' },
  fringe: { c: '#8f9cf7', d: 'M9 5a7 7 0 1 0 0 14M15 5a7 7 0 1 1 0 14' },
  flare: { c: '#f7d38a', d: 'M6 7a2 2 0 1 0 0 .01M6 7l12 10M13 12.8a1.5 1.5 0 1 0 0 .01M18 17a3 3 0 1 0 0 .01' },
  match: { c: '#f58bbf', d: 'M8 8a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM16 6a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z' },
  // Colour tools and Tonal focus
  wbpick: { c: '#e8e2d4', d: 'm2 22 1-1h3l9-9M3 21v-3l9-9M14.5 5.5l4 4M17 3a2.1 2.1 0 0 1 3 3l-2 2-3-3 2-2Z' },
  mixer: { c: '#f58bbf', d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v9l7.8 4.5M12 12l-7.8 4.5' },
  focus: { c: '#f2c55c', d: 'M12 3v2M5.6 5.6 7 7M18.4 5.6 17 7M6 15a6 6 0 0 1 12 0ZM3 19h18' },
  focusDarken: { c: '#8fa6ee', d: 'M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z' },
  focusDesat: { c: '#9aa0aa', d: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11ZM7 17 17 7' },
  // Looks: colour pop (accent colours brighter)
  pop: { c: '#ef7fb8', d: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11ZM18 3l.7 1.8L20.5 5.5l-1.8.7L18 8l-.7-1.8-1.8-.7 1.8-.7Z' },
  vignette: { c: '#b9ae9e', d: 'M3 5h18v14H3zM12 8.5c-3 0-5 1.6-5 3.5s2 3.5 5 3.5 5-1.6 5-3.5-2-3.5-5-3.5Z' },
  midpoint: { c: '#b9ae9e', d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 11.5v1' },
  texture: { c: '#d8b07a', d: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z' },
  dehaze: { c: '#9fc6e8', d: 'M3 8h12M7 12h14M3 16h12M18 6l3-3M18 3l3 3' },
  sens: { c: '#7fd0c8', d: 'M4 20 10 8l4 6 2-3 4 9M4 4h4M4 4v4' },
  feather: { c: '#c9bea9', d: 'M20 4C11 4 6 9 6 18M6 18l-2 2M20 4c0 6-4 11-11 11M14 7l-5 5' },
  nrLuma: { c: '#9fdc82', d: 'M6 6h.01M12 6h.01M18 6h.01M9 10h.01M15 10h.01M6 14h.01M12 14h.01M18 14h.01M9 18h.01M15 18h.01' },
  nrColor: { c: '#de94d6', d: 'M7 7a2 2 0 1 0 0 .01M17 7a2 2 0 1 0 0 .01M12 12a2 2 0 1 0 0 .01M7 17a2 2 0 1 0 0 .01M17 17a2 2 0 1 0 0 .01' },
  // Mixer bands (colour swatches), Grade, Curve regions, Flare size, AI Denoise amount
  red: { c: '#ff5a5a', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  orange: { c: '#ff9b3d', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  yellow: { c: '#f2d43d', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  green: { c: '#4fcf6a', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  aqua: { c: '#3fd6cf', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  blue: { c: '#5b8cff', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  purple: { c: '#a66bff', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  magenta: { c: '#ff5fc8', f: true, d: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z' },
  gAmount: { c: '#f07a7a', d: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11ZM9 15a3 3 0 0 0 3 3' },
  gLum: { c: '#f2c55c', d: 'M12 4v2M12 18v2M4 12h2M18 12h2M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z' },
  balance: { c: '#cdbdf5', d: 'M12 4v16M5 8h14M5 8l-2 6h4ZM19 8l-2 6h4Z' },
  pShadows: { c: '#8fa6ee', d: 'M3 20h18M4 20c2-9 5-10 8-10' },
  pDarks: { c: '#a3b5e8', d: 'M3 20h18M4 20c3-9 6-12 10-12' },
  pLights: { c: '#e3d18a', d: 'M3 20h18M6 20c3-10 7-13 12-13' },
  pHighlights: { c: '#f6dd8e', d: 'M3 20h18M8 20c3-9 6-12 12-13' },
  flareSize: { c: '#f7d38a', d: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z' },
  aiDn: { c: '#9fdc82', d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z' },
  // Crop group: the strip's settings
  straighten: { c: '#f2b134', d: 'M3 15l18-6M3 19h18' },
  pv: { c: '#9fd0ff', d: 'M7 4h10l3 16H4z' },
  ph: { c: '#9fd0ff', d: 'M4 7v10l16 3V4z' },
  prot: { c: '#9fd0ff', d: 'M20 12a8 8 0 1 1-3-6.2M20 4v5h-5' },
  pasp: { c: '#9fd0ff', d: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM9 8h6M9 16h6' },
  psc: { c: '#9fd0ff', d: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 9h6v6H9z' },
  constrain: { c: '#9fd0ff', d: 'M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4M9 12l2 2 4-4' },
  ldist: { c: '#c79bff', d: 'M5 5c4 3 10 3 14 0M5 19c4-3 10-3 14 0M5 5c3 4 3 10 0 14M19 5c-3 4-3 10 0 14' },
  lvig: { c: '#c79bff', d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z' },
  lcaR: { c: '#ff8a8a', d: 'M8 4 4 20M13 4 9 20M18 6l-3 12' },
  lcaB: { c: '#6db6ff', d: 'M16 4l4 16M11 4l4 16M6 6l3 12' },
  // Local and brush
  size: { c: '#c8c8c8', d: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5' },
  blur: { c: '#93b8f5', d: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 3.5a8.5 8.5 0 1 0 0 17' },
  stretch: { c: '#c8c8c8', d: 'M12 6c-5 0-9 2.7-9 6s4 6 9 6 9-2.7 9-6-4-6-9-6ZM7 12h10' },
  angle: { c: '#c8c8c8', d: 'M4 20h16M4 20 16 6M11 20a7 7 0 0 0-2.5-5.4' },
  bsize: { c: '#c8c8c8', d: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z' },
  bstr: { c: '#f2c55c', d: 'M13 3 5 13h6l-1 8 8-10h-6Z' },
  strength: { c: '#f2c55c', d: 'M13 3 5 13h6l-1 8 8-10h-6Z' },
  rfeather: { c: '#c9bea9', d: 'M20 4C11 4 6 9 6 18M6 18l-2 2M20 4c0 6-4 11-11 11M14 7l-5 5' },
  bsoft: { c: '#c9bea9', d: 'M20 4C11 4 6 9 6 18M6 18l-2 2M20 4c0 6-4 11-11 11M14 7l-5 5' },
  // Range: from / to = the low and high end of a bar, smooth = a soft ramp, range = a span between two ticks
  rlo: { c: '#8fa6ee', d: 'M5 4v16M5 12h14M9 8l-4 4 4 4' },
  rhi: { c: '#f6dd8e', d: 'M19 4v16M19 12H5M15 8l4 4-4 4' },
  rsoft: { c: '#c9bea9', d: 'M3 17h4c4 0 6-10 10-10h4M3 21h18' },
  rrange: { c: '#7fd0c8', d: 'M4 6v12M20 6v12M4 12h16M8 9l-4 3 4 3M16 9l4 3-4 3' },
  soft: { c: '#c9bea9', d: 'M20 4C11 4 6 9 6 18M6 18l-2 2M20 4c0 6-4 11-11 11M14 7l-5 5' }
}

/** The setting's soft colour (a neutral grey for anything without one). */
export const paramColour = (key: string): string => L[key]?.c ?? '#a9a59d'

export function ParamIcon({ k, size = 14, className = '' }: { k: string; size?: number; className?: string }) {
  const look = L[k]
  if (!look) return null
  return (
    <svg className={`pi ${className}`} width={size} height={size} viewBox="0 0 24 24" fill={look.f ? look.c : 'none'} stroke={look.c} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={look.d} />
    </svg>
  )
}
