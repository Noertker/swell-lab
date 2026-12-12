import type { BathymetryConfig, BoardShapeId, SwellConfig } from "./types";
import { WAVES_PER_PLAYER } from "./heatScoring";

export interface SurfBreakPreset {
  id: string;
  name: string;
  subtitle: string;
  location: string;
  icon: string;
  swell: SwellConfig;
  bathy: BathymetryConfig;
  /** Short educational note explaining how this swell + seafloor produces this wave */
  waveScience: string;
  /** Suggested board shapes that match this break's physics */
  recommendedBoards: BoardShapeId[];
  recommendedLabel: string;
  heightJitter: number;
  periodJitter: number;
  angleJitter: number;
}

export type CompRoundBreak = Omit<SurfBreakPreset, "heightJitter" | "periodJitter" | "angleJitter">;

export const SURF_BREAK_PRESETS: SurfBreakPreset[] = [
  {
    id: "mavericks",
    name: "Mavericks",
    subtitle: "Heavy Big-Wave Right",
    location: "Half Moon Bay, CA",
    icon: "🏔️",
    swell: { height: 3.45, period: 18, angleDeg: 10, preset: "storm", barrelMode: true },
    bathy: { shape: "right-point", slope: 0.098, barDepth: 0.9, barFocus: 0.68 },
    waveScience:
      "Deep-ocean 18s North Pacific groundswell hits a sudden underwater rock shelf, shoaling fast into a massive, speeding right barrel.",
    recommendedBoards: ["gun", "shortboard"],
    recommendedLabel: "Step-Up / Shortboard",
    heightJitter: 0.25,
    periodJitter: 1,
    angleJitter: 3,
  },
  {
    id: "pleasure-point",
    name: "Pleasure Point",
    subtitle: "Log Right",
    location: "Santa Cruz, CA",
    icon: "🌅",
    swell: { height: 1.85, period: 14, angleDeg: 14, preset: "golden", barrelMode: false },
    bathy: { shape: "right-point", slope: 0.048, barDepth: 1.45, barFocus: 0.5 },
    waveScience:
      "Long-period 14s swell wrapping +14° along a gentle kelp-bed reef builds a long, glassy right wall made for classic trim and smooth carves.",
    recommendedBoards: ["longboard", "midlength"],
    recommendedLabel: "9'2\" Log / Mid-Length",
    heightJitter: 0.15,
    periodJitter: 1,
    angleJitter: 3,
  },
  {
    id: "huntington",
    name: "Huntington",
    subtitle: "A-Frame Barrels",
    location: "Huntington Beach, CA",
    icon: "⚡",
    swell: { height: 2.25, period: 13, angleDeg: 0, preset: "tropical", barrelMode: true },
    bathy: { shape: "a-frame", slope: 0.08, barDepth: 1.02, barFocus: 0.64 },
    waveScience:
      "Straight-on swell focuses over a V-shaped pier sandbar, pitching hollow A-frame barrels that peel cleanly both left and right.",
    recommendedBoards: ["shortboard", "fish"],
    recommendedLabel: "Shortboard / Twin Fish",
    heightJitter: 0.2,
    periodJitter: 1,
    angleJitter: 4,
  },
  {
    id: "san-o",
    name: "San O",
    subtitle: "Log Point",
    location: "San Onofre, CA",
    icon: "🌴",
    swell: { height: 1.5, period: 12, angleDeg: 12, preset: "glass", barrelMode: false },
    bathy: { shape: "right-point", slope: 0.036, barDepth: 1.75, barFocus: 0.45 },
    waveScience:
      "A super-mellow 0.036 slope over a deep 1.75m cobblestone bar keeps the wave soft and rolling — high-volume longboards catch it early!",
    recommendedBoards: ["longboard", "midlength"],
    recommendedLabel: "9'2\" Log / Mid-Length",
    heightJitter: 0.12,
    periodJitter: 1,
    angleJitter: 3,
  },
  {
    id: "pipeline",
    name: "Pipeline",
    subtitle: "Left Reef Barrel",
    location: "North Shore, HI",
    icon: "🔥",
    swell: { height: 2.9, period: 16, angleDeg: -13, preset: "golden", barrelMode: true },
    bathy: { shape: "left-reef", slope: 0.094, barDepth: 0.86, barFocus: 0.68 },
    waveScience:
      "Powerful 16s swell slams an abrupt 0.86m shallow coral ledge at -13°, throwing a thick, hollow left barrel right off the peak.",
    recommendedBoards: ["shortboard", "gun"],
    recommendedLabel: "Shortboard / Step-Up",
    heightJitter: 0.22,
    periodJitter: 1,
    angleJitter: 3,
  },
  {
    id: "trestles",
    name: "Trestles",
    subtitle: "Cobblestone A-Frame",
    location: "San Clemente, CA",
    icon: "✨",
    swell: { height: 2.05, period: 14, angleDeg: -2, preset: "tropical", barrelMode: false },
    bathy: { shape: "a-frame", slope: 0.062, barDepth: 1.22, barFocus: 0.56 },
    waveScience:
      "Clean 14s swell hits a symmetrical cobblestone reef, creating a playful, glassy A-frame canvas for deep bottom turns, snaps, and airs.",
    recommendedBoards: ["shortboard", "fish"],
    recommendedLabel: "Shortboard / Twin Fish",
    heightJitter: 0.18,
    periodJitter: 1,
    angleJitter: 4,
  },
  {
    id: "steamer-lane",
    name: "Steamer Lane",
    subtitle: "Right Point Barrel",
    location: "Santa Cruz, CA",
    icon: "🌀",
    swell: { height: 2.6, period: 15, angleDeg: 12, preset: "tropical", barrelMode: true },
    bathy: { shape: "right-point", slope: 0.088, barDepth: 0.92, barFocus: 0.64 },
    waveScience:
      "Consistent 15s swell refracting around a headland reef generates long, fast right walls with a makeable hollow pocket.",
    recommendedBoards: ["shortboard", "fish"],
    recommendedLabel: "Shortboard / Twin Fish",
    heightJitter: 0.2,
    periodJitter: 1,
    angleJitter: 3,
  },
  {
    id: "blacks-beach",
    name: "Blacks Beach",
    subtitle: "Canyon Beachbreak",
    location: "La Jolla, CA",
    icon: "🌊",
    swell: { height: 2.55, period: 14, angleDeg: -4, preset: "glass", barrelMode: true },
    bathy: { shape: "beachbreak", slope: 0.088, barDepth: 0.95, barFocus: 0.66 },
    waveScience:
      "A deep submarine canyon funnels swell energy onto steep shifting sandbars, creating punchy, hollow beachbreak peaks.",
    recommendedBoards: ["shortboard", "fish"],
    recommendedLabel: "Shortboard / Twin Fish",
    heightJitter: 0.2,
    periodJitter: 1,
    angleJitter: 5,
  },
  {
    id: "cloudbreak",
    name: "Cloudbreak",
    subtitle: "Long Left Tube",
    location: "Tavarua, Fiji",
    icon: "💎",
    swell: { height: 2.75, period: 16, angleDeg: -14, preset: "tropical", barrelMode: true },
    bathy: { shape: "left-reef", slope: 0.084, barDepth: 0.94, barFocus: 0.62 },
    waveScience:
      "Open-ocean 16s swell wraps -14° down a sweeping coral reef, producing ultra-long left walls that speed up into glassy tubes.",
    recommendedBoards: ["shortboard", "gun"],
    recommendedLabel: "Shortboard / Step-Up",
    heightJitter: 0.22,
    periodJitter: 1,
    angleJitter: 3,
  },
  {
    id: "ocean-beach",
    name: "Ocean Beach",
    subtitle: "Stormy Sandbars",
    location: "San Francisco, CA",
    icon: "💨",
    swell: { height: 2.7, period: 11, angleDeg: 6, preset: "storm", barrelMode: true },
    bathy: { shape: "beachbreak", slope: 0.078, barDepth: 1.06, barFocus: 0.6 },
    waveScience:
      "Shorter-period 11s storm swell packs heavy sets close together over shifting outer sandbars — duck diving and burst paddling are key!",
    recommendedBoards: ["gun", "shortboard", "fish"],
    recommendedLabel: "Step-Up / Shortboard",
    heightJitter: 0.22,
    periodJitter: 1,
    angleJitter: 5,
  },
];

export const FEATURED_SPOT_IDS = [
  "mavericks",
  "pleasure-point",
  "huntington",
  "san-o",
  "pipeline",
  "blacks-beach",
] as const;

export function getPresetById(id: string): SurfBreakPreset {
  return SURF_BREAK_PRESETS.find((p) => p.id === id) ?? SURF_BREAK_PRESETS[0];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function jitterPreset(tpl: SurfBreakPreset): CompRoundBreak {
  const dH = (Math.random() * 2 - 1) * tpl.heightJitter;
  const dP = Math.round((Math.random() * 2 - 1) * tpl.periodJitter);
  const dA = Math.round((Math.random() * 2 - 1) * tpl.angleJitter);

  const height = Number(clamp(tpl.swell.height + dH, 1.35, 3.85).toFixed(2));
  const period = clamp(tpl.swell.period + dP, 8, 19);
  const angleDeg = clamp(tpl.swell.angleDeg + dA, -22, 22);

  return {
    id: tpl.id,
    name: tpl.name,
    subtitle: tpl.subtitle,
    location: tpl.location,
    icon: tpl.icon,
    swell: {
      ...tpl.swell,
      height,
      period,
      angleDeg,
    },
    bathy: { ...tpl.bathy },
    waveScience: tpl.waveScience,
    recommendedBoards: tpl.recommendedBoards,
    recommendedLabel: tpl.recommendedLabel,
  };
}

/**
 * Generates a fresh 5-round Competition Tour where every round moves to a distinct named break
 * (varying bathymetry shape, swell size/period/angle, ocean mood & log/peeler vs barrel style).
 * Guarantees all 4 seafloor shapes plus both mellow log/glider waves and hollow barrels!
 */
export function generateCompTour(rounds = WAVES_PER_PLAYER): CompRoundBreak[] {
  const pool = [...SURF_BREAK_PRESETS];
  // Fisher-Yates shuffle
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  const shapes: BathymetryConfig["shape"][] = ["right-point", "left-reef", "a-frame", "beachbreak"];
  const chosen: SurfBreakPreset[] = [];

  // Ensure all 4 seafloor geometries appear in the 5-round tour
  for (const sh of shapes) {
    const matchIdx = pool.findIndex((t) => t.bathy.shape === sh);
    if (matchIdx >= 0) {
      chosen.push(pool.splice(matchIdx, 1)[0]);
    }
  }

  // Ensure both mellow glassy log/peeler breaks AND hollow barrel breaks are represented
  while (chosen.length < rounds && pool.length > 0) {
    const hasGlassy = chosen.some((t) => t.swell.barrelMode === false);
    const hasBarrel = chosen.some((t) => t.swell.barrelMode !== false);
    let pickIdx = 0;
    if (!hasGlassy) {
      const idx = pool.findIndex((t) => t.swell.barrelMode === false);
      if (idx >= 0) pickIdx = idx;
    } else if (!hasBarrel) {
      const idx = pool.findIndex((t) => t.swell.barrelMode !== false);
      if (idx >= 0) pickIdx = idx;
    }
    chosen.push(pool.splice(pickIdx, 1)[0]);
  }

  // Shuffle round order so Round 1 is always a fresh surprise
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }

  return chosen.map(jitterPreset);
}

export function formatBathyShape(shape: BathymetryConfig["shape"]): string {
  switch (shape) {
    case "right-point":
      return "Right Point";
    case "left-reef":
      return "Left Reef";
    case "a-frame":
      return "A-Frame";
    case "beachbreak":
      return "Beachbreak";
  }
}
