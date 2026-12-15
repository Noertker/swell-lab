import type {
  BathymetryConfig,
  BoardBottomContour,
  BoardConfig,
  BoardFinSetup,
  BoardPerformanceProfile,
  BoardRailProfile,
  BoardShapeId,
  BoardTailStyle,
  CatchDifficulty,
  ControlInput,
  GameMode,
  PaddleMetrics,
  SurferSimState,
  SurferStats,
  SwellConfig,
  WaveClassification,
} from "./types";
import {
  classifyWave,
  getHeroWaveKinematics,
  getHeroWaveState,
  getNextApproachingWaveInfo,
  sampleWaveField,
} from "./waveField";
import { evaluateWaveScore } from "./heatScoring";

const G = 9.81;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export interface BoardPresetSpec {
  id: BoardShapeId;
  name: string;
  tagline: string;
  defaultVolumeL: number;
  defaultLengthFt: number;
  defaultWidthIn: number;
  defaultThicknessIn: number;
  defaultRocker: number;
  defaultNoseRocker: number;
  defaultTailRocker: number;
  defaultColor: string;
  defaultRailColor: string;
  /** Inherent planing hull lift coefficient (flat/wide hulls generate strong forward lift thrust!) */
  baseLiftCoeff: number;
  /** Rail carving responsiveness baseline while riding */
  turnAgility: number;
  /** Nose width factor for visual mesh & pearl sensitivity */
  noseWidth: number;
  tailWidth: number;
  tailStyle: BoardTailStyle;
  bottomContour: BoardBottomContour;
  railProfile: BoardRailProfile;
  fins: BoardFinSetup;
}

export const BOARD_PRESETS: Record<BoardShapeId, BoardPresetSpec> = {
  shortboard: {
    id: "shortboard",
    name: "Performance Shortboard",
    tagline: "Low volume, high rocker — tight pocket turns, explosive airs & steep late drops",
    defaultVolumeL: 28,
    defaultLengthFt: 5.9,
    defaultWidthIn: 18.8,
    defaultThicknessIn: 2.35,
    defaultRocker: 0.76,
    defaultNoseRocker: 0.78,
    defaultTailRocker: 0.74,
    defaultColor: "#f8fafc",
    defaultRailColor: "#cbd5e1",
    baseLiftCoeff: 0.86,
    turnAgility: 1.32,
    noseWidth: 0.42,
    tailWidth: 0.52,
    tailStyle: "squash",
    bottomContour: "single",
    railProfile: "pinched",
    fins: "thruster",
  },
  fish: {
    id: "fish",
    name: "Retro Twin Fish",
    tagline: "Wide flat planing hull & twin keels — instant glide, skatey drift & down-the-line speed",
    defaultVolumeL: 36,
    defaultLengthFt: 5.7,
    defaultWidthIn: 20.8,
    defaultThicknessIn: 2.55,
    defaultRocker: 0.28,
    defaultNoseRocker: 0.32,
    defaultTailRocker: 0.24,
    defaultColor: "#fbbf24",
    defaultRailColor: "#d97706",
    baseLiftCoeff: 1.38,
    turnAgility: 1.15,
    noseWidth: 0.72,
    tailWidth: 0.78,
    tailStyle: "swallow",
    bottomContour: "double",
    railProfile: "medium",
    fins: "twin",
  },
  midlength: {
    id: "midlength",
    name: "Mid-Length Egg",
    tagline: "Balanced volume & smooth waterline glide — early entry with clean rail-to-rail flow",
    defaultVolumeL: 48,
    defaultLengthFt: 7.0,
    defaultWidthIn: 21.2,
    defaultThicknessIn: 2.75,
    defaultRocker: 0.45,
    defaultNoseRocker: 0.48,
    defaultTailRocker: 0.42,
    defaultColor: "#38bdf8",
    defaultRailColor: "#0284c7",
    baseLiftCoeff: 1.22,
    turnAgility: 0.96,
    noseWidth: 0.76,
    tailWidth: 0.64,
    tailStyle: "round",
    bottomContour: "double",
    railProfile: "medium",
    fins: "thruster",
  },
  longboard: {
    id: "longboard",
    name: "Classic 9'2\" Log",
    tagline: "High volume & long hull speed — effortless paddle entry & sweeping single-fin trim",
    defaultVolumeL: 74,
    defaultLengthFt: 9.2,
    defaultWidthIn: 22.8,
    defaultThicknessIn: 3.05,
    defaultRocker: 0.22,
    defaultNoseRocker: 0.26,
    defaultTailRocker: 0.18,
    defaultColor: "#f43f5e",
    defaultRailColor: "#be123c",
    baseLiftCoeff: 1.34,
    turnAgility: 0.68,
    noseWidth: 0.92,
    tailWidth: 0.66,
    tailStyle: "round",
    bottomContour: "flat",
    railProfile: "soft",
    fins: "single",
  },
  gun: {
    id: "gun",
    name: "Big-Wave Step-Up",
    tagline: "Long narrow pin-tail & high entry rocker — locked-in high-speed control on heavy walls",
    defaultVolumeL: 44,
    defaultLengthFt: 7.5,
    defaultWidthIn: 19.2,
    defaultThicknessIn: 2.75,
    defaultRocker: 0.73,
    defaultNoseRocker: 0.82,
    defaultTailRocker: 0.64,
    defaultColor: "#a7f3d0",
    defaultRailColor: "#059669",
    baseLiftCoeff: 1.04,
    turnAgility: 0.9,
    noseWidth: 0.48,
    tailWidth: 0.36,
    tailStyle: "pin",
    bottomContour: "single",
    railProfile: "pinched",
    fins: "thruster",
  },
};

export interface ResolvedBoardConfig {
  shape: BoardShapeId;
  volumeL: number;
  lengthFt: number;
  widthIn: number;
  thicknessIn: number;
  rocker: number;
  noseRocker: number;
  tailRocker: number;
  noseWidth: number;
  tailWidth: number;
  tailStyle: BoardTailStyle;
  bottomContour: BoardBottomContour;
  railProfile: BoardRailProfile;
  fins: BoardFinSetup;
  color: string;
  railColor: string;
}

/**
 * Estimates realistic surfboard volume (liters) from shaping dimensions & rail/outline fullness.
 */
export function estimateVolumeFromDims(
  lengthFt: number,
  widthIn: number,
  thicknessIn: number,
  noseWidth: number,
  tailWidth: number,
  railProfile: BoardRailProfile,
): number {
  const lenDm = lengthFt * 3.048;
  const widDm = widthIn * 0.254;
  const thkDm = thicknessIn * 0.254;
  const outlineFill = 0.51 + (noseWidth + tailWidth - 1.0) * 0.085;
  const railFill = railProfile === "soft" ? 1.08 : railProfile === "pinched" ? 0.91 : 1.0;
  return clamp(Math.round(lenDm * widDm * thkDm * outlineFill * railFill * 10) / 10, 20, 92);
}

/**
 * Builds a complete BoardConfig populated with every default shaping parameter for a preset.
 */
export function createBoardFromPreset(shape: BoardShapeId): BoardConfig {
  const spec = BOARD_PRESETS[shape];
  return {
    shape,
    volumeL: spec.defaultVolumeL,
    lengthFt: spec.defaultLengthFt,
    widthIn: spec.defaultWidthIn,
    thicknessIn: spec.defaultThicknessIn,
    rocker: spec.defaultRocker,
    noseRocker: spec.defaultNoseRocker,
    tailRocker: spec.defaultTailRocker,
    noseWidth: spec.noseWidth,
    tailWidth: spec.tailWidth,
    tailStyle: spec.tailStyle,
    bottomContour: spec.bottomContour,
    railProfile: spec.railProfile,
    fins: spec.fins,
    color: spec.defaultColor,
    railColor: spec.defaultRailColor,
  };
}

/**
 * Resolves any partial/legacy BoardConfig into full concrete shaping dimensions & specs.
 */
export function resolveBoardConfig(board: BoardConfig): ResolvedBoardConfig {
  const spec = BOARD_PRESETS[board.shape];
  const rocker = clamp(board.rocker, 0.1, 1.0);
  const noseBias = spec.defaultNoseRocker - spec.defaultRocker;
  const tailBias = spec.defaultTailRocker - spec.defaultRocker;
  const noseRocker = clamp(
    board.noseRocker !== undefined ? board.noseRocker : rocker + noseBias,
    0.1,
    1.0,
  );
  const tailRocker = clamp(
    board.tailRocker !== undefined ? board.tailRocker : rocker + tailBias,
    0.1,
    1.0,
  );
  return {
    shape: board.shape,
    volumeL: clamp(board.volumeL, 20, 92),
    lengthFt: clamp(board.lengthFt, 5.0, 9.8),
    widthIn: clamp(board.widthIn ?? spec.defaultWidthIn, 17.5, 23.5),
    thicknessIn: clamp(board.thicknessIn ?? spec.defaultThicknessIn, 2.0, 3.4),
    rocker: (noseRocker + tailRocker) * 0.5,
    noseRocker,
    tailRocker,
    noseWidth: clamp(board.noseWidth ?? spec.noseWidth, 0.3, 0.98),
    tailWidth: clamp(board.tailWidth ?? spec.tailWidth, 0.28, 0.9),
    tailStyle: board.tailStyle ?? spec.tailStyle,
    bottomContour: board.bottomContour ?? spec.bottomContour,
    railProfile: board.railProfile ?? spec.railProfile,
    fins: board.fins ?? spec.fins,
    color: board.color || spec.defaultColor,
    railColor: board.railColor || spec.defaultRailColor,
  };
}

/**
 * Computes full hydrodynamic riding/turning/air performance characteristics from every
 * surfboard shaping parameter + surfer weight. Used directly by both the physics engine
 * and the Shaping Room live telemetry display!
 */
export function calculateBoardPerformance(
  board: BoardConfig,
  surfer: SurferStats,
): BoardPerformanceProfile {
  const cfg = resolveBoardConfig(board);
  const buoyancyRatio = cfg.volumeL / Math.max(45, surfer.weightKg);

  // Planing surface area proxy (length * beam * outline fullness)
  const widthNorm = (cfg.widthIn - 17.5) / 6.0; // 0..1
  const outlineFullness = 0.5 * (cfg.noseWidth + cfg.tailWidth);
  const planingArea = clamp(
    (cfg.lengthFt / 6.0) * (0.72 + widthNorm * 0.38) * (0.78 + outlineFullness * 0.36),
    0.65,
    2.25,
  );

  // Contour hydrodynamics
  const contourDragMult =
    cfg.bottomContour === "single"
      ? 0.92
      : cfg.bottomContour === "flat"
        ? 0.96
        : cfg.bottomContour === "double"
          ? 0.97
          : 1.03; // vee
  const contourTurnBoost =
    cfg.bottomContour === "vee"
      ? 0.11
      : cfg.bottomContour === "double"
        ? 0.06
        : cfg.bottomContour === "single"
          ? 0.02
          : -0.04;
  const contourEarlyPlane =
    cfg.bottomContour === "flat" ? -0.22 : cfg.bottomContour === "single" ? -0.14 : 0;

  // Fin hydrodynamics
  const finDragMult =
    cfg.fins === "twin"
      ? 0.87
      : cfg.fins === "single"
        ? 0.91
        : cfg.fins === "quad"
          ? 0.94
          : 1.03; // thruster
  const finHoldBase =
    cfg.fins === "quad"
      ? 9.4
      : cfg.fins === "thruster"
        ? 8.6
        : cfg.fins === "single"
          ? 7.8
          : 5.2; // twin: lively & drifty!

  // Planing threshold speed (lower = planes earlier in small/soft surf!)
  const avgRocker = (cfg.noseRocker + cfg.tailRocker) * 0.5;
  const vPlaneMs = clamp(
    3.55 -
      planingArea * 0.78 -
      (cfg.tailWidth - 0.5) * 0.45 -
      Math.min(0.75, Math.max(0, buoyancyRatio - 0.32)) * 0.62 +
      avgRocker * 0.92 +
      contourEarlyPlane,
    1.55,
    3.8,
  );

  // Trim / cruising planing drag (re-centered to honest real-water resistance so boards
  // naturally decelerate when leaving the steep pocket, while preserving all shaping tradeoffs!):
  const buoyancyTrimRelief = clamp((buoyancyRatio - 0.34) * 0.2, 0, 0.18);
  const rockerFormDrag = 0.05 + cfg.tailRocker * 0.24 + cfg.noseRocker * 0.1;
  const railDragMult =
    cfg.railProfile === "pinched" ? 0.94 : cfg.railProfile === "soft" ? 1.04 : 1.0;
  const ridingDragIndex = clamp(
    (1.04 - buoyancyTrimRelief + rockerFormDrag + widthNorm * 0.06) *
      contourDragMult *
      finDragMult *
      railDragMult,
    0.78,
    1.52,
  );

  // High-speed wetted-area drag factor (only caps extreme >7 m/s top speed on big wide boards)
  const highSpeedAreaFactor = clamp(
    Math.max(0, cfg.lengthFt - 5.9) * 0.08 +
      Math.max(0, cfg.widthIn - 19.2) * 0.06 +
      (cfg.railProfile === "soft" ? 0.1 : 0),
    0,
    0.7,
  );

  // Rotational swing inertia scales superlinearly with length + volume/beam mass
  const lengthRatio = cfg.lengthFt / 5.9;
  const massRatio = 0.78 + (cfg.volumeL / 42) * 0.22;
  const beamRatio = Math.pow(cfg.widthIn / 19.2, 0.35);
  const swingInertia = clamp(Math.pow(lengthRatio, 1.42) * massRatio * beamRatio, 0.72, 2.75);

  // Tail rocker + contour directly tighten turn radius & vertical pocket pivot!
  const tailReleaseBonus =
    cfg.tailStyle === "squash"
      ? 0.08
      : cfg.tailStyle === "swallow"
        ? 0.06
        : cfg.tailStyle === "round"
          ? 0.0
          : -0.07; // pin
  const rockerTurnBoost = clamp(
    0.68 + cfg.tailRocker * 0.58 + contourTurnBoost + tailReleaseBonus,
    0.68,
    1.45,
  );

  // Ease of engaging & sinking rails on steep walls (pinched thin rails bite; thick high-vol boards feel corky)
  const railShapeBite =
    cfg.railProfile === "pinched" ? 1.16 : cfg.railProfile === "soft" ? 0.82 : 1.0;
  const corkyPenalty = Math.max(0, buoyancyRatio - 0.46) * 0.36;
  const railBiteEase = clamp(railShapeBite - corkyPenalty, 0.68, 1.24);

  // Steep-wall high-speed hold (narrow pin tails + pinched rails + quads/thrusters + nose rocker lock in!)
  const tailStyleHold =
    cfg.tailStyle === "pin"
      ? 0.22
      : cfg.tailStyle === "round"
        ? 0.08
        : cfg.tailStyle === "squash"
          ? 0.02
          : -0.04; // swallow: looser on giant faces
  const steepWallHold = clamp(
    0.85 +
      (0.55 - cfg.tailWidth) * 0.55 +
      tailStyleHold +
      (railShapeBite - 1.0) * 0.75 +
      (finHoldBase - 7.5) * 0.065 +
      (cfg.noseRocker - 0.45) * 0.22,
    0.55,
    1.45,
  );
  const finHoldCoeff = clamp(finHoldBase * (0.85 + steepWallHold * 0.18), 4.2, 12.2);

  // Air pop & mid-air spin agility: compact light boards with tail kick & squash/swallow tail pop & spin!
  const airPopMult = clamp(
    ((0.84 + cfg.tailRocker * 0.28 + (cfg.tailStyle === "squash" ? 0.05 : cfg.tailStyle === "swallow" ? 0.03 : 0)) /
      Math.pow(swingInertia, 0.34)) *
      (cfg.railProfile === "pinched" ? 1.04 : 0.98),
    0.68,
    1.28,
  );
  const airSpinMult = clamp(
    (1.02 + cfg.tailRocker * 0.16) / Math.pow(swingInertia, 0.64),
    0.45,
    1.36,
  );

  // Compute UI 0..100 ratings for the Shaping Room telemetry gauges
  const hullSpeedNorm = clamp((Math.sqrt(cfg.lengthFt) - 2.23) / 0.9, 0, 1);
  const volFloatNorm = clamp((buoyancyRatio - 0.28) / 0.72, 0, 1);
  const paddleGlideScore = Math.round(
    clamp((volFloatNorm * 0.52 + hullSpeedNorm * 0.36 + (1 - cfg.noseRocker) * 0.22) * 100, 14, 99),
  );
  const planingAccelScore = Math.round(
    clamp(
      ((3.85 - vPlaneMs) / 2.1 * 0.55 + (1 - cfg.tailRocker) * 0.22 + (cfg.tailWidth - 0.28) / 0.62 * 0.18 + (cfg.bottomContour === "single" || cfg.bottomContour === "flat" ? 0.09 : 0.03)) *
        100,
      18,
      99,
    ),
  );
  const topSpeedScore = Math.round(
    clamp(((1.66 - (ridingDragIndex * 0.72 + highSpeedAreaFactor * 0.75)) / 0.88) * 100, 18, 99),
  );
  const turnAgilityScore = Math.round(
    clamp(
      ((rockerTurnBoost * railBiteEase) / Math.pow(swingInertia, 0.68) - 0.35) / 1.18 * 100,
      14,
      99,
    ),
  );
  const steepHoldScore = Math.round(clamp(((steepWallHold - 0.55) / 0.9) * 100, 15, 99));
  const airPopScore = Math.round(
    clamp((((airPopMult - 0.68) / 0.6) * 0.52 + ((airSpinMult - 0.45) / 0.91) * 0.48) * 100, 10, 99),
  );

  // Dynamic Shaper Bay diagnosis
  let bestConditions: string;
  if (cfg.lengthFt >= 8.2 && cfg.noseRocker < 0.42) {
    bestConditions = "Mellow Point Breaks · Soft Glassy Trim";
  } else if (cfg.tailStyle === "pin" && cfg.noseRocker >= 0.65 && cfg.lengthFt >= 6.8) {
    bestConditions = "Heavy Overhead Reefs · Deep Barrels";
  } else if (cfg.fins === "twin" && cfg.tailWidth >= 0.62) {
    bestConditions = "Fast Peeling Walls · Skatey Down-the-Line";
  } else if (cfg.lengthFt <= 6.3 && cfg.tailRocker >= 0.55) {
    bestConditions = "Punchy Pocket Surfing · Vertical Snaps & Airs";
  } else if (cfg.fins === "quad" && steepHoldScore >= 68) {
    bestConditions = "Hollow Fast Tubes · High-Line Speed";
  } else {
    bestConditions = "All-Around Daily Driver · Open-Face Carves";
  }

  let shaperNote: string;
  if (cfg.fins === "twin" && steepHoldScore < 48) {
    shaperNote =
      "Loose, fast twin-fin feel with effortless glide — watch for lively tail drift if pushed too vertical on steep 40° walls.";
  } else if (cfg.lengthFt >= 8.0 && cfg.noseRocker < 0.35) {
    shaperNote =
      "Low-rocker displacement glide catches waves way outside — angle your takeoff and draw wide sweeping arcs on steep faces.";
  } else if (airPopScore >= 76 && turnAgilityScore >= 74) {
    shaperNote =
      "Low swing weight with generous tail kick — fits tightly into hollow pockets, whips off the lip, and rotates crisply in airs.";
  } else if (steepHoldScore >= 78) {
    shaperNote =
      "Pulled-in tail & pinched rails knife cleanly at top speed — built to stay locked in through heavy late drops and barrels.";
  } else {
    shaperNote =
      "Balanced foil and rocker curve — planes cleanly across flat sections while keeping smooth rail-to-rail transition speed.";
  }

  return {
    paddleGlideScore,
    planingAccelScore,
    topSpeedScore,
    turnAgilityScore,
    steepHoldScore,
    airPopScore,
    lengthFt: cfg.lengthFt,
    widthIn: cfg.widthIn,
    thicknessIn: cfg.thicknessIn,
    volumeL: cfg.volumeL,
    noseRocker: cfg.noseRocker,
    tailRocker: cfg.tailRocker,
    noseWidth: cfg.noseWidth,
    tailWidth: cfg.tailWidth,
    tailStyle: cfg.tailStyle,
    bottomContour: cfg.bottomContour,
    railProfile: cfg.railProfile,
    fins: cfg.fins,
    vPlaneMs,
    ridingDragIndex,
    swingInertia,
    rockerTurnBoost,
    railBiteEase,
    finHoldCoeff,
    steepWallHold,
    airPopMult,
    airSpinMult,
    bestConditions,
    shaperNote,
  };
}

/**
 * Surfer Paddle Speed Calculator:
 * Models real hydrodynamic trade-offs between surfer strength, stamina, body weight,
 * board length (Froude hull speed), board volume (buoyancy/wetted drag vs inertial sprint
 * acceleration & rail bite), and rocker (planing lift thrust vs steep-drop pearl safety).
 */
export function calculatePaddleMetrics(
  board: BoardConfig,
  surfer: SurferStats,
): PaddleMetrics {
  const cfg = resolveBoardConfig(board);
  const spec = BOARD_PRESETS[cfg.shape];

  // Buoyancy ratio (Liters per kg body mass)
  // ~0.35 = sunken performance shortboard, ~0.60 = easy cruiser, ~0.95+ = high-float log
  const buoyancyRatio = cfg.volumeL / Math.max(45, surfer.weightKg);

  // Higher volume lifts surfer's chest, hips & legs out of water, drastically reducing wetted body drag!
  // Diminishing returns only at extreme widths (> 22.8") where arm reach widens slightly.
  const floatBenefit = clamp((buoyancyRatio - 0.22) / 0.68, 0, 1.25);
  const widthPenalty = Math.max(0, (cfg.widthIn - 22.8) * 0.025) + Math.max(0, buoyancyRatio - 1.12) * 0.08;
  const rockerDrag = 0.05 + cfg.noseRocker * 0.13 + cfg.tailRocker * 0.06; // flat entry rocker glides faster!
  const dragIndex = clamp(1.42 - floatBenefit * 0.7 + rockerDrag + widthPenalty, 0.48, 1.55);

  // Froude hull waterline speed scales with sqrt(length_ft)
  const hullSpeedMs = 0.76 * Math.sqrt(clamp(cfg.lengthFt, 5.0, 10.5));

  // Surfer arm power scales nonlinearly with Strength (15..100)
  const strengthNorm = clamp(surfer.strength / 100, 0.15, 1.0);
  const staminaNorm = clamp(surfer.stamina / 100, 0.15, 1.0);

  // Sustained rhythmic cruising paddle speed (m/s)
  const baseCruise = (1.16 + 1.14 * Math.pow(strengthNorm, 0.85)) / Math.pow(dragIndex, 0.56);
  const hullWeighting = 0.6 + 0.4 * (hullSpeedMs / 2.15);
  const cruiseSpeedMs = clamp(baseCruise * hullWeighting, 1.08, 3.25);

  // Lower-volume boards have lower inertial mass & narrower rails -> faster burst snap
  const lowVolSprintBonus = clamp((0.68 - buoyancyRatio) * 0.52, -0.04, 0.24);
  const burstMultiplier = 1.28 + 0.24 * strengthNorm + lowVolSprintBonus * strengthNorm;
  const burstSpeedMs = clamp(cruiseSpeedMs * burstMultiplier, cruiseSpeedMs + 0.38, 4.35);

  // Burst acceleration (lower volume = snappier acceleration!)
  const massFactor = 1.0 + (cfg.volumeL - 28) * 0.0085;
  const burstAccelMs2 = clamp(
    ((1.8 + 2.4 * strengthNorm) / massFactor) * (1.08 - cfg.noseRocker * 0.12),
    1.4,
    4.8,
  );

  // Burst duration in seconds: determined by Stamina (primary) & Strength efficiency
  const burstDurationSec = clamp(1.8 + staminaNorm * 5.8 + strengthNorm * 0.9, 2.0, 8.8);

  // Hydrodynamic planing lift forward thrust:
  // Driven by actual width, tail width, bottom contour, rocker flatness, and buoyancy!
  const outlineLift = 0.82 + ((cfg.widthIn - 18.0) / 5.5) * 0.22 + (cfg.tailWidth - 0.5) * 0.32;
  const contourLift =
    cfg.bottomContour === "single"
      ? 1.09
      : cfg.bottomContour === "flat"
        ? 1.06
        : cfg.bottomContour === "double"
          ? 1.02
          : 0.95;
  const rockerLiftFactor = 1.18 - (cfg.tailRocker * 0.32 + cfg.noseRocker * 0.18);
  const volLiftFactor = clamp(0.84 + floatBenefit * 0.26, 0.82, 1.18);
  const liftThrustRating = clamp(
    (0.75 + spec.baseLiftCoeff * 0.35) * outlineLift * contourLift * rockerLiftFactor * volLiftFactor,
    0.58,
    1.62,
  );

  // Pearl tolerance (max straight-down face slope in degrees before nose buries)
  // Driven primarily by NOSE rocker, length, and nose fullness!
  const lengthPenalty = Math.max(0, cfg.lengthFt - 6.0) * 3.3;
  const pearlToleranceDeg = clamp(
    32 + cfg.noseRocker * 26 - lengthPenalty - cfg.noseWidth * 4.8,
    23,
    58,
  );

  let volumeTradeoffNote: string;
  if (buoyancyRatio < 0.42) {
    volumeTradeoffNote =
      "Low-volume performance setup: deeper hull sit (slower cruise), but explosive burst snap & razor-sharp steep-drop control.";
  } else if (buoyancyRatio < 0.65) {
    volumeTradeoffNote =
      "Balanced all-around volume: crisp planing lift with agile rail engagement and responsive burst sprints.";
  } else if (buoyancyRatio < 0.9) {
    volumeTradeoffNote =
      "High-volume cruiser: low wetted drag & early wave-entry lift — glides into waves well ahead of the peak.";
  } else {
    volumeTradeoffNote =
      "Ultra-high float glide machine: maximum paddle speed & early lift, but angle your takeoff on steep waves to avoid pearling!";
  }

  return {
    cruiseSpeedMs,
    burstSpeedMs,
    burstDurationSec,
    burstAccelMs2,
    buoyancyRatio,
    liftThrustRating,
    hullSpeedMs,
    dragIndex,
    pearlToleranceDeg,
    volumeTradeoffNote,
  };
}

/**
 * Computes the ideal outer-peak lineup waiting spot (x, z) right where the incoming
 * swell jacks up and peaks — just BEFORE it pitches into a barrel — so you can paddle in
 * cleanly and drop right under the start of the barrel!
 */
export function getLineupSpawn(bathy: BathymetryConfig): { x: number; z: number } {
  if (bathy.shape === "right-point") return { x: -100, z: 41 };
  if (bathy.shape === "left-reef") return { x: 100, z: 41 };
  if (bathy.shape === "a-frame") return { x: 0, z: 34 };
  return { x: 0, z: 18 };
}

/**
 * Returns a simulation time (seconds) that positions an approaching wave crest
 * cleanly `offsetM` offshore behind the lineup spawn (or custom anchor), with
 * consecutive swell lines marching in automatically every `swell.period` seconds!
 */
export function getWaveLaunchTime(
  bathy: BathymetryConfig,
  swell: SwellConfig,
  anchorZ?: number,
  offsetM = 30,
  anchorX?: number,
): number {
  const spawn = getLineupSpawn(bathy);
  const baseZ = anchorZ !== undefined ? anchorZ : spawn.z;
  const baseX = anchorX !== undefined ? anchorX : spawn.x;
  const kin = getHeroWaveKinematics(swell);
  const angleRad = (swell.angleDeg * Math.PI) / 180;
  const pointTravel = baseX * Math.sin(angleRad) - baseZ * Math.cos(angleRad);
  const effOffset = Math.min(offsetM, kin.waveSpacingM * 0.72);
  const rawPhase = pointTravel - effOffset;
  const k = Math.ceil((120 * kin.speedMs - rawPhase) / kin.waveSpacingM);
  const targetPhase = rawPhase + k * kin.waveSpacingM;
  return targetPhase / kin.speedMs;
}

export function createInitialSurferState(bathy: BathymetryConfig): SurferSimState {
  const spawn = getLineupSpawn(bathy);
  return {
    phase: "waiting",
    x: spawn.x,
    y: 0,
    z: spawn.z,
    vx: 0,
    vz: 0,
    headingRad: 0, // facing shore (-Z)
    railLean: 0,
    bottomTurnDepth: 0,
    bottomTurnPower: 0,
    pitchRad: 0,
    rollRad: 0,
    speedMs: 0,
    currentLiftThrust: 0,
    currentSlopePush: 0,
    stamina: 100,
    isBursting: false,
    spaceHoldSec: 0,
    strokePulse: 0,
    strokeSide: 1,
    strokeTimer: 0,
    standBlend: 0,
    pumpPulse: 0,
    snapPulse: 0,
    snapDir: 1,
    lipWindowSec: 0,
    lipClimbDir: 0,
    floaterSec: 0,
    maneuverBanner: "",
    maneuverTimer: 0,
    pumpBoostMeter: 0,
    wavePowerPct: 0,
    lastPumpTimeSec: -10,
    lastSteerSign: 0,
    lastSteerFlipSec: -10,
    offWaveSec: 0,
    catchProgress: 0,
    takeoffAngleDeg: 0,
    nextWaveDistM: 26,
    nextWaveEtaSec: 4.5,
    isSetWave: true,
    localWaveSpeedMs: 4.8,
    localFaceSlopeDeg: 0,
    heroWaveZ: spawn.z + 26,
    heroWaveIndex: 0,
    rideTimeSec: 0,
    rideDistanceM: 0,
    maxRideSpeedMs: 0,
    rideScore: 0,
    bestScore: 0,
    wavesCaught: 0,
    recoveryTimer: 0,
    wipeoutHoldDown: false,
    wipeoutDurationSec: 2.4,
    banner: "IN THE LINEUP",
    feedbackNote:
      "Angle takeoff with ←/→ · Tap SPACE for paddle strokes · Hold SPACE for Burst Power!",
    sprayIntensity: 0,
    lastSpacePressCount: 0,
    lastPopupTriggerCount: 0,
    attemptPeakSpeedMs: 0,
    attemptWaveIndex: -9999,
    requiredCatchSpeedMs: 2.4,
    activePaddleSec: 0,
    rideBottomTurns: 0,
    rideTopSnaps: 0,
    ridePowerCombos: 0,
    rideCutbacks: 0,
    rideFloaters: 0,
    rideAirs: 0,
    ridePumps: 0,
    rideBarrelSec: 0,
    rideBarrelTakeoff: false,
    inBottomTurnCounted: false,
    cutbackPeakHeadingRad: 0,
    cutbackCooldownSec: 0,
    lipHitExposureSec: 0,
    inBarrel: false,
    stallBlend: 0,
    duckDiveTimer: 0,
    duckDiveDepth: 0,
    duckDiveCooldown: 0,
    lastDuckDiveTriggerCount: 0,
    airHeightM: 0,
    airWorldY: 0,
    airVy: 0,
    pumpPulseTimer: 0,
    pumpPulsePeakAccel: 0,
    airSpinRad: 0,
    airPitchTweak: 0,
    airRollTweak: 0,
    airSpinTotalRad: 0,
    airElapsedSec: 0,
    airDurationSec: 0,
    airPeakHeightM: 0,
    airIsCombo: false,
    airIsSpin360: false,
    airCooldown: 0,
    airBufferSec: 0,
    revertSpinRad: 0,
    lastAirTriggerCount: 0,
    straightLineSec: 0,
    sharkThreat: 0,
    boardStolen: false,
    wipeoutSharkMode: 0,
    sharkStealElapsed: 0,
    sharkStealX: spawn.x,
    sharkStealZ: spawn.z,
    sharkStealHeading: 0,
    idleLineupSec: 0,
    otterThreat: 0,
    otterStoleBoard: false,
    otterStealElapsed: 0,
    otterStealX: spawn.x,
    otterStealZ: spawn.z,
    pendingSeaLionCrash: false,
    totalPointsEarned: 0,
    lastCreditedRideScore: 0,
    dolphinMilestonesEarned: 0,
    dolphinCharges: 0,
    dolphinShieldTimer: 0,
    dolphinShieldDuration: 22,
    lastDolphinTriggerCount: 0,
    lastCompletedWaveId: 0,
    lastCompletedWave: null,
  };
}

const BURST_HOLD_THRESHOLD_SEC = 0.19;

/**
 * Computes realistic 5-point surfboard float elevation and tail-in-water trim pitch:
 * Samples the exact displaced wave surface at Tail, Mid, Nose, Left Rail, and Right Rail so:
 *  - The tail fins dip slightly into the water while the traction pad & back foot stay cleanly ABOVE
 *  - Even during steep 42° bottom turns or top snaps on vertical walls, neither rail nor the
 *    surfer's legs ever clip into the water mesh!
 */
function computeBoardFloatPose(
  x: number,
  z: number,
  fwdX: number,
  fwdZ: number,
  board: BoardConfig,
  buoyancyRatio: number,
  mode: "waiting" | "paddling" | "riding",
  time: number,
  swell: SwellConfig,
  bathy: BathymetryConfig,
  wc: WaveClassification,
  rollRad = 0,
  renderedPitchRad?: number,
  proRealism = false,
): { y: number; targetPitch: number } {
  const cfg = resolveBoardConfig(board);
  const halfLen = cfg.lengthFt * 0.3048 * 1.18 * 0.5;
  const halfWidth = (cfg.widthIn * 0.0254 * 0.5) * 1.16;
  const sideX = -fwdZ; // board +X (right rail)
  const sideZ = fwdX;

  const wTail = sampleWaveField(x - fwdX * halfLen, z - fwdZ * halfLen, time, swell, bathy, wc, proRealism);
  const wMid = sampleWaveField(x, z, time, swell, bathy, wc, proRealism);
  const wNose = sampleWaveField(x + fwdX * halfLen, z + fwdZ * halfLen, time, swell, bathy, wc, proRealism);

  // Sample left & right rails slightly aft (where the surfer's feet stand!)
  const standOff = halfLen * 0.28;
  const sxBase = x - fwdX * standOff;
  const szBase = z - fwdZ * standOff;
  const wRightRail = sampleWaveField(
    sxBase + sideX * halfWidth,
    szBase + sideZ * halfWidth,
    time,
    swell,
    bathy,
    wc,
    proRealism,
  );
  const wLeftRail = sampleWaveField(
    sxBase - sideX * halfWidth,
    szBase - sideZ * halfWidth,
    time,
    swell,
    bathy,
    wc,
    proRealism,
  );

  // True water slope angle along board axis (+ = nose up, - = nose down)
  const slopePitch = Math.atan2(wNose.height - wTail.height, halfLen * 2);

  // Tail-in-water / nose-up trim scaled cleanly by board length; wide clamp (±39°) so the board
  // conforms cleanly to steep glassy wave faces without poking nose or tail into the wall!
  const lengthScale = clamp(1.05 / halfLen, 0.56, 1.0);
  const baseTrim = mode === "waiting" ? 0.22 : mode === "paddling" ? 0.14 : 0.14;
  const tailInTrimRad = baseTrim * lengthScale;
  const targetPitch = clamp(slopePitch + tailInTrimRad, -0.68, 0.68);

  // Clearance above analytical wave surface to absorb ThreeGPU FFT vertical chop ripples (scales with swell.wind!)
  const windNorm = clamp((swell.wind ?? 50) / 100, 0, 1);
  const chopMargin = 0.14 + windNorm * 0.16;
  const volumeLift = clamp((buoyancyRatio - 0.34) * 0.08, 0, 0.08);

  // Exact world height of Tail (z = +halfLen), Nose (z = -halfLen), and rolled Left/Right rails:
  // Use the ACTUAL rendered pitch & roll so even during rapid turn transitions the tail/rails NEVER dip underwater!
  const activePitch = renderedPitchRad !== undefined ? renderedPitchRad : targetPitch;
  const sinPitch = Math.sin(activePitch);
  const sinRoll = Math.sin(rollRad);

  const yCenterClear =
    Math.max(wMid.height, (wTail.height + wNose.height) * 0.5) +
    chopMargin +
    volumeLift +
    (mode === "riding" ? 0.07 : 0.05);
  // Keep tail deck & traction pad cleanly above water (only fins dip below!)
  const yTailClear = wTail.height + chopMargin * 0.7 + halfLen * sinPitch;
  const yNoseClear = wNose.height + chopMargin * 0.7 - halfLen * sinPitch;
  // Keep BOTH rolled rails and surfer's stance feet cleanly outside steep turning walls!
  const yRightClear = wRightRail.height + chopMargin * 0.7 + halfWidth * sinRoll + standOff * sinPitch;
  const yLeftClear = wLeftRail.height + chopMargin * 0.7 - halfWidth * sinRoll + standOff * sinPitch;

  const y = Math.max(yCenterClear, yTailClear, yNoseClear, yRightClear, yLeftClear);
  return { y, targetPitch };
}

/** Fixed 120 Hz physics substep duration for frame-rate-independent hydrodynamics */
export const FIXED_STEP_DT = 1 / 120;
const MAX_FRAME_DT = 0.1;

/**
 * Rolls suspenseful 3-tier shark behavior on crash wipeouts:
 *  - 0 (~30%): Curious Outer Circle (9–12m, calm swish, never steals board)
 *  - 1 (~35%): Tense Close Circle / Near-Miss (3.5–5.0m, peels off without biting)
 *  - 2 (~35%): Snatch Board! (circles in fast & lunges to steal board)
 */
function rollWipeoutSharkMode(): 0 | 1 | 2 {
  const r = Math.random();
  if (r < 0.3) return 0;
  if (r < 0.65) return 1;
  return 2;
}

const DOLPHIN_POINTS_STEP = 10000;
const DOLPHIN_SHIELD_DURATION_SEC = 22.0;

function creditDolphinPoints(state: SurferSimState, currentRideScore: number): void {
  const rounded = Math.max(0, Math.round(currentRideScore));
  const delta = rounded - state.lastCreditedRideScore;
  if (delta <= 0) return;
  state.lastCreditedRideScore = rounded;
  state.totalPointsEarned += delta;
  const milestones = Math.floor(state.totalPointsEarned / DOLPHIN_POINTS_STEP);
  if (milestones > state.dolphinMilestonesEarned) {
    const gained = milestones - state.dolphinMilestonesEarned;
    state.dolphinMilestonesEarned = milestones;
    state.dolphinCharges += gained;
    if (state.maneuverTimer <= 0.35) {
      state.maneuverBanner = "🐬 Dolphins Ready [P]";
      state.maneuverTimer = 2.0;
    }
  }
}

/**
 * Advances the surfer simulation by `dt` seconds using 120 Hz semi-fixed sub-stepping
 * (clamping slow frames up to 0.10 s so 15–20 fps machines stay in real time with identical
 * acceleration, turning, pumping, and air physics to 120–144 Hz displays!).
 * Mutates and returns `state` for zero-GC WebGPU smoothness.
 */
export function stepSurferPhysics(
  state: SurferSimState,
  input: ControlInput,
  dt: number,
  time: number,
  swell: SwellConfig,
  bathy: BathymetryConfig,
  board: BoardConfig,
  surfer: SurferStats,
  waveClass?: WaveClassification,
  catchDifficulty: CatchDifficulty = "intermediate",
  gameMode: GameMode = "free",
): SurferSimState {
  const totalDt = clamp(dt, 0, MAX_FRAME_DT);
  if (totalDt <= 0) return state;

  const wc = waveClass ?? classifyWave(swell, bathy);
  const subSteps = Math.max(1, Math.ceil(totalDt / FIXED_STEP_DT));
  const subDt = totalDt / subSteps;
  const startTime = time - totalDt;

  for (let i = 1; i <= subSteps; i++) {
    stepSurferPhysicsSubstep(
      state,
      input,
      subDt,
      startTime + subDt * i,
      swell,
      bathy,
      board,
      surfer,
      wc,
      catchDifficulty,
      gameMode,
    );
  }
  return state;
}

function stepSurferPhysicsSubstep(
  state: SurferSimState,
  input: ControlInput,
  clampedDt: number,
  time: number,
  swell: SwellConfig,
  bathy: BathymetryConfig,
  board: BoardConfig,
  surfer: SurferStats,
  wc: WaveClassification,
  catchDifficulty: CatchDifficulty = "intermediate",
  gameMode: GameMode = "free",
): SurferSimState {
  const metrics = calculatePaddleMetrics(board, surfer);
  const perf = calculateBoardPerformance(board, surfer);
  const spec = BOARD_PRESETS[board.shape];

  // Detect discrete spacebar tap, popup, and Duck Dive (D) triggers
  const newSpaceTap = input.spacePressCount > state.lastSpacePressCount;
  state.lastSpacePressCount = input.spacePressCount;
  const newPopupTrigger = input.popupTriggerCount > state.lastPopupTriggerCount;
  state.lastPopupTriggerCount = input.popupTriggerCount;
  const newDuckDiveTrigger = input.duckDiveTriggerCount > state.lastDuckDiveTriggerCount;
  state.lastDuckDiveTriggerCount = input.duckDiveTriggerCount;
  state.duckDiveCooldown = Math.max(0, state.duckDiveCooldown - clampedDt);
  const newAirTrigger = input.airTriggerCount > state.lastAirTriggerCount;
  state.lastAirTriggerCount = input.airTriggerCount;
  const newDolphinTrigger = input.dolphinTriggerCount > state.lastDolphinTriggerCount;
  state.lastDolphinTriggerCount = input.dolphinTriggerCount;
  state.airCooldown = Math.max(0, state.airCooldown - clampedDt);
  state.airBufferSec = Math.max(0, state.airBufferSec - clampedDt);
  if (newAirTrigger) {
    state.airBufferSec = 0.38;
  }

  // ── Earnable Dolphin Pod Shield ([P] key — earned every 10,000 pts!) ──
  // Makes you completely invincible to sharks, sea lions, and board-stealing sea otters!
  if (state.dolphinShieldTimer > 0) {
    state.dolphinShieldTimer = Math.max(0, state.dolphinShieldTimer - clampedDt);
  }
  if (newDolphinTrigger && state.dolphinCharges > 0) {
    state.dolphinCharges -= 1;
    state.dolphinShieldTimer = DOLPHIN_SHIELD_DURATION_SEC;
    state.dolphinShieldDuration = DOLPHIN_SHIELD_DURATION_SEC;
    state.straightLineSec = 0;
    state.sharkThreat = 0;
    state.idleLineupSec = 0;
    state.otterThreat = 0;
    state.pendingSeaLionCrash = false;
    state.maneuverBanner = "🐬 Dolphin Escort!";
    state.maneuverTimer = 2.2;
    state.feedbackNote =
      "Dolphin pod released! Invincible to sharks, sea lions & otters for 22s!";
  }
  const dolphinProtected = state.dolphinShieldTimer > 0;
  if (dolphinProtected) {
    state.straightLineSec = 0;
    state.sharkThreat = 0;
    state.idleLineupSec = 0;
    state.otterThreat = 0;
    state.pendingSeaLionCrash = false;
  }

  // Sample exact periodic swell-train wave surface under surfer
  const isEasyMode = catchDifficulty === "easy";
  const proRealism = catchDifficulty === "advanced";
  const hero = getHeroWaveState(time, swell, state.x, state.z);
  state.heroWaveZ = hero.heroWaveZ;
  state.heroWaveIndex = hero.waveIndex;
  const wave = sampleWaveField(state.x, state.z, time, swell, bathy, wc, proRealism);
  const nextInfo = getNextApproachingWaveInfo(state.x, state.z, time, swell, bathy, proRealism);
  state.nextWaveDistM = nextInfo.distM;
  state.nextWaveEtaSec = nextInfo.etaSec;
  state.isSetWave = nextInfo.isSetWave;
  state.localWaveSpeedMs = wave.phaseSpeed;
  state.localFaceSlopeDeg = wave.faceSlopeDeg;

  // Unit forward vector from headingRad:
  // headingRad = 0 -> (0, -1) straight toward shore (-Z)
  // headingRad > 0 -> angled right (+X)
  // headingRad < 0 -> angled left (-X)
  const fwdX = Math.sin(state.headingRad);
  const fwdZ = -Math.cos(state.headingRad);

  // Track continuous spacebar hold duration
  if (input.spaceDown) {
    state.spaceHoldSec += clampedDt;
  } else {
    state.spaceHoldSec = 0;
  }

  if (state.phase !== "riding") {
    state.pendingSeaLionCrash = false;
  }

  // Decay stroke, pump, snap, active paddle & maneuver banner timers
  state.strokePulse = Math.max(0, state.strokePulse - clampedDt * 3.4);
  state.pumpPulse = Math.max(0, state.pumpPulse - clampedDt * 3.8);
  state.snapPulse = Math.max(0, state.snapPulse - clampedDt * 2.6);
  state.pumpBoostMeter = Math.max(0, state.pumpBoostMeter - clampedDt * 1.4);
  state.maneuverTimer = Math.max(0, state.maneuverTimer - clampedDt);
  state.activePaddleSec = Math.max(0, state.activePaddleSec - clampedDt);

  // ── Recovery states: Wipeout Hold-Down / Missed / Shark Board Theft ──
  if (state.phase === "wipeout" || state.phase === "missed") {
    state.recoveryTimer -= clampedDt;
    const totalDur = Math.max(1.2, state.wipeoutDurationSec || 2.4);
    const elapsed = Math.max(0, totalDur - state.recoveryTimer);

    if (state.phase === "wipeout" && state.wipeoutHoldDown && gameMode === "free") {
      // ── FREE SURF LIP / BARREL HOLD-DOWN & WHITEWATER WASH-BACK ──
      // No shark reset: the crashing lip holds you deep underwater, tumbles you in the spin cycle,
      // and pushes you back shoreward through the whitewater before you pop back up to paddle out!
      const holdSwellRad = (swell.angleDeg * Math.PI) / 180;
      const pushDirX = Math.sin(holdSwellRad);
      const pushDirZ = -Math.cos(holdSwellRad);
      const latDirX = -pushDirZ;
      const latDirZ = pushDirX;

      const surfaceWindow = 0.85;
      const surfaceBlend = smoothstep(surfaceWindow, 0.0, state.recoveryTimer); // 0 underwater -> 1 surfaced
      const heldUnder = 1 - surfaceBlend;

      // Whitewater wash pushes surfer & board steadily back toward shore while held down
      const targetWashSpeed = wave.phaseSpeed * (0.95 * heldUnder + 0.12 * surfaceBlend);
      const churnLat = Math.sin(elapsed * 4.8) * 1.15 * heldUnder;
      const desiredVx = pushDirX * targetWashSpeed + latDirX * churnLat;
      const desiredVz = pushDirZ * targetWashSpeed + latDirZ * churnLat;
      const washLerp = Math.min(1, clampedDt * (heldUnder > 0.2 ? 3.8 : 2.6));
      state.vx += (desiredVx - state.vx) * washLerp;
      state.vz += (desiredVz - state.vz) * washLerp;
      state.x = clamp(state.x + state.vx * clampedDt, -235, 235);
      state.z = clamp(state.z + state.vz * clampedDt, -92, 160);

      // Deep hold-down depth scales with wave height + turbulent underwater oscillation, then buoys up smoothly!
      const maxHoldDepth = clamp(0.95 + swell.height * 0.34, 1.0, 1.85);
      const plungeIn = smoothstep(0, 0.28, elapsed);
      const churnY = Math.sin(elapsed * 6.2) * 0.18 * heldUnder;
      const targetSubmerge = maxHoldDepth * plungeIn * heldUnder + churnY;
      state.y = wave.height - targetSubmerge + 0.14 * surfaceBlend;

      // Slight heading spin during the tumble so you resurface slightly turned in the wash
      state.headingRad += Math.sin(elapsed * 3.4) * 0.65 * heldUnder * clampedDt;
      while (state.headingRad > Math.PI) state.headingRad -= Math.PI * 2;
      while (state.headingRad <= -Math.PI) state.headingRad += Math.PI * 2;

      state.standBlend = Math.max(0, state.standBlend - clampedDt * 4.5);
      state.inBarrel = false;
      state.stallBlend = 0;
      state.duckDiveTimer = 0;
      state.duckDiveDepth = 0;
      state.airHeightM = 0;
      state.airWorldY = 0;
      state.airVy = 0;
      state.airSpinRad = 0;
      state.airPitchTweak = 0;
      state.airRollTweak = 0;
      state.revertSpinRad = 0;
      state.straightLineSec = 0;
      // 3-tier suspenseful shark behavior even during Free Surf hold-downs:
      // Tier 0 circles wide, Tier 1 circles dangerously close & peels off, Tier 2 snatches board!
      // Disabled completely while the Dolphin Pod escort is protecting you!
      if (dolphinProtected) {
        state.wipeoutSharkMode = 0;
        state.sharkThreat = 0;
      } else {
        const sharkMode = state.wipeoutSharkMode ?? 0;
        if (sharkMode === 2 && !state.boardStolen && elapsed >= 0.65) {
          state.boardStolen = true;
          state.sharkStealElapsed = 0;
          state.sharkStealX = state.x;
          state.sharkStealZ = state.z;
          state.sharkStealHeading = state.headingRad;
          state.sprayIntensity = 1.0;
        }
        if (state.boardStolen) {
          state.sharkStealElapsed += clampedDt;
        }
        state.sharkThreat =
          sharkMode === 2
            ? 1
            : sharkMode === 1
              ? 0.72 * (1 - surfaceBlend * 0.7)
              : 0.25 * (1 - surfaceBlend * 0.6);
      }
      // Holding your breath underwater taxes stamina slightly, then recovers as you surface!
      if (heldUnder > 0.35) {
        state.stamina = Math.max(18, state.stamina - clampedDt * 9);
      } else {
        state.stamina = Math.min(100, state.stamina + clampedDt * 24);
      }
      state.isBursting = false;
      state.sprayIntensity = clamp(0.35 + heldUnder * 0.65, 0.2, 1.0);

      if (surfaceBlend > 0.45 && !state.boardStolen) {
        state.banner = "Surfacing";
      }

      if (state.recoveryTimer <= 0) {
        const wasStolen = state.boardStolen;
        state.phase = "waiting";
        state.wipeoutHoldDown = false;
        state.wipeoutSharkMode = 0;
        state.sharkThreat = 0;
        state.boardStolen = false;
        state.sharkStealElapsed = 0;
        state.catchProgress = 0;
        state.attemptPeakSpeedMs = 0;
        state.vx *= 0.35;
        state.vz *= 0.35;
        state.banner = wasStolen ? "Fresh Board" : "Paddle Out";
      }
      state.speedMs = Math.hypot(state.vx, state.vz);
      return state;
    }

    if (state.phase === "wipeout") {
      if (state.otterStoleBoard) {
        // Santa Cruz Sea Otter 841 climbed onto & stole your board! Keep shark calmly patrolling!
        state.otterStealElapsed += clampedDt;
        state.sharkThreat = 0;
      } else if (dolphinProtected) {
        state.wipeoutSharkMode = 0;
        state.sharkThreat = 0;
      } else {
        // 3-tier suspenseful shark behavior on standard / Comp wipeouts:
        // Only Tier 2 (~35%) or forced straight-line/timeout steals actually grab the board!
        // Keep the original wipeout cause banner & coaching feedback intact so players see WHY they fell!
        const sharkMode = state.wipeoutSharkMode ?? 0;
        if (sharkMode === 2 && !state.boardStolen) {
          state.sharkThreat = 1;
          if (elapsed >= 0.6) {
            state.boardStolen = true;
            state.sharkStealElapsed = 0;
            state.sharkStealX = state.x;
            state.sharkStealZ = state.z;
            state.sharkStealHeading = state.headingRad;
            state.sprayIntensity = 1.0;
          }
        } else if (!state.boardStolen) {
          const peelOut = smoothstep(0.75, 0.0, state.recoveryTimer);
          state.sharkThreat = sharkMode === 1 ? 0.72 * (1 - peelOut * 0.7) : 0.25 * (1 - peelOut * 0.6);
        }
      }
    }
    if (state.boardStolen && !state.otterStoleBoard) {
      state.sharkStealElapsed += clampedDt;
    }
    state.vx *= Math.exp(-3.0 * clampedDt);
    state.vz *= Math.exp(-3.0 * clampedDt);
    state.x += state.vx * clampedDt;
    state.z += state.vz * clampedDt;
    // Smoothly bob back up to the surface during the final 0.65s of a wipeout so you transition right into paddling!
    const bobUp = state.phase === "wipeout" ? smoothstep(0.65, 0.0, state.recoveryTimer) : 1;
    state.y = wave.height - (state.phase === "wipeout" ? 0.36 * (1 - bobUp) - 0.16 * bobUp : 0.04);
    state.standBlend = Math.max(0, state.standBlend - clampedDt * 3.5);
    state.inBarrel = false;
    state.stallBlend = 0;
    state.duckDiveTimer = 0;
    state.duckDiveDepth = 0;
    state.airHeightM = 0;
    state.airWorldY = 0;
    state.airVy = 0;
    state.airSpinRad = 0;
    state.airPitchTweak = 0;
    state.airRollTweak = 0;
    state.revertSpinRad = 0;
    state.straightLineSec = 0;
    state.stamina = Math.min(100, state.stamina + clampedDt * 22);
    state.isBursting = false;
    state.sprayIntensity = state.phase === "wipeout" ? Math.max(0, state.recoveryTimer * 0.4) : 0;

    if (state.recoveryTimer <= 0) {
      const spawn = getLineupSpawn(bathy);
      const wasOtterStolen = state.otterStoleBoard;
      const wasStolen = state.boardStolen;
      state.phase = "waiting";
      state.wipeoutHoldDown = false;
      state.wipeoutSharkMode = 0;
      state.boardStolen = false;
      state.otterStoleBoard = false;
      state.otterStealElapsed = 0;
      state.otterThreat = 0;
      state.idleLineupSec = 0;
      state.sharkThreat = 0;
      state.sharkStealElapsed = 0;
      // In Free Surf, stay right where you are in the ocean so you bob right up and paddle back out!
      // Only reset deep shoreward wipeouts in Comp Mode.
      if (gameMode === "comp" && state.z < -26) {
        state.x = spawn.x;
        state.z = spawn.z;
        state.headingRad *= 0.25;
      } else {
        state.x = clamp(state.x, -235, 235);
        state.z = clamp(state.z, -94, 160);
      }
      state.catchProgress = 0;
      state.attemptPeakSpeedMs = 0;
      state.banner = wasOtterStolen || wasStolen
        ? "Fresh Board"
        : gameMode === "free"
          ? "Paddle Out"
          : "In Lineup";
    }
    state.speedMs = Math.hypot(state.vx, state.vz);
    return state;
  }

  // ── RIDING PHASE (Rail-Driven Carving Physics, Wave-Powered Thrust & Timed Lip Snaps!) ──
  if (state.phase === "riding") {
    state.standBlend = Math.min(1, state.standBlend + clampedDt * 5.2);
    state.isBursting = false;
    state.idleLineupSec = 0;
    state.otterThreat = Math.max(0, state.otterThreat - clampedDt * 3.0);
    state.otterStoleBoard = false;

    // ── Authentic Rail-Driven Carving (NO spinning in place!) ─────────────
    // Left / Right leans the surfer onto their left or right RAIL smoothly with inertia.
    // The curved rail & fins bite into the water and draw a smooth carving arc whose turn
    // rate depends on rail lean + actual water speed + board turn radius!
    let steer: -1 | 0 | 1 = 0;
    if (input.left) steer = -1;
    if (input.right) steer = 1;

    // Rail-to-rail transition speed: snappy classic feel with realistic board swing-weight character!
    const finYawDamp = perf.fins === "single" ? 0.88 : perf.fins === "twin" ? 1.12 : 1.02;
    const railResponse = clamp(
      (4.2 + spec.turnAgility * 2.55) * (0.86 + 0.14 * perf.railBiteEase) * finYawDamp / Math.pow(perf.swingInertia, 0.32),
      4.2,
      10.5,
    );
    const railReturn = clamp(
      (5.0 + spec.turnAgility * 1.4) / Math.pow(perf.swingInertia, 0.28),
      4.2,
      9.0,
    );
    const targetRail = steer;
    const rate = steer !== 0 ? railResponse : railReturn;
    state.railLean += (targetRail - state.railLean) * Math.min(1, clampedDt * rate);

    // Turning requires moving water across the fins & rail (while mid-air, arrow keys drive `airSpinRad` directly
    // at the same natural rate so we never double-spin `headingRad` + `airSpinRad`!)
    const inMidAirNow = state.airHeightM > 0.01 || state.airVy > 0;
    // Crisp turning authority right out of the drop (no sluggish initial bottom turn!)
    const speedAuthority = clamp((state.speedMs + 0.65) / 4.2, 0.36, 1.22);
    // Keep bottom turns powerful & responsive (only a subtle 6% arc widening at max compression)
    const bottomArcMod = 1.0 - state.bottomTurnDepth * 0.06;
    const maxCarveRate =
      (1.36 + spec.turnAgility * 0.88) *
      (0.84 + 0.16 * perf.rockerTurnBoost) *
      finYawDamp *
      speedAuthority *
      bottomArcMod /
      Math.pow(perf.swingInertia, 0.34);

    // Off-the-lip snap whip: crisp release on short high-tail-rocker tails, soulful on logs
    const snapWhipScale = clamp(
      (4.2 + spec.turnAgility * 1.65) * (0.8 + perf.tailRocker * 0.35) / Math.pow(perf.swingInertia, 0.32),
      3.4,
      7.8,
    );
    const snapWhipRate =
      state.snapPulse > 0.04
        ? Math.pow(state.snapPulse, 0.7) * snapWhipScale * state.snapDir
        : 0;
    if (!inMidAirNow) {
      state.headingRad = wrapAngle(
        state.headingRad + (state.railLean * maxCarveRate + snapWhipRate) * clampedDt,
      );
    }

    const rFwdX = Math.sin(state.headingRad);
    const rFwdZ = -Math.cos(state.headingRad);

    // ── Board-Length, Buoyancy & Rocker Glide Factor ──────────────────────
    // High-volume longboards with flat rocker glide effortlessly across soft 2-5ft San O rollers!
    const glideVol = clamp((metrics.buoyancyRatio - 0.34) / 0.64, 0, 1.15);
    const glideLen = clamp((perf.lengthFt - 5.6) / 3.6, 0, 1.1);
    const glideFlat = clamp((0.74 - (perf.noseRocker + perf.tailRocker) * 0.5) / 0.54, 0, 1.1);
    const boardGlideFactor = clamp(glideVol * 0.48 + glideLen * 0.32 + glideFlat * 0.26, 0, 1.15);

    // Realistic shoulder slope threshold: shortboards need a real ~13–15° steep face to stay powered,
    // while high-volume flat-rockered longboards smoothly trim down to ~6–7° so San O still glides!
    const minShoulderSlopeDeg = clamp(
      (proRealism ? 16.5 : 14.5) -
        (perf.lengthFt - 5.6) * 1.15 -
        boardGlideFactor * 4.4,
      proRealism ? 7.4 : 5.8,
      proRealism ? 15.8 : 14.2,
    );

    // ── True Wave Energy Under the Board (Strictly Pocket-Driven — Scales Cleanly to 30ft Bombs!) ──
    // Wave face horizontal width scales naturally with BOTH wave height AND swell period so the
    // real 10°–22° lower face where you pop up and carve your initial bottom turn is NEVER falsely
    // flagged as flat water!
    const bigFaceScale = 1.0 + Math.max(0, swell.height - 3.5) * 0.145;
    const faceWidthScale = clamp(
      (0.8 + swell.height * 0.16) * (0.72 + swell.period * 0.022),
      0.92,
      2.85,
    );
    const flatsDistLimit = 7.5 * faceWidthScale;
    const sDist = wave.signedDistFromCrest;
    const snappingDown = state.snapPulse > 0.15;
    const inFlats =
      !snappingDown &&
      ((sDist > flatsDistLimit && wave.faceSlopeDeg < 8.5) ||
        wave.faceSlopeDeg < 5.0 ||
        wave.frontFaceFactor <= 0.02 ||
        wave.crestFactor < 0.055);
    const onFrontWall =
      snappingDown || (!inFlats && sDist > -0.45 && wave.frontFaceFactor > 0.02);
    const crestPushDropoff = snappingDown ? 1.0 : clamp((sDist + 0.15) / 1.9, 0, 1);
    // Smooth trough falloff: stays powered across the real sloped lower face & fades cleanly to 0 in true flats!
    const distTroughFalloff = smoothstep(flatsDistLimit + 1.0, 3.8 * faceWidthScale, sDist);
    const slopeTroughHold = smoothstep(5.5, 16.5, wave.faceSlopeDeg) * 0.68;
    const troughFalloff = snappingDown ? 1.0 : Math.max(distTroughFalloff, slopeTroughHold);
    const shoulderDivisor = clamp(18.5 - boardGlideFactor * 2.5, 15.5, 18.5);
    const shoulderRatio = onFrontWall
      ? clamp((wave.faceSlopeDeg - (minShoulderSlopeDeg - 1.5)) / shoulderDivisor, 0, 1.12)
      : 0;
    const wallHeightFactor = onFrontWall
      ? clamp((wave.crestFactor + 0.45) / 1.1, 0.12, 1.18)
      : 0;

    // Physically bounded pocket energy (prevents steep upper-wall cutbacks from exploding to 200%+ lift!)
    const pocketEnergy = clamp(
      shoulderRatio *
        crestPushDropoff *
        troughFalloff *
        (0.58 + 0.42 * wallHeightFactor) *
        (1.0 + wave.breaking * 0.24 + wave.curl * 0.2),
      0,
      1.32,
    );

    state.wavePowerPct = Math.round(clamp(pocketEnergy * 82, 0, 100));

    // ── Deep Bottom Turn Detection & Combo Timing Meter ───────────────────
    // Distinguish a true Bottom Turn (lower face / trough carving UP & across the wall)
    // from a Cutback (reversing back INWARD/DOWN toward the pocket)!
    const turningUpWall =
      Math.abs(state.headingRad) < 0.46 ||
      Math.sign(state.railLean) === Math.sign(state.headingRad);
    const turningBackInCutback =
      !turningUpWall &&
      Math.abs(state.railLean) > 0.35 &&
      Math.abs(state.headingRad) > 0.48;
    const inBottomZone =
      sDist >= 2.6 * faceWidthScale &&
      sDist <= flatsDistLimit + 0.8 &&
      wave.faceSlopeDeg >= 4.2 &&
      wave.crestFactor < 0.62 &&
      wave.frontFaceFactor > -0.02;
    const committedCarve = Math.abs(state.railLean) > 0.4 && state.speedMs > 2.9;
    const doingBottomTurn = inBottomZone && committedCarve && turningUpWall && !snappingDown;

    if (doingBottomTurn) {
      // Smoothly deepen squat & rail engagement into the wave trough
      const targetDepth = clamp(Math.abs(state.railLean) * clamp(state.speedMs / 5.5, 0.55, 1.1), 0, 1);
      state.bottomTurnDepth += (targetDepth - state.bottomTurnDepth) * Math.min(1, clampedDt * 5.2);
      // Build stored elastic bottom-turn drive power scaled by entry speed & rail bite!
      const entrySpeedFactor = clamp(state.speedMs / 6.2, 0.55, 1.25);
      state.bottomTurnPower = clamp(
        state.bottomTurnPower +
          clampedDt * (1.18 + perf.railBiteEase * 0.45) * Math.max(0.45, state.bottomTurnDepth) * entrySpeedFactor,
        0,
        1.0,
      );
      if (state.bottomTurnDepth > 0.58 && !state.inBottomTurnCounted) {
        state.inBottomTurnCounted = true;
        state.rideBottomTurns += 1;
      }
    } else {
      // Uncompress gracefully out of the bottom turn as you project up the wave wall
      state.bottomTurnDepth = Math.max(0, state.bottomTurnDepth - clampedDt * 3.6);
      if (state.bottomTurnDepth < 0.2) state.inBottomTurnCounted = false;
      // Hold stored bottom-turn energy cleanly (~2.5s) as you project from trough all the way up to the lip
      // so you can crack a Top Snap OR boost a speed-scaled Lip Air [A]!
      state.bottomTurnPower = Math.max(0, state.bottomTurnPower - clampedDt * 0.22);
    }

    // ── Carving Cutback Detection (Sweeping Rail Reversal Back to the Pocket!) ──
    state.cutbackCooldownSec = Math.max(0, state.cutbackCooldownSec - clampedDt);
    if (onFrontWall && sDist > 1.0 && !snappingDown && state.speedMs > 3.0) {
      if (Math.abs(state.headingRad) > Math.abs(state.cutbackPeakHeadingRad)) {
        state.cutbackPeakHeadingRad = state.headingRad;
      }
      const reversalRad = Math.abs(state.headingRad - state.cutbackPeakHeadingRad);
      const turningBackIn =
        Math.abs(state.cutbackPeakHeadingRad) > 0.85 &&
        reversalRad >= 0.95 &&
        Math.abs(state.railLean) > 0.45 &&
        state.cutbackCooldownSec <= 0;
      if (turningBackIn) {
        state.rideCutbacks += 1;
        state.cutbackCooldownSec = 1.8;
        state.cutbackPeakHeadingRad = state.headingRad;
        const pts = Math.round(340 + state.speedMs * 25);
        state.maneuverBanner = `🔥 Cutback +${pts}`;
        state.maneuverTimer = 1.35;
        state.sprayIntensity = Math.max(state.sprayIntensity, 0.95);
      }
    } else if (!onFrontWall) {
      state.cutbackPeakHeadingRad *= 0.9;
    }

    // Real bottom turn redirects drop momentum cleanly around the trough without bogging down;
    // gives crisp projection out of the initial drop while STILL staying 0 in true flat water!
    const finDriveFactor = perf.fins === "quad" ? 1.12 : perf.fins === "thruster" ? 1.05 : perf.fins === "twin" ? 1.08 : 0.94;
    const dropMomentumFactor = clamp(state.speedMs / 6.0, 0.55, 1.3);
    const troughSlopePresence = smoothstep(4.0, 11.5, wave.faceSlopeDeg);
    const inWaveTroughBase =
      sDist <= flatsDistLimit + 0.8 && wave.faceSlopeDeg >= 4.2 && wave.frontFaceFactor > -0.02;
    const initialDropBoost = state.rideTimeSec < 2.6 ? 1.32 : 1.0;
    const bottomTurnDrive =
      doingBottomTurn && inWaveTroughBase
        ? (0.58 + 0.72 * state.bottomTurnDepth) *
          troughSlopePresence *
          dropMomentumFactor *
          finDriveFactor *
          initialDropBoost
        : !doingBottomTurn &&
            !turningBackInCutback &&
            state.bottomTurnPower > 0.15 &&
            onFrontWall &&
            sDist < flatsDistLimit &&
            pocketEnergy > 0.18
          ? state.bottomTurnPower * 0.95 * clamp(pocketEnergy, 0, 1.1) * finDriveFactor
          : 0;

    // ── Top-of-Wave Lip Timing Window: Off-the-Lip SNAP, FLOATER, or Peel Over Top! ──
    const inLipZone = sDist >= -1.1 && sDist <= 2.4 && wave.height > 0.45;
    const headingAbs = Math.abs(state.headingRad);
    const climbingTowardLip = headingAbs > 1.22;
    const ridingParallelLip = headingAbs >= 1.1 && headingAbs <= 1.82;

    let snapSpeedBoost = 0;

    if (!inMidAirNow && inLipZone && (climbingTowardLip || state.lipWindowSec > 0)) {
      state.lipWindowSec += clampedDt;
      if (state.lipClimbDir === 0 && headingAbs > 0.35) {
        state.lipClimbDir = state.headingRad >= 0 ? 1 : -1;
      }

      if (ridingParallelLip && sDist > -0.6 && sDist < 1.9) {
        state.floaterSec += clampedDt;
      }

      const reversingBackDown =
        state.lipClimbDir !== 0 && steer === -state.lipClimbDir;
      const inSnapTimingWindow =
        state.lipWindowSec >= 0.06 && state.lipWindowSec <= 0.92;

      if (reversingBackDown && inSnapTimingWindow && state.speedMs > 2.8 && state.snapPulse <= 0.05) {
        const timingBonus =
          state.lipWindowSec >= 0.12 && state.lipWindowSec <= 0.58 ? 1.0 : 0.78;
        const snapAgility = clamp(spec.turnAgility, 0.65, 1.45);
        // Trigger a smooth, fluid tail-pivot whip over ~0.3s (NO 1-frame teleport or rocket speed jump!)
        state.snapPulse = 1.0;
        state.snapDir = state.lipClimbDir === 1 ? -1 : 1;
        state.railLean = state.railLean * 0.35 + state.snapDir * 0.55;
        state.sprayIntensity = 1.0;

        // Realistic speed continuity: carving off the lip pivots your existing momentum cleanly back
        // down the steep wall without jumping to unrealistic speed (gravity accelerates the drop naturally!)
        const pivotSpeed = clamp(state.speedMs * 0.92, 4.2, 7.6);
        const curFwdX = Math.sin(state.headingRad);
        const curFwdZ = -Math.cos(state.headingRad);
        state.vx = curFwdX * pivotSpeed;
        state.vz = curFwdZ * pivotSpeed;

        // Bottom-turn -> Top-Snap combo awards a huge 1.5x power-surfing bonus!
        const comboMult = state.bottomTurnPower > 0.25 ? 1.5 : 1.0;
        state.rideTopSnaps += 1;
        if (comboMult > 1.1) state.ridePowerCombos += 1;
        const pts = Math.round((420 + state.speedMs * 35) * snapAgility * timingBonus * comboMult);
        state.maneuverBanner =
          comboMult > 1.1 ? `🔥 Power Snap +${pts}` : `⚡ Snap +${pts}`;
        state.bottomTurnPower = 0;
        state.maneuverTimer = 1.5;
        state.lipWindowSec = 0;
        state.lipClimbDir = 0;
        state.floaterSec = 0;
      }
    } else {
      if (state.floaterSec >= 0.34 && sDist > 1.8 && headingAbs < 1.35) {
        state.rideFloaters += 1;
        const pts = Math.round(320 + state.floaterSec * 360);
        state.maneuverBanner = `🌊 Floater +${pts}`;
        state.maneuverTimer = 1.4;
        snapSpeedBoost = 1.2;
        state.sprayIntensity = 0.95;
      }
      state.lipWindowSec = Math.max(0, state.lipWindowSec - clampedDt * 3.0);
      if (state.lipWindowSec === 0) state.lipClimbDir = 0;
      state.floaterSec = 0;
    }

    // Recompute unit forward & side vectors aligned with the surfboard's rail!
    const fFwdX = Math.sin(state.headingRad);
    const fFwdZ = -Math.cos(state.headingRad);
    const fSideX = -fFwdZ;
    const fSideZ = fFwdX;

    // 1) Gravity down the wave face projected onto the surfboard's rail heading (water physics skipped mid-air!)
    const isCurrentlyAirborne = state.airHeightM > 0.01 || state.airVy > 0;
    const slopeAccelX = wave.nx * G * 1.52;
    const slopeAccelZ = wave.nz * G * 1.52;
    const rawSlopePush = slopeAccelX * fFwdX + slopeAccelZ * fFwdZ;
    const gravityPush = onFrontWall ? clamp(rawSlopePush, -3.0, 6.8) : -0.45;

    // 2) Board Hydrodynamic Planing Lift Thrust + Realistic Carve / Cutback Speed Scrub!
    //    Hard rail turns & sweeping cutbacks scrub real speed through the arc until you reconnect with the pocket.
    const currentSpeed = Math.hypot(state.vx, state.vz);
    const forwardSpeed = Math.max(0, state.vx * fFwdX + state.vz * fFwdZ);
    const lateralSpeedPrev = state.vx * fSideX + state.vz * fSideZ;
    const railEfficiency = clamp(1.12 - perf.railBiteEase * 0.22, 0.78, 1.08);
    // Bottom turns carry drop speed cleanly around the trough; sweeping cutbacks scrub realistic speed!
    const isCutbackCarve =
      !doingBottomTurn &&
      !snappingDown &&
      (turningBackInCutback || (Math.abs(state.headingRad) > 0.95 && Math.abs(state.railLean) > 0.35));
    const carveScrubCoeff = snappingDown
      ? 0.42
      : doingBottomTurn
        ? 0.06
        : isCutbackCarve
          ? 0.52
          : 0.22;
    const turnScrub = Math.exp(
      -(0.08 + Math.abs(state.railLean) * carveScrubCoeff * railEfficiency) * clampedDt,
    );
    const railSpeed = Math.max(forwardSpeed, currentSpeed * turnScrub);

    // 2.5) BARREL STALL: Hold S (or ↓) while riding to sink the tail & drag your hand in the wall,
    //      smoothly scrubbing down-the-line speed so the peeling barrel catches up and covers you!
    const isStalling = !isCurrentlyAirborne && input.down;
    state.stallBlend += ((isStalling ? 1 : 0) - state.stallBlend) * Math.min(1, clampedDt * 8.5);

    // Planing transition: wide/flat hulls lift onto plane early (low vPlaneMs); rockered shortboards
    // sit slightly heavier below vPlaneMs and then slice cleanly with lower drag once flying on plane!
    const planeBlend = smoothstep(perf.vPlaneMs * 0.62, perf.vPlaneMs * 1.24, railSpeed);
    const flowFactor = clamp(railSpeed / 3.8, 0.22, 1.38);
    const trimFactor = input.up ? 1.16 : isStalling ? 0.34 : 1.0;
    // Heading-aware wave lift: strongest dropping down/across the pocket; diminishes cleanly on high-angle cutbacks & vertical climbs!
    const faceAlign = clamp(0.18 + 0.82 * Math.cos(state.headingRad * 0.78), 0.15, 1.0);
    // Single/double concaves channel water cleanly on plane for extra down-the-line drive
    const contourDrive =
      perf.bottomContour === "single"
        ? 1.08
        : perf.bottomContour === "double"
          ? 1.04
          : perf.bottomContour === "flat"
            ? 1.02
            : 0.96;

    // Crisp pocket-driven lift without double-penalizing mid-face steepness:
    // Full lively drive on real 15°–35° wave walls; cleanly shuts off in the flats (sDist > 6.5m / < 6°)!
    const logSlopeFloor = clamp(boardGlideFactor * 0.34, 0, 0.38) * smoothstep(3.5, 9.0, wave.faceSlopeDeg);
    const slopePower = Math.max(
      logSlopeFloor,
      smoothstep(6.5, 19.5, wave.faceSlopeDeg) * (0.85 + 0.35 * clamp((wave.faceSlopeDeg - 16) / 18, 0, 1.2)),
    );
    // High-volume planing lift boosts low/mid-speed glide while narrow shortboards/guns stay fast on steep walls!
    const highSpeedTaper = smoothstep(5.4, 9.2, railSpeed);
    const ridingLiftEff = clamp(
      0.94 + (metrics.liftThrustRating - 0.9) * (0.72 - highSpeedTaper * 0.45),
      0.88,
      1.24,
    );
    // Digging a heavy rail through a cutback trades forward wave lift for carving turn force!
    const cutbackLiftDamp = isCutbackCarve ? 1.0 - Math.abs(state.railLean) * 0.46 : 1.0;

    const liftDrive =
      onFrontWall && pocketEnergy > 0.04
        ? ridingLiftEff *
          pocketEnergy *
          slopePower *
          (2.05 + 1.55 * flowFactor) *
          trimFactor *
          faceAlign *
          contourDrive *
          cutbackLiftDamp *
          (0.9 + 0.2 * planeBlend)
        : 0;

    // 3) Active Surf Pumping — Smooth raised-sine thrust pulse gated by actual wave-face steepness!
    let railSwitchPump = false;
    if (steer !== 0 && steer !== state.lastSteerSign) {
      const sinceFlip = time - state.lastSteerFlipSec;
      if (state.lastSteerSign !== 0 && sinceFlip >= 0.2 && sinceFlip <= 1.35) {
        railSwitchPump = true;
      }
      state.lastSteerSign = steer;
      state.lastSteerFlipSec = time;
    }

    const PUMP_PULSE_DUR = 0.24;
    if (
      railSwitchPump &&
      !isStalling &&
      state.stamina > 3 &&
      onFrontWall &&
      sDist > -0.25 &&
      sDist < 5.6 &&
      wave.faceSlopeDeg >= 9.5
    ) {
      const cadence = time - state.lastPumpTimeSec;
      const minCadence = clamp(0.21 + (perf.lengthFt - 5.5) * 0.055 + (perf.fins === "single" ? 0.08 : 0), 0.2, 0.56);
      if (cadence >= minCadence) {
        state.lastPumpTimeSec = time;
        const rhythmQuality =
          cadence < minCadence * 1.35 ? 0.8 : cadence <= 1.25 ? 1.0 : 0.86;
        const strengthFactor = 0.76 + (surfer.strength / 100) * 0.5;
        // Shorter, lighter boards with lively rails & fins pump much snappier than 9'2" single-fin logs!
        const finPumpMult = perf.fins === "quad" ? 1.08 : perf.fins === "thruster" ? 1.05 : perf.fins === "twin" ? 1.0 : 0.78;
        const boardPumpAgility = clamp(
          (perf.rockerTurnBoost * finPumpMult) / Math.pow(perf.swingInertia, 0.58),
          0.48,
          1.45,
        );
        // Must actually be on the angled wave face to generate real rail-pump speed (no flat-water wiggling!)
        const slopeLeverage = smoothstep(8, 24, wave.faceSlopeDeg);
        const wavePumpLeverage = (0.18 + clamp(pocketEnergy, 0, 1.2) * 0.92) * (0.35 + 0.65 * slopeLeverage);

        const totalPumpDeltaV =
          1.15 *
          rhythmQuality *
          strengthFactor *
          boardPumpAgility *
          wavePumpLeverage;

        // Raised-sine acceleration pulse: integral over PUMP_PULSE_DUR equals totalPumpDeltaV!
        state.pumpPulseTimer = PUMP_PULSE_DUR;
        state.pumpPulsePeakAccel = (totalPumpDeltaV * Math.PI) / (2 * PUMP_PULSE_DUR);
        state.pumpPulse = 1.0;
        state.ridePumps += 1;
        state.pumpBoostMeter = clamp(totalPumpDeltaV / 2.1, 0.2, 1.0);
        state.stamina = Math.max(0, state.stamina - 2.2);
        state.sprayIntensity = Math.max(state.sprayIntensity, 0.85);
      }
    } else {
      state.stamina = Math.min(100, state.stamina + clampedDt * (7 + surfer.stamina * 0.08));
    }

    let pumpAccel = 0;
    if (state.pumpPulseTimer > 0 && !isStalling && !isCurrentlyAirborne) {
      const phase = 1 - state.pumpPulseTimer / PUMP_PULSE_DUR;
      pumpAccel = Math.sin(clamp(phase, 0, 1) * Math.PI) * state.pumpPulsePeakAccel;
      state.pumpPulseTimer = Math.max(0, state.pumpPulseTimer - clampedDt);
    } else if (isStalling || isCurrentlyAirborne) {
      state.pumpPulseTimer = 0;
    }

    state.currentSlopePush = Math.max(0, gravityPush);
    state.currentLiftThrust = liftDrive + bottomTurnDrive + pumpAccel * 0.4;

    // 4) Hydrodynamic Drag — Smooth Planing Transition (ALWAYS lowers drag onto plane!)
    //    Below vPlaneMs: displacement drag. Above vPlaneMs: silky planing trim drag (`perf.ridingDragIndex`).
    //    Above 6.8 m/s: high-speed wetted-surface drag gently caps huge longboards while narrow shortboards/guns fly!
    // High rocker "plows" flat water, but FITS the concave curve of a steep 20°+ pocket!
    const pocketFitRelief = onFrontWall
      ? smoothstep(16, 34, wave.faceSlopeDeg) * (perf.tailRocker * 0.16 + perf.noseRocker * 0.06)
      : 0;
    const fittedRidingDrag = Math.max(0.68, perf.ridingDragIndex - pocketFitRelief);
    const displacementRideDrag = Math.max(metrics.dragIndex * 1.04, fittedRidingDrag * 1.12);
    const activeRidingDrag =
      displacementRideDrag * (1 - planeBlend) + fittedRidingDrag * planeBlend;
    // Gentle steep-drop nose-plow cue ONLY when pointing straight down a face steeper than pearl tolerance!
    const straightFactor = Math.max(0, Math.cos(state.headingRad));
    const nosePlowExcess =
      straightFactor > 0.65
        ? Math.max(0, wave.faceSlopeDeg - (metrics.pearlToleranceDeg + 2.0)) * straightFactor
        : 0;
    const nosePlowDrag = onFrontWall
      ? clamp(nosePlowExcess * 0.014 * (1 - perf.noseRocker * 0.55), 0, 0.14)
      : 0;
    // Subtle choppy wind-texture drag on flat-rockered wide noses
    const windChopDrag = ((swell.wind ?? 40) / 100) * (1 - perf.noseRocker * 0.5) * perf.noseWidth * 0.032;

    // High-speed wetted-surface ceiling drag (kicks in above 6.2 m/s so narrow shortboards/guns stay faster than 9'2" logs on steep walls!)
    const excessHighSpeed = Math.max(0, railSpeed - 6.2);
    const highSpeedAreaPenalty =
      Math.max(0, perf.lengthFt - 5.9) * 0.032 +
      Math.max(0, perf.widthIn - 19.0) * 0.024 +
      (perf.railProfile === "soft" ? 0.045 : 0);
    const highSpeedAreaDrag = highSpeedAreaPenalty * excessHighSpeed * excessHighSpeed * 0.24;

    // Single unified Speed Boost slider (0 = Pure Pocket -> 0.40 = Fast Crisp Default -> 1.0 = Propelled Jet Surf!)
    const boost = clamp(surfer.speedBoost ?? 0.4, 0, 1);

    // Don't slap flat-water braking onto a real base-of-wave bottom turn right out of the drop!
    const inTrueFlats = inFlats && !(doingBottomTurn && inWaveTroughBase);
    const flatWaterPenalty = onFrontWall || !inTrueFlats ? 1.0 : 2.6 - boost * 1.3;
    const stallDrag = state.stallBlend * 1.25;
    const flatsCarveExtra = inTrueFlats ? 0.14 * (1 - boost * 0.7) : 0;
    // Bottom turns slice cleanly preserving drop speed; sweeping cutbacks dig rail and scrub speed naturally!
    const baseCarveDrag = doingBottomTurn ? 0.025 : isCutbackCarve ? 0.34 : 0.09;
    const carveEdgeDrag =
      (Math.abs(state.railLean) * (baseCarveDrag + flatsCarveExtra) * (1 - boost * 0.42)) /
      Math.max(0.8, perf.railBiteEase);
    const dragRelief = 1 - boost * 0.35;
    const quadDrag =
      (0.029 * activeRidingDrag * dragRelief * (inTrueFlats ? 1.85 - boost * 0.6 : 1.0) + stallDrag * 0.11) *
        railSpeed *
        railSpeed +
      highSpeedAreaDrag * dragRelief;
    const linDrag =
      (0.13 * activeRidingDrag * dragRelief * flatWaterPenalty +
        stallDrag * 0.65 +
        carveEdgeDrag +
        nosePlowDrag +
        windChopDrag) *
      railSpeed;

    // Unified drive: lively natural wave speed at 0% -> fast smooth default at 40% -> roaring Jet Surf at 100%!
    const waveMult = 1.0 + boost * 0.85;
    const scaledGravity = gravityPush > 0 ? gravityPush * (1.0 + boost * 0.5) : gravityPush;
    const jetPropulsion = !isStalling ? boost * boost * 8.5 * (onFrontWall ? 1.0 : 0.78) : 0;
    const netForwardAccel =
      scaledGravity +
      (liftDrive + bottomTurnDrive + pumpAccel) * waveMult +
      jetPropulsion -
      quadDrag -
      linDrag;
    const snapSpeedFloor = snappingDown ? Math.min(currentSpeed, Math.max(5.2, wave.phaseSpeed * 1.0)) : 0;
    const stallGlideFloor = isStalling && onFrontWall ? Math.min(currentSpeed, 2.75) : 0;
    const maxRideSpeedCap = 12.5 + boost * 7.5;
    const newRailSpeed = clamp(
      Math.max(
        railSpeed + netForwardAccel * clampedDt + snapSpeedBoost,
        snapSpeedFloor,
        stallGlideFloor,
      ),
      0.0,
      maxRideSpeedCap,
    );

    // 5) ENERGY-CONSERVING 2D FIN & RAIL HYDRODYNAMICS (True Slip Angle — ZERO free speed!)
    //    Thrusters & Quads lock tightly onto steep faces; Twin Fins & wide tails get playful
    //    skatey drift angle in hard high-speed carves; Single Fins track smoothly — NEVER adding energy!
    const swellRad = (swell.angleDeg * Math.PI) / 180;
    const waveDirX = Math.sin(swellRad);
    const waveDirZ = -Math.cos(swellRad);

    const climbingUpOut = Math.abs(state.headingRad) > 1.56;
    const steepnessStress = onFrontWall ? smoothstep(26, 44, wave.faceSlopeDeg) : 0;
    const edgeSlipFactor = clamp(
      perf.steepWallHold * (1 - steepnessStress * (1.28 - perf.steepWallHold) * 0.42),
      0.45,
      1.35,
    );
    const finLateralDamp = Math.exp(
      -perf.finHoldCoeff * edgeSlipFactor * (0.45 + 0.55 * clamp(newRailSpeed / 4.5, 0.3, 1.4)) * clampedDt,
    );
    const finDriftMult =
      perf.fins === "twin"
        ? doingBottomTurn
          ? 0.55 // Twin keels bite & drive cleanly out of bottom turns without sliding into the flats!
          : 1.25 // Still playfully skatey & drifty on top turns and cutbacks!
        : perf.fins === "single"
          ? 0.35
          : 0.68;
    const driftTargetRad =
      (snappingDown
        ? 0.22
        : Math.max(0, Math.abs(state.railLean) - 0.52) * Math.max(0.05, 1.1 - edgeSlipFactor * 0.62) * 0.28) *
      Math.sign(state.railLean || state.snapDir) *
      clamp(newRailSpeed / 6.0, 0, 1.0) *
      finDriftMult;
    const prevSlipRad =
      currentSpeed > 0.5 ? Math.atan2(lateralSpeedPrev, Math.max(0.2, forwardSpeed)) : 0;
    const slipRad = clamp(
      prevSlipRad * finLateralDamp - driftTargetRad * (1 - finLateralDamp),
      -0.32,
      0.32,
    );
    // Rotate velocity by slipRad while strictly preserving speed magnitude `newRailSpeed`!
    const moveHeading = state.headingRad + slipRad;
    let nextVx = Math.sin(moveHeading) * newRailSpeed;
    let nextVz = -Math.cos(moveHeading) * newRailSpeed;

    // Add gentle natural wave water-parcel carry + subtle up-face pocket suction when stalling in the barrel!
    if (snappingDown) {
      const crossVel = nextVx * waveDirX + nextVz * waveDirZ;
      const minDownFace = wave.phaseSpeed * 1.08;
      if (crossVel < minDownFace) {
        const lipHold = (minDownFace - crossVel) * Math.min(1, clampedDt * 11.5);
        nextVx += waveDirX * lipHold;
        nextVz += waveDirZ * lipHold;
      }
    } else if (onFrontWall && sDist < 6.0 && pocketEnergy > 0.16 && !climbingUpOut) {
      const curCross = nextVx * waveDirX + nextVz * waveDirZ;
      // Stalling near the steep wall lets upward wave-face water flow draw you cleanly into the tube pocket!
      const stallPocketSuction = isStalling ? -1.35 - wave.curl * 0.45 : 0;
      const desiredCross = clamp(
        wave.phaseSpeed + (wave.crestFactor - 0.42) * 2.2 + (input.up ? 0.42 : stallPocketSuction),
        wave.phaseSpeed * 0.32,
        wave.phaseSpeed * 1.24,
      );
      const gentleNudge = (desiredCross - curCross) * Math.min(1, clampedDt * 1.35);
      nextVx += waveDirX * gentleNudge;
      nextVz += waveDirZ * gentleNudge;
    }

    if (!isCurrentlyAirborne) {
      state.vx = nextVx;
      state.vz = nextVz;
    }

    state.x += state.vx * clampedDt;
    state.z += state.vz * clampedDt;
    // Visual roll: bank cleanly relative to the local wave wall slope so deep bottom turns lay
    // steeply into the flat trough (~42°) while high-face carves bite cleanly without plunging into the wall!
    const pumpPitchBob = Math.sin(state.pumpPulse * Math.PI) * -0.09;
    const snapRollKick = Math.sin(state.snapPulse * Math.PI) * state.snapDir * 0.22;
    const railSign = state.railLean >= 0 ? 1 : -1;
    const bottomTurnRollExtra = state.bottomTurnDepth * railSign * 0.34;
    const waveBankRad = clamp(
      Math.atan2(wave.nx * fSideX + wave.nz * fSideZ, Math.max(0.45, wave.ny)),
      -0.48,
      0.48,
    );
    // Relative rail bite on top of wave slope (keeps board & surfer outside steep 35°+ walls!)
    const railBite = clamp(
      state.railLean * 0.52 +
        bottomTurnRollExtra +
        Math.sin(state.pumpPulse * Math.PI) * (steer || 1) * 0.1 +
        snapRollKick,
      -0.74,
      0.74,
    );
    const targetRoll = inMidAirNow ? 0 : clamp(waveBankRad * 0.72 + railBite, -0.78, 0.78);
    state.rollRad += (targetRoll - state.rollRad) * Math.min(1, clampedDt * (inMidAirNow ? 8 : 11));

    const prePose = computeBoardFloatPose(
      state.x,
      state.z,
      fFwdX,
      fFwdZ,
      board,
      metrics.buoyancyRatio,
      "riding",
      time,
      swell,
      bathy,
      wc,
      state.rollRad,
      undefined,
      proRealism,
    );
    // Visual pitch: while airborne, smoothly level out slightly nose-down toward the landing transition
    // (never reading the steep +30° wave wall underneath and leaning backward!)
    const stallPitchLift = state.stallBlend * 0.11;
    const targetPitchNow = inMidAirNow ? -0.06 : prePose.targetPitch + pumpPitchBob + stallPitchLift;
    state.pitchRad += (targetPitchNow - state.pitchRad) * Math.min(1, clampedDt * (inMidAirNow ? 9 : 14));
    const ridePose = computeBoardFloatPose(
      state.x,
      state.z,
      fFwdX,
      fFwdZ,
      board,
      metrics.buoyancyRatio,
      "riding",
      time,
      swell,
      bathy,
      wc,
      state.rollRad,
      state.pitchRad,
      proRealism,
    );
    // ── LIP AIR LAUNCH (World-Space Parabolic Gravity + Lip Ramp + Board Inertia & Tail Rocker!) ──
    const isAirborne = state.airHeightM > 0.01 || state.airVy > 0;
    const insideClosedTube =
      swell.barrelMode !== false &&
      wave.barrelLipHeightM !== null &&
      wave.curl >= 0.88 &&
      sDist < 2.8;
    const inAirLipZone =
      !isAirborne &&
      state.airCooldown <= 0 &&
      sDist >= -0.8 &&
      sDist <= 2.95 &&
      wave.height >= 0.55;
    const hasLipApproachAngle = Math.abs(state.headingRad) >= 0.52 || state.bottomTurnPower >= 0.55;
    const hasDeepBottomTurn = state.bottomTurnPower >= 0.32;
    const hasAirSpeed = state.speedMs >= 3.5;
    const canLaunchAir =
      inAirLipZone && !insideClosedTube && hasDeepBottomTurn && hasAirSpeed && hasLipApproachAngle;
    const wantsAirNow = newAirTrigger || state.airBufferSec > 0;

    if (newAirTrigger && !canLaunchAir && !isAirborne && state.airCooldown <= 0) {
      if (insideClosedTube) {
        state.maneuverBanner = "Exit Barrel";
        state.maneuverTimer = 1.1;
      } else if (!hasDeepBottomTurn) {
        state.maneuverBanner = "Bottom Turn First";
        state.maneuverTimer = 1.1;
      } else if (!hasAirSpeed) {
        state.maneuverBanner = "Need Speed";
        state.maneuverTimer = 1.1;
      } else if (!hasLipApproachAngle) {
        state.maneuverBanner = "Angle Up";
        state.maneuverTimer = 1.0;
      } else if (sDist > 2.95) {
        state.maneuverBanner = "Hit the Lip";
        state.maneuverTimer = 1.0;
      }
    }

    if (wantsAirNow && canLaunchAir) {
      // Launch pop scales with speed, wave lip ramp steepness & curl, wind texture, tail rocker, and 1/swingInertia!
      const rampFactor = clamp(wave.faceSlopeDeg / 28, 0.65, 1.32) * (1 + wave.curl * 0.2);
      const windLift = 1 + ((swell.wind ?? 45) / 100) * 0.12;
      const launchVy = clamp(
        (state.speedMs - 1.8) * 0.52 * rampFactor * perf.airPopMult * windLift,
        2.3,
        5.6,
      );
      const airGravity = G;
      state.airVy = launchVy;
      state.airWorldY = ridePose.y + 0.04;
      state.airHeightM = 0.04;
      state.airElapsedSec = 0;
      state.airDurationSec = Math.max(0.45, (2 * launchVy) / airGravity);
      state.airPeakHeightM = 0;
      state.airIsCombo = state.bottomTurnPower >= 0.65;
      state.airIsSpin360 = false;
      state.airSpinTotalRad = 0;
      state.airSpinRad = 0;
      state.airPitchTweak = 0;
      state.airRollTweak = 0;
      state.airBufferSec = 0;
      state.bottomTurnPower = 0;
      state.snapPulse = 0;
      state.lipWindowSec = 0;
      state.lipClimbDir = 0;
      state.floaterSec = 0;
      state.stamina = Math.max(0, state.stamina - 8);
      state.sprayIntensity = 0.95;

      state.maneuverBanner = "🚀 Air Launch!";
      state.maneuverTimer = 1.1;
    }

    // Smoothly unwind any active 180° reverse tailslide revert back into clean forward rail alignment!
    if (Math.abs(state.revertSpinRad) > 0.01) {
      const unwindStep = (6.4 + perf.rockerTurnBoost * 1.4) * clampedDt;
      if (Math.abs(state.revertSpinRad) <= unwindStep) {
        state.revertSpinRad = 0;
      } else {
        state.revertSpinRad -= Math.sign(state.revertSpinRad) * unwindStep;
      }
      state.sprayIntensity = Math.max(state.sprayIntensity, 0.95);
    }

    // Step TRUE WORLD-SPACE mid-air parabolic trajectory + inertia-scaled mid-air board control!
    // Flying off a high crest over a deeper trough yields realistic extra hangtime!
    let airborneNow = state.airHeightM > 0 || state.airVy > 0;
    if (airborneNow) {
      const airGravity = G;
      state.airElapsedSec += clampedDt;
      state.airVy -= airGravity * clampedDt;
      state.airWorldY += state.airVy * clampedDt;
      state.airHeightM = state.airWorldY - ridePose.y;
      state.airPeakHeightM = Math.max(state.airPeakHeightM, Math.max(0, state.airHeightM));

      // Gentle ballistic lip-projection assist so steep vertical climbs still clear the lip into the transition
      // without overriding horizontal momentum artificially!
      const curAirCross = state.vx * waveDirX + state.vz * waveDirZ;
      const targetAirCross =
        wave.phaseSpeed * 1.28 + (input.up ? 0.85 : input.down ? -0.65 : 0);
      if (curAirCross < targetAirCross) {
        const smoothCarry = (targetAirCross - curAirCross) * Math.min(1, clampedDt * 4.4);
        state.vx += waveDirX * smoothCarry;
        state.vz += waveDirZ * smoothCarry;
      }

      // Live mid-air spin rate scales directly with 1 / swingInertia (perf.airSpinMult):
      //  - Compact 5'8" shortboard whips crisp 180°/360° air reverses!
      //  - 9'2" longboard feels genuinely heavy and slow to rotate mid-air!
      const airSpeedSpinBoost = clamp((state.speedMs - 4.0) / 5.5, 0, 1) * 0.72;
      const naturalAirTurnRate =
        (2.25 + airSpeedSpinBoost) * perf.airSpinMult * 1.65;
      state.airSpinRad -= state.railLean * naturalAirTurnRate * clampedDt;
      state.airSpinTotalRad = Math.max(state.airSpinTotalRad, Math.abs(state.airSpinRad));
      if (steer !== 0) {
        state.vx += fSideX * steer * 1.15 * clampedDt;
        state.vz += fSideZ * steer * 1.15 * clampedDt;
      }
      const targetAirRoll = state.railLean * 0.28;
      state.airRollTweak += (targetAirRoll - state.airRollTweak) * Math.min(1, clampedDt * 8);

      const pitchInput = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      const naturalPitch = state.airVy > 0 ? 0.05 : -0.15;
      const targetAirPitch = pitchInput !== 0 ? pitchInput * 0.24 : naturalPitch;
      state.airPitchTweak += (targetAirPitch - state.airPitchTweak) * Math.min(1, clampedDt * 9);
      if (pitchInput !== 0) {
        const airNudge = -pitchInput * 1.1 * clampedDt;
        state.vx += fFwdX * airNudge;
        state.vz += fFwdZ * airNudge;
      }

      if (state.airHeightM <= 0 && state.airVy < 0) {
        const peakH = state.airPeakHeightM;
        const wasCombo = state.airIsCombo;
        const maxSpinRad = state.airSpinTotalRad;
        const did360 = maxSpinRad >= 4.9;
        const didReverseSpin = !did360 && maxSpinRad >= 2.5;
        const didReEntry = !did360 && !didReverseSpin && maxSpinRad >= 0.7;

        let boardYaw = state.headingRad - state.airSpinRad;
        while (boardYaw > Math.PI) boardYaw -= Math.PI * 2;
        while (boardYaw < -Math.PI) boardYaw += Math.PI * 2;

        const travelHeading = Math.atan2(state.vx, -state.vz);
        let landDelta = boardYaw - travelHeading;
        while (landDelta > Math.PI) landDelta -= Math.PI * 2;
        while (landDelta < -Math.PI) landDelta += Math.PI * 2;
        const absDelta = Math.abs(landDelta);

        const cleanForward = absDelta <= 0.92;
        const smoothReverse = absDelta >= 2.46 && Math.abs(state.airRollTweak) < 0.36;
        // Landing hard nose-down into the flat trough on a flat-nose board can catch/pearl in Pro mode!
        const flatTroughLanding = sDist > 6.2 || wave.faceSlopeDeg < 10;
        const heavyImpact = Math.abs(state.airVy) > 5.4;
        const nosePokeCrash =
          proRealism && flatTroughLanding && heavyImpact && state.airPitchTweak < -0.2 && perf.noseRocker < 0.45;
        const caughtEdgeCrash = !isEasyMode && ((!cleanForward && !smoothReverse) || nosePokeCrash);

        state.airHeightM = 0;
        state.airWorldY = ridePose.y;
        state.airVy = 0;
        state.airSpinRad = 0;
        state.airPitchTweak = 0;
        state.airRollTweak = 0;
        state.airSpinTotalRad = 0;
        state.airCooldown = 0.65;
        airborneNow = false;

        if (caughtEdgeCrash) {
          const breakdown = evaluateWaveScore({
            rideDistanceM: state.rideDistanceM,
            rideTimeSec: state.rideTimeSec,
            maxSpeedMs: state.maxRideSpeedMs,
            bottomTurns: state.rideBottomTurns,
            topSnaps: state.rideTopSnaps,
            powerCombos: state.ridePowerCombos,
            cutbacks: state.rideCutbacks,
            floaters: state.rideFloaters,
            airs: state.rideAirs,
            pumps: state.ridePumps,
            barrelTimeSec: state.rideBarrelSec,
            barrelTakeoff: state.rideBarrelTakeoff,
            endReason: "wipeout",
            customHighlight: nosePokeCrash
              ? "💥 Nose-poked into the flat trough on air landing!"
              : `💥 Caught an edge landing (${Math.round((absDelta * 180) / Math.PI)}° off line)!`,
          });
          state.lastCompletedWave = breakdown;
          state.lastCompletedWaveId += 1;
          state.bestScore = Math.max(state.bestScore, breakdown.totalPoints);

          const sharkMode = rollWipeoutSharkMode();
          state.phase = "wipeout";
          state.wipeoutHoldDown = false;
          state.wipeoutDurationSec = 2.4;
          state.recoveryTimer = 2.4;
          state.wipeoutSharkMode = sharkMode;
          state.boardStolen = false;
          state.sharkThreat = sharkMode === 0 ? 0.25 : sharkMode === 1 ? 0.72 : 1;
          state.inBarrel = false;
          state.stallBlend = 0;
          state.revertSpinRad = 0;
          state.sprayIntensity = 1.0;
          state.banner = nosePokeCrash ? "💥 Pearled" : "💥 Caught Edge";
          state.feedbackNote = nosePokeCrash
            ? "Aim your landing into the sloped wave transition (or add nose rocker in the Shaping Room)!"
            : "Land straight forward (or cleanly 180° reverse for an auto-revert) using ←/→ in the air!";
          return state;
        }

        if (smoothReverse) {
          const rideHeading = clamp(travelHeading, -1.35, 1.35);
          state.headingRad = rideHeading;
          let revOffset = rideHeading - boardYaw;
          while (revOffset > Math.PI) revOffset -= Math.PI * 2;
          while (revOffset < -Math.PI) revOffset += Math.PI * 2;
          state.revertSpinRad = revOffset;
        } else {
          state.headingRad = clamp(boardYaw, -1.35, 1.35);
          state.revertSpinRad = 0;
        }

        if (sDist >= -0.45) {
          // Stomping into the sloped wave transition retains clean speed; landing out in the flats absorbs more!
          const transitionBonus = !flatTroughLanding ? 0.96 : 0.78;
          const landFwdX = Math.sin(state.headingRad);
          const landFwdZ = -Math.cos(state.headingRad);
          const landSpeed = clamp(
            Math.max(
              Math.hypot(state.vx, state.vz) * (smoothReverse ? 0.88 : transitionBonus),
              wave.phaseSpeed * (flatTroughLanding ? 0.86 : 1.06),
            ),
            3.8,
            9.0,
          );
          state.vx = landFwdX * landSpeed;
          state.vz = landFwdZ * landSpeed;
          state.railLean *= 0.2;
          state.snapPulse = 0;
          state.offWaveSec = 0;
          state.lipWindowSec = 0;
          state.lipClimbDir = 0;
          state.floaterSec = 0;

          state.rideAirs += 1;
          if (wasCombo) state.ridePowerCombos += 1;
          state.pumpPulse = 1.0;
          state.sprayIntensity = 1.0;
          const basePts = did360 ? 2250 : smoothReverse ? 2050 : didReverseSpin ? 1800 : didReEntry ? 1550 : 1400;
          const pts = Math.round(basePts * (wasCombo ? 1.3 : 1.0) * clamp(peakH / 0.9, 0.85, 1.35));
          state.maneuverBanner = did360
            ? `🚀 360° Air +${pts}`
            : smoothReverse
              ? `🔄 Air Reverse +${pts}`
              : didReEntry
                ? `🚀 Air Re-Entry +${pts}`
                : `🚀 Grab Air +${pts}`;
          state.maneuverTimer = 1.65;
        }
      }
    }

    state.y = airborneNow ? Math.max(ridePose.y, state.airWorldY) : ridePose.y;
    state.speedMs = Math.hypot(state.vx, state.vz);

    // Spray rooster-tail: deep bottom turns & hand-drag barrel stalls throw rich glassy spray (none mid-air!)
    state.sprayIntensity = airborneNow
      ? 0.08
      : clamp(
          (state.speedMs - 2.2) / 6.0 +
            Math.abs(state.railLean) * 0.42 +
            state.bottomTurnDepth * 0.55 +
            state.stallBlend * 0.48 +
            state.pumpPulse * 0.45 +
            state.snapPulse * 0.8,
          0.08,
          1.0,
        );

    // Telemetry & Scoring
    state.rideTimeSec += clampedDt;
    state.rideDistanceM += state.speedMs * clampedDt;
    state.maxRideSpeedMs = Math.max(state.maxRideSpeedMs, state.speedMs);

    const pocketBonus = wave.breaking > 0.18 && wave.breaking < 0.92 && wave.faceSlopeDeg > 11 ? 2.2 : 1.0;
    // Truly inside the barrel when underneath the pitched arching roof (`barrelLipHeightM !== null`)
    // and clear of the crashing front waterfall wall!
    const inTube =
      swell.barrelMode !== false &&
      onFrontWall &&
      !wave.barrelLipHitZone &&
      wave.barrelLipHeightM !== null &&
      sDist > 0.25 &&
      sDist < 7.4;
    const handsFreeTube = inTube && !isStalling && state.stallBlend < 0.25;
    state.inBarrel = inTube;
    // Only hands-free barrel riding (no hand-drag stall!) earns Barrel Time & Barrel Bonus points!
    if (handsFreeTube) state.rideBarrelSec += clampedDt;
    const barrelBonus = handsFreeTube ? 2.8 : 1.0;
    // Sync live rideScore directly with the exact 1,000-pts-per-judge-point formula!
    const liveEval = evaluateWaveScore({
      rideDistanceM: state.rideDistanceM,
      rideTimeSec: state.rideTimeSec,
      maxSpeedMs: state.maxRideSpeedMs,
      bottomTurns: state.rideBottomTurns,
      topSnaps: state.rideTopSnaps,
      powerCombos: state.ridePowerCombos,
      cutbacks: state.rideCutbacks,
      floaters: state.rideFloaters,
      airs: state.rideAirs,
      pumps: state.ridePumps,
      barrelTimeSec: state.rideBarrelSec,
      barrelTakeoff: state.rideBarrelTakeoff,
      endReason: "peeled",
    });
    state.rideScore = liveEval.totalPoints;
    state.bestScore = Math.max(state.bestScore, liveEval.totalPoints);
    creditDolphinPoints(state, state.rideScore);

    // ── SEA LION COLLISION: Crashing into a Sea Lion Popping Up on the Wave! ──
    if (state.pendingSeaLionCrash && !dolphinProtected) {
      state.pendingSeaLionCrash = false;
      const breakdown = evaluateWaveScore({
        rideDistanceM: state.rideDistanceM,
        rideTimeSec: state.rideTimeSec,
        maxSpeedMs: state.maxRideSpeedMs,
        bottomTurns: state.rideBottomTurns,
        topSnaps: state.rideTopSnaps,
        powerCombos: state.ridePowerCombos,
        cutbacks: state.rideCutbacks,
        floaters: state.rideFloaters,
        airs: state.rideAirs,
        pumps: state.ridePumps,
        barrelTimeSec: state.rideBarrelSec,
        barrelTakeoff: state.rideBarrelTakeoff,
        endReason: "wipeout",
        customHighlight: "🦭 Collided with a sea lion on the wave!",
      });
      state.lastCompletedWave = breakdown;
      state.lastCompletedWaveId += 1;
      state.bestScore = Math.max(state.bestScore, breakdown.totalPoints);

      const sharkMode = rollWipeoutSharkMode();
      state.phase = "wipeout";
      state.wipeoutSharkMode = sharkMode;
      state.boardStolen = false;
      state.sharkThreat = sharkMode === 0 ? 0.25 : sharkMode === 1 ? 0.72 : 1;
      state.lipHitExposureSec = 0;
      state.inBarrel = false;
      state.stallBlend = 0;
      state.sprayIntensity = 1.0;

      if (gameMode === "free") {
        const holdDur = 2.2;
        state.wipeoutHoldDown = true;
        state.wipeoutDurationSec = holdDur;
        state.recoveryTimer = holdDur;
        state.vx = waveDirX * wave.phaseSpeed * 0.65;
        state.vz = waveDirZ * wave.phaseSpeed * 0.65;
      } else {
        state.wipeoutHoldDown = false;
        state.wipeoutDurationSec = 2.4;
        state.recoveryTimer = 2.4;
      }
      state.banner = "🦭 Sea Lion!";
      state.feedbackNote =
        "Bumped into a sea lion popping up on the wave! Carve around or air over them!";
      return state;
    }

    // ── SHARK CHASE: Riding Straight Too Long Without Turning! ───────────
    // If you cruise straight without carving a turn (`|railLean| < 0.34`), a shark locks onto your tail
    // after 1.6s and lunges up to STEAL YOUR SURFBOARD at 4.2s! Carve a turn to shake it off!
    const activelyCarving =
      dolphinProtected ||
      Math.abs(state.railLean) >= 0.34 ||
      state.snapPulse > 0.08 ||
      airborneNow ||
      state.inBarrel ||
      Math.abs(state.revertSpinRad) > 0.1;
    if (activelyCarving) {
      state.straightLineSec = Math.max(0, state.straightLineSec - clampedDt * 4.5);
    } else if (state.rideTimeSec > 0.45) {
      state.straightLineSec += clampedDt;
    }

    state.sharkThreat = clamp((state.straightLineSec - 1.6) / 2.6, 0, 1);

    if (state.straightLineSec >= 4.2) {
      const breakdown = evaluateWaveScore({
        rideDistanceM: state.rideDistanceM,
        rideTimeSec: state.rideTimeSec,
        maxSpeedMs: state.maxRideSpeedMs,
        bottomTurns: state.rideBottomTurns,
        topSnaps: state.rideTopSnaps,
        powerCombos: state.ridePowerCombos,
        cutbacks: state.rideCutbacks,
        floaters: state.rideFloaters,
        airs: state.rideAirs,
        pumps: state.ridePumps,
        barrelTimeSec: state.rideBarrelSec,
        barrelTakeoff: state.rideBarrelTakeoff,
        endReason: "shark",
      });
      state.lastCompletedWave = breakdown;
      state.lastCompletedWaveId += 1;
      state.bestScore = Math.max(state.bestScore, breakdown.totalPoints);

      state.phase = "wipeout";
      state.wipeoutHoldDown = false;
      state.wipeoutDurationSec = 2.4;
      state.recoveryTimer = 2.4;
      state.wipeoutSharkMode = 2;
      state.boardStolen = true;
      state.sharkThreat = 1;
      state.sharkStealElapsed = 0;
      state.sharkStealX = state.x;
      state.sharkStealZ = state.z;
      state.sharkStealHeading = state.headingRad;
      state.straightLineSec = 0;
      state.inBarrel = false;
      state.stallBlend = 0;
      state.sprayIntensity = 1.0;
      state.banner = "🦈 Shark Got Board!";
      state.feedbackNote =
        "You rode straight too long without turning! Carve ←/→ turns to shake the shark next time!";
      return state;
    }

    if (state.maneuverTimer > 0 && state.maneuverBanner) {
      state.banner = state.maneuverBanner;
    } else if (state.sharkThreat > 0.12) {
      state.banner = "🦈 Shark — Turn!";
    } else if (state.floaterSec > 0.18) {
      state.banner = "🌊 Floater";
    } else if (canLaunchAir) {
      state.banner = "🚀 Air Ready";
    } else if (state.lipWindowSec > 0.08) {
      state.banner = "At the Lip";
    } else if (state.bottomTurnDepth > 0.42) {
      state.banner = "Bottom Turn";
    } else if (state.pumpPulse > 0.45) {
      state.banner = "Pumping";
    } else if (handsFreeTube) {
      state.banner = "🔥 In the Barrel";
    } else if (inTube && isStalling) {
      state.banner = "✋ Tube Stall";
    } else if (isStalling) {
      state.banner = "✋ Stalling";
    } else if (pocketBonus > 1.5) {
      state.banner = "In the Pocket";
    } else if (wave.faceSlopeDeg < minShoulderSlopeDeg) {
      state.banner = "Soft Shoulder";
    } else {
      state.banner = "On the Face";
    }

    // ── Ride End Conditions (True Surfing Physics + Fair Makeable Barrel Lip Collision!) ──
    // 1) Barrel Mode Front Crashing Lip Collision vs Open Tube End:
    //    - Easy Mode: crash-free free-for-all — lip & barrel roof NEVER knock you off!
    //    - Mid & Pro Modes: punching through the crashing front lip wall or driving into the barrel roof crashes you!
    const barrelActive = swell.barrelMode !== false && wave.curl >= 0.35;
    const inHeavyLipHazard =
      !isEasyMode &&
      !airborneNow &&
      swell.barrelMode !== false &&
      state.rideTimeSec > 0.7 &&
      wave.barrelLipHitZone;

    if (inHeavyLipHazard) {
      state.lipHitExposureSec += clampedDt;
    } else {
      state.lipHitExposureSec = Math.max(0, state.lipHitExposureSec - clampedDt * 4.0);
    }

    const hitByFallingLip = !isEasyMode && state.lipHitExposureSec >= 0.06;
    // Coming up into the curved upper roof / back of the barrel crashes IMMEDIATELY on contact
    // (disabled in Easy Mode free-for-all!)
    const roofClearanceM =
      wave.barrelLipHeightM !== null ? wave.barrelLipHeightM - wave.height : 99;
    const hitBarrelCeiling =
      !isEasyMode &&
      !airborneNow &&
      swell.barrelMode !== false &&
      state.rideTimeSec > 0.55 &&
      ((wave.barrelLipHeightM !== null && sDist < 2.5 && roofClearanceM < 0.82) ||
        (barrelActive &&
          (sDist < 1.35 || (state.snapPulse <= 0.02 && sDist < 1.85 && climbingUpOut))));
    const suckedOverFalls = hitBarrelCeiling;

    if (hitByFallingLip || suckedOverFalls) {
      const breakdown = evaluateWaveScore({
        rideDistanceM: state.rideDistanceM,
        rideTimeSec: state.rideTimeSec,
        maxSpeedMs: state.maxRideSpeedMs,
        bottomTurns: state.rideBottomTurns,
        topSnaps: state.rideTopSnaps,
        powerCombos: state.ridePowerCombos,
        cutbacks: state.rideCutbacks,
        floaters: state.rideFloaters,
        airs: state.rideAirs,
        pumps: state.ridePumps,
        barrelTimeSec: state.rideBarrelSec,
        barrelTakeoff: state.rideBarrelTakeoff,
        endReason: "wipeout",
        customHighlight: suckedOverFalls
          ? "💥 Pitched through the barrel roof! Stay low on the wall!"
          : "💥 Crushed by the falling barrel lip!",
      });
      state.lastCompletedWave = breakdown;
      state.lastCompletedWaveId += 1;
      state.bestScore = Math.max(state.bestScore, breakdown.totalPoints);

      const sharkMode = rollWipeoutSharkMode();
      state.phase = "wipeout";
      state.wipeoutSharkMode = sharkMode;
      state.boardStolen = false;
      state.sharkThreat = sharkMode === 0 ? 0.25 : sharkMode === 1 ? 0.72 : 1;
      state.lipHitExposureSec = 0;
      state.inBarrel = false;
      state.stallBlend = 0;
      state.sprayIntensity = 1.0;

      if (gameMode === "free") {
        // Free Surf: authentic underwater hold-down, spin-cycle tumble & shoreward whitewater push-back!
        const holdDur = clamp(2.1 + swell.height * 0.55, 2.4, 4.0);
        state.wipeoutHoldDown = true;
        state.wipeoutDurationSec = holdDur;
        state.recoveryTimer = holdDur;
        state.vx = waveDirX * wave.phaseSpeed * 1.1;
        state.vz = waveDirZ * wave.phaseSpeed * 1.1;
        state.banner = suckedOverFalls ? "💥 Pitched" : "💥 Smashed";
        state.feedbackNote = suckedOverFalls
          ? "Tossed out of the barrel and held down in the whitewater — wait to surface and paddle back out!"
          : "Pushed back by the crashing lip — ride out the hold-down and paddle back out to the peak!";
      } else {
        state.wipeoutHoldDown = false;
        state.wipeoutDurationSec = 2.4;
        state.recoveryTimer = 2.4;
        if (suckedOverFalls) {
          state.vx = waveDirX * wave.phaseSpeed * 0.65;
          state.vz = waveDirZ * wave.phaseSpeed * 0.65;
        }
        state.banner = suckedOverFalls ? "💥 Pitched" : "💥 Smashed";
        state.feedbackNote = suckedOverFalls
          ? `Crashed out through the top of the barrel! Stay low on the concave wall and exit out the open end!`
          : `Hit by the falling front lip! Stay tucked inside the pocket and shoot out the open end!`;
      }
      return state;
    }

    // 2) Strictly prevent riding through the back of the wave (ALL modes — paused while mid-air!)
    const peeledOverTop =
      !airborneNow &&
      state.rideTimeSec > 0.6 &&
      (sDist < -0.6 ||
        (state.snapPulse <= 0.02 &&
          (sDist < -0.35 || (sDist < 0.2 && climbingUpOut && state.lipWindowSec > 0.65))));

    // 2) Lost wave push on too-flat a shoulder for your board's length & lift
    if (!onFrontWall || (wave.faceSlopeDeg < minShoulderSlopeDeg && pocketEnergy < 0.14)) {
      state.offWaveSec += clampedDt;
    } else {
      state.offWaveSec = Math.max(0, state.offWaveSec - clampedDt * 2.4);
    }

    const tooShallow = state.z < -104 || wave.depth < 0.28;
    const outOfBounds = Math.abs(state.x) > 188;
    const bogSpeedMin = clamp(perf.vPlaneMs * 0.88, 1.45, 2.65);
    const bogTimeMin = 1.65 + boardGlideFactor * 0.85;
    const boggedOffPlane =
      state.rideTimeSec > 2.0 && state.offWaveSec > bogTimeMin && state.speedMs < bogSpeedMin;

    if (peeledOverTop || tooShallow || outOfBounds || boggedOffPlane) {
      const endReason = peeledOverTop ? "peeled" : boggedOffPlane ? "shoulder" : "completed";
      const breakdown = evaluateWaveScore({
        rideDistanceM: state.rideDistanceM,
        rideTimeSec: state.rideTimeSec,
        maxSpeedMs: state.maxRideSpeedMs,
        bottomTurns: state.rideBottomTurns,
        topSnaps: state.rideTopSnaps,
        powerCombos: state.ridePowerCombos,
        cutbacks: state.rideCutbacks,
        floaters: state.rideFloaters,
        airs: state.rideAirs,
        pumps: state.ridePumps,
        barrelTimeSec: state.rideBarrelSec,
        barrelTakeoff: state.rideBarrelTakeoff,
        endReason,
      });
      state.lastCompletedWave = breakdown;
      state.lastCompletedWaveId += 1;
      state.bestScore = Math.max(state.bestScore, breakdown.totalPoints);

      state.phase = "waiting";
      const spawn = getLineupSpawn(bathy);
      const finalScore = breakdown.totalPoints;
      if (peeledOverTop) {
        state.banner = `Peeled Off · ${breakdown.judgeScore.toFixed(1)}`;
        state.feedbackNote = `${breakdown.highlight} · ${breakdown.rideDistanceM}m in ${breakdown.rideTimeSec}s`;
      } else if (boggedOffPlane) {
        state.banner = `Lost Shoulder · ${breakdown.judgeScore.toFixed(1)}`;
        state.feedbackNote = `${breakdown.highlight} · ${breakdown.rideDistanceM}m in ${breakdown.rideTimeSec}s`;
      } else {
        state.banner = `Wave Done · ${breakdown.judgeScore.toFixed(1)}`;
        state.feedbackNote = `${breakdown.highlight} · ${breakdown.rideDistanceM}m · Peak ${breakdown.maxSpeedMs} m/s`;
      }
      if (gameMode === "comp") {
        // Competition turn ends here; reset cleanly to lineup spawn for next turn
        state.x = spawn.x;
        state.z = spawn.z;
        state.vx = 0;
        state.vz = 0;
        state.headingRad = 0;
      } else {
        // Free Surf: NEVER reset your position — stay right where you kicked out & keep surfing!
        state.x = clamp(state.x, -235, 235);
        state.z = clamp(state.z, -95, 160);
        state.vx *= 0.45;
        state.vz *= 0.45;
      }
      state.railLean = 0;
      state.bottomTurnDepth = 0;
      state.bottomTurnPower = 0;
      state.standBlend = 0;
      state.catchProgress = 0;
      state.offWaveSec = 0;
      state.lipWindowSec = 0;
      state.lipClimbDir = 0;
      state.floaterSec = 0;
      state.pumpPulse = 0;
      state.pumpPulseTimer = 0;
      state.pumpPulsePeakAccel = 0;
      state.snapPulse = 0;
      state.pumpBoostMeter = 0;
      state.maneuverTimer = 0;
      state.sprayIntensity = 0;
      state.inBarrel = false;
      state.stallBlend = 0;
      state.airWorldY = 0;
    }

    return state;
  }

  // ── WAITING / PADDLING / POPUP_READY PHASES (360° FREE-OCEAN PADDLING + DUCK DIVE!) ──
  state.inBarrel = false;
  state.stallBlend = 0;
  state.standBlend = Math.max(0, state.standBlend - clampedDt * 4.5);

  const isTurtleBoard = board.volumeL > 46;
  const DUCK_DIVE_DURATION = isTurtleBoard ? 1.55 : 1.35;
  const duckDiveStaminaCost = isTurtleBoard
    ? 12
    : clamp(10 + board.volumeL * 0.18, 12, 22);

  if (newDuckDiveTrigger && state.duckDiveTimer <= 0 && state.duckDiveCooldown <= 0) {
    if (state.stamina >= 8) {
      state.stamina = Math.max(0, state.stamina - duckDiveStaminaCost);
      state.duckDiveTimer = DUCK_DIVE_DURATION;
      state.duckDiveCooldown = DUCK_DIVE_DURATION + 0.35;
      state.catchProgress = 0;
      state.isBursting = false;
      state.lipHitExposureSec = 0;
      state.sprayIntensity = 0.85;
      const ddFwdX = Math.sin(state.headingRad);
      const ddFwdZ = -Math.cos(state.headingRad);
      const plungeBoost = isTurtleBoard ? 0.2 : 1.15;
      state.vx += ddFwdX * plungeBoost;
      state.vz += ddFwdZ * plungeBoost;
      if (state.phase === "popup_ready") state.phase = "paddling";
    } else {
      state.maneuverBanner = "Low Stamina";
      state.maneuverTimer = 1.2;
    }
  }

  const isDuckDiving = state.duckDiveTimer > 0;
  let duckDivePitchOffset = 0;
  if (isDuckDiving) {
    state.duckDiveTimer = Math.max(0, state.duckDiveTimer - clampedDt);
    const p = clamp(1 - state.duckDiveTimer / DUCK_DIVE_DURATION, 0, 1);
    if (isTurtleBoard) {
      // Turtle Roll (>46L): flipped hull sits shallower near surface (~0.55–0.75m) while surfer grips rails underneath!
      const maxTurtleDepth = clamp(0.74 - (board.volumeL - 46) * 0.004, 0.55, 0.74);
      state.duckDiveDepth = Math.pow(Math.sin(p * Math.PI), 0.72) * maxTurtleDepth;
      duckDivePitchOffset = -0.16 * Math.sin(p * Math.PI);
    } else {
      const maxDiveDepth = clamp(1.55 - (board.volumeL - 28) * 0.008, 1.05, 1.55);
      state.duckDiveDepth = Math.pow(Math.sin(p * Math.PI), 0.85) * maxDiveDepth;
      // Phase 1 (0..0.35): push nose sharply DOWN (-35°) -> Phase 2 (0.35..0.7): glide flat deep under wave
      // -> Phase 3 (0.7..1.0): nose rockets UP (+28°) popping cleanly out the back!
      if (p < 0.35) {
        duckDivePitchOffset = -0.62 * Math.sin((p / 0.35) * Math.PI * 0.5);
      } else if (p < 0.7) {
        duckDivePitchOffset = -0.62 * (1 - (p - 0.35) / 0.35);
      } else {
        duckDivePitchOffset = 0.48 * Math.sin(((p - 0.7) / 0.3) * Math.PI);
      }
    }
    if (p > 0.85) state.sprayIntensity = Math.max(state.sprayIntensity, 0.7);
  } else {
    state.duckDiveDepth = Math.max(0, state.duckDiveDepth - clampedDt * 5.0);
  }

  // Full 360° steering with ←/→ so you can paddle out to the lineup (+Z), along the reef (±X),
  // or turn shoreward (-Z) to hunt and catch any wave anywhere in the ocean!
  const yawRate = clamp(2.22 / Math.pow(perf.swingInertia, 0.28), 1.48, 2.38);
  if (input.left) state.headingRad -= yawRate * clampedDt;
  if (input.right) state.headingRad += yawRate * clampedDt;
  // Normalize cleanly to (-π, +π] so 0 = shore (-Z), ±π = straight offshore (+Z)
  while (state.headingRad > Math.PI) state.headingRad -= Math.PI * 2;
  while (state.headingRad <= -Math.PI) state.headingRad += Math.PI * 2;

  const pFwdX = Math.sin(state.headingRad);
  const pFwdZ = -Math.cos(state.headingRad);

  const swellRad = (swell.angleDeg * Math.PI) / 180;
  const waveDirX = Math.sin(swellRad);
  const waveDirZ = -Math.cos(swellRad);
  // Alignment with wave travel direction: +1 = pointing straight with wave, 0 = sideways, -1 = paddling out to sea
  const waveAlignDot = pFwdX * waveDirX + pFwdZ * waveDirZ;

  // Check for POP-UP trigger when wave has lifted & captured the board!
  // Easy & Intermediate allow seamless burst-release pop-up; Advanced requires deliberate timed SPACE / ↑!
  const burstReleasePopUp =
    catchDifficulty !== "advanced" &&
    state.phase === "popup_ready" &&
    state.catchProgress >= (catchDifficulty === "easy" ? 0.65 : 0.78) &&
    !input.spaceDown;
  const earlyPopupFloor =
    catchDifficulty === "easy" ? 0.35 : catchDifficulty === "intermediate" ? 0.56 : 0.74;
  const wantsPopUp =
    waveAlignDot > 0.25 &&
    ((state.phase === "popup_ready" && (newSpaceTap || newPopupTrigger || burstReleasePopUp)) ||
      (state.catchProgress >= earlyPopupFloor && newPopupTrigger));

  if (wantsPopUp) {
    // Check for pearling (nose-diving) on steep faces if takeoff angle is too straight!
    const takeoffAngleAbs = Math.abs((state.headingRad * 180) / Math.PI);
    const effectiveDropSlope = wave.faceSlopeDeg * Math.cos(clamp(state.headingRad, -1.4, 1.4) * 0.9);
    const pearlMargin = catchDifficulty === "advanced" ? -2.5 : catchDifficulty === "easy" ? 4.0 : 0;

    if (
      !isEasyMode &&
      wave.faceSlopeDeg > (catchDifficulty === "advanced" ? 26 : 29) &&
      effectiveDropSlope > metrics.pearlToleranceDeg + pearlMargin
    ) {
      state.lastCompletedWave = evaluateWaveScore({
        rideDistanceM: 0,
        rideTimeSec: 0,
        maxSpeedMs: state.speedMs,
        bottomTurns: 0,
        topSnaps: 0,
        powerCombos: 0,
        cutbacks: 0,
        floaters: 0,
        pumps: 0,
        barrelTimeSec: 0,
        endReason: "wipeout",
        customHighlight: "💥 Pearled (nose-dived) on the steep drop — angle 25°–45°!",
      });
      const sharkMode = rollWipeoutSharkMode();
      state.lastCompletedWaveId += 1;
      state.phase = "wipeout";
      state.wipeoutHoldDown = false;
      state.wipeoutDurationSec = 2.4;
      state.recoveryTimer = 2.4;
      state.wipeoutSharkMode = sharkMode;
      state.boardStolen = false;
      state.sharkThreat = sharkMode === 0 ? 0.25 : sharkMode === 1 ? 0.72 : 1;
      state.banner = "💥 Pearled";
      state.feedbackNote = `Steep ${wave.faceSlopeDeg.toFixed(0)}° drop exceeded your board's ${metrics.pearlToleranceDeg.toFixed(0)}° straight-drop rocker limit (angle ${takeoffAngleAbs.toFixed(0)}°). Angle 25°–45° with ←/→ or add rocker!`;
      state.sprayIntensity = 1.0;
      return state;
    }

    // Successful Pop-Up!!
    state.phase = "riding";
    state.headingRad = wrapAngle(state.headingRad);
    state.wavesCaught += 1;
    state.takeoffAngleDeg = (state.headingRad * 180) / Math.PI;
    state.rideTimeSec = 0;
    state.rideDistanceM = 0;
    state.rideBottomTurns = 0;
    state.rideTopSnaps = 0;
    state.ridePowerCombos = 0;
    state.rideCutbacks = 0;
    state.rideFloaters = 0;
    state.rideAirs = 0;
    state.ridePumps = 0;
    state.airHeightM = 0;
    state.airVy = 0;
    state.airSpinRad = 0;
    state.airPitchTweak = 0;
    state.airRollTweak = 0;
    state.revertSpinRad = 0;
    state.straightLineSec = 0;
    state.sharkThreat = 0;
    state.boardStolen = false;
    state.wipeoutSharkMode = 0;
    state.rideBarrelSec = 0;
    // Huge bonus for high-commitment Barrel Takeoff (popping up directly underneath the pitching barrel roof!)
    const poppedInBarrel =
      swell.barrelMode !== false &&
      !wave.barrelLipHitZone &&
      (wave.barrelLipHeightM !== null || wave.curl >= 0.45) &&
      wave.signedDistFromCrest >= 0.1 &&
      wave.signedDistFromCrest <= 7.4;
    state.rideBarrelTakeoff = poppedInBarrel;
    state.inBottomTurnCounted = false;
    state.cutbackPeakHeadingRad = state.headingRad;
    state.cutbackCooldownSec = 0.6;
    state.lipHitExposureSec = 0;
    state.offWaveSec = 0;
    state.pumpPulse = 0;
    state.pumpBoostMeter = 0;
    state.lastPumpTimeSec = time;
    const diffMult = catchDifficulty === "advanced" ? 1.5 : catchDifficulty === "intermediate" ? 1.15 : 1.0;
    state.rideScore =
      Math.round((100 + wave.faceSlopeDeg * 6 + takeoffAngleAbs * 2) * diffMult) +
      (poppedInBarrel ? 2200 : 0);
    state.lastCreditedRideScore = 0;
    creditDolphinPoints(state, state.rideScore);
    state.maxRideSpeedMs = Math.max(state.speedMs, wave.phaseSpeed * 0.85);

    const rPopFwdX = Math.sin(state.headingRad);
    const rPopFwdZ = -Math.cos(state.headingRad);
    const boostPop = clamp(surfer.speedBoost ?? 0.4, 0, 1);
    const slopeDropSpeed = clamp(wave.faceSlopeDeg * 0.19, 1.1, 4.2);
    const dropBoost =
      Math.max(state.speedMs + 0.95, wave.phaseSpeed * 0.88 + slopeDropSpeed * 0.9) *
      (1 + boostPop * 0.14);
    state.vx = rPopFwdX * dropBoost;
    state.vz = rPopFwdZ * dropBoost;
    if (poppedInBarrel) {
      state.maneuverBanner = "🔥 Barrel Takeoff";
      state.maneuverTimer = 1.7;
      state.banner = "🔥 Barrel Takeoff";
      state.feedbackNote = `High-commitment pop-up right inside the barrel! Hold your line and shoot out the open end for full points!`;
      state.sprayIntensity = 1.0;
    } else {
      state.banner = "Dropped In!";
      state.feedbackNote = `Carve ←/→ to PUMP speed · Hold S to STALL & pull into the barrel · Reverse ←/→ at the lip to SNAP!`;
      state.sprayIntensity = 0.75;
    }
    return state;
  }

  // ── Paddling: ↑ Cruise Paddle, Tap SPACE for Strong Strokes, Hold SPACE for Burst Power ──
  const canBurst =
    !isDuckDiving &&
    input.spaceDown &&
    state.spaceHoldSec >= BURST_HOLD_THRESHOLD_SEC &&
    state.stamina > 1;
  state.isBursting = canBurst;

  let paddleThrust = 0;
  let targetTopSpeed = metrics.cruiseSpeedMs;

  if (!isDuckDiving && newSpaceTap && state.stamina > 2) {
    // Crisp discrete freestyle stroke impulse from tapping Spacebar!
    state.strokeSide = state.strokeSide === 1 ? -1 : 1;
    state.strokePulse = 1.0;
    state.activePaddleSec = 0.68;
    state.stamina = Math.max(0, state.stamina - (3.4 - surfer.stamina * 0.014));
    const curFwd = state.vx * pFwdX + state.vz * pFwdZ;
    const strokeBoost = Math.max(0.45, (metrics.cruiseSpeedMs - curFwd) * 0.72 + 0.65);
    state.vx += pFwdX * strokeBoost;
    state.vz += pFwdZ * strokeBoost;
    state.sprayIntensity = Math.max(state.sprayIntensity, 0.42);
    if (state.phase === "waiting") state.phase = "paddling";
  }

  if (canBurst) {
    // BURST POWER SPRINT! High-cadence sprint draining stamina at 100 / burstDurationSec
    targetTopSpeed = metrics.burstSpeedMs;
    const drainPerSec = 100 / metrics.burstDurationSec;
    state.stamina = Math.max(0, state.stamina - drainPerSec * clampedDt);
    paddleThrust = metrics.burstAccelMs2 * 1.5;
    state.activePaddleSec = 0.75;
    state.strokeTimer += clampedDt * 9.8;
    if (state.strokeTimer >= 1) {
      state.strokeTimer -= 1;
      state.strokeSide = state.strokeSide === 1 ? -1 : 1;
      state.strokePulse = 1.0;
    }
    state.sprayIntensity = 0.85;
    if (state.phase === "waiting") state.phase = "paddling";
  } else if (!isDuckDiving && input.up && state.stamina > 1) {
    // Smooth continuous CRUISE PADDLE along surfboard nose direction (free ocean exploration & positioning!)
    targetTopSpeed = metrics.cruiseSpeedMs * 0.94;
    paddleThrust = metrics.burstAccelMs2 * 0.78;
    state.activePaddleSec = 0.52;
    // Very light stamina cost on cruise paddle (slower recovery if low, never drains out when cruising out to sea!)
    const cruiseStaminaDelta = state.stamina > 55 ? -2.2 : 3.5;
    state.stamina = clamp(state.stamina + cruiseStaminaDelta * clampedDt, 0, 100);
    state.strokeTimer += clampedDt * 5.2;
    if (state.strokeTimer >= 1) {
      state.strokeTimer -= 1;
      state.strokeSide = state.strokeSide === 1 ? -1 : 1;
      state.strokePulse = 0.85;
    }
    state.sprayIntensity = Math.max(state.sprayIntensity, 0.25);
    if (state.phase === "waiting") state.phase = "paddling";
  } else {
    // Back-paddle / brake with ↓ for fine lineup positioning
    if (input.down) {
      paddleThrust = -2.2;
    }
    // Stamina recovers cleanly when resting between sets (paused while actively submerged in a Duck Dive)
    if (!isDuckDiving) {
      const recRate = input.spaceDown ? 2.0 : 12 + surfer.stamina * 0.14;
      state.stamina = Math.min(100, state.stamina + recRate * clampedDt);
    }
    state.sprayIntensity = Math.max(0, state.sprayIntensity - clampedDt * 2.5);
  }

  // ── Difficulty-Scaled Required Catch Speed & Wave-Face Glide Assist ───
  // High-buoyancy, long-waterline, flat-rockered boards (logs & mid-lengths) float your body out
  // of the water and catch gentle 2-5ft San O rollers much earlier & on gentler slopes!
  const paddleGlideVol = clamp((metrics.buoyancyRatio - 0.34) / 0.64, 0, 1.15);
  const paddleGlideLen = clamp((perf.lengthFt - 5.6) / 3.6, 0, 1.1);
  const paddleGlideFlat = clamp((0.74 - (perf.noseRocker + perf.tailRocker) * 0.5) / 0.54, 0, 1.1);
  const boardGlideFactor = clamp(
    paddleGlideVol * 0.48 + paddleGlideLen * 0.32 + paddleGlideFlat * 0.26,
    0,
    1.15,
  );

  const sDistPaddle = wave.signedDistFromCrest;
  const catchDistMax = 6.4 + boardGlideFactor * 2.6;
  const onFrontFace =
    wave.frontFaceFactor > (0.06 - boardGlideFactor * 0.032) &&
    wave.crestFactor > -0.48 &&
    sDistPaddle >= -0.45 &&
    sDistPaddle <= catchDistMax;
  const slopeDownX = wave.nx * G;
  const slopeDownZ = wave.nz * G;
  const slopeAlongBoard = Math.max(0, slopeDownX * pFwdX + slopeDownZ * pFwdZ);

  const curFwdSpeed = Math.max(0, state.vx * pFwdX + state.vz * pFwdZ);
  const activelyPaddling = state.activePaddleSec > 0.05 || canBurst || input.up;

  // Target speed needed to match the wave & get scooped into a takeoff:
  // Buoyant high-glide boards lower catch speed & slope requirements so 3-5ft San O waves feel awesome on a log!
  const glideSpeedRelief = boardGlideFactor * 0.52;
  const requiredCatchSpeed =
    catchDifficulty === "easy"
      ? Math.max(
          0.95,
          wave.phaseSpeed * (0.46 - (metrics.liftThrustRating - 1.0) * 0.14 - boardGlideFactor * 0.07) -
            clamp(wave.faceSlopeDeg * 0.045, 0, 1.35),
        )
      : catchDifficulty === "intermediate"
        ? clamp(
            wave.phaseSpeed * (0.61 - (metrics.liftThrustRating - 1.0) * 0.14 - boardGlideFactor * 0.08) -
              clamp(wave.faceSlopeDeg * 0.024, 0, 0.65) -
              glideSpeedRelief * 0.35,
            Math.max(1.18, 1.85 - glideSpeedRelief),
            metrics.burstSpeedMs * 0.85,
          )
        : clamp(
            wave.phaseSpeed * (0.76 - (metrics.liftThrustRating - 1.0) * 0.14 - boardGlideFactor * 0.09) -
              clamp((wave.faceSlopeDeg - 14) * 0.02, 0, 0.35) -
              glideSpeedRelief * 0.45,
            Math.max(1.55, 2.55 - glideSpeedRelief * 1.15),
            metrics.burstSpeedMs * 0.92,
          );
  state.requiredCatchSpeedMs = requiredCatchSpeed;

  // How much passive wave-face slope & lift push you get BEFORE you're up to planing catch speed:
  let waveAssistScale = 0;
  if (onFrontFace && waveAlignDot > 0.25) {
    if (catchDifficulty === "easy") {
      waveAssistScale = 1.0;
    } else if (catchDifficulty === "intermediate") {
      const speedLock = clamp(curFwdSpeed / Math.max(1.25, requiredCatchSpeed * 0.74), 0, 1);
      waveAssistScale = activelyPaddling ? 0.36 + 0.64 * speedLock : 0.14 + boardGlideFactor * 0.12;
    } else {
      const speedLock = smoothstep(requiredCatchSpeed * 0.64, requiredCatchSpeed * 0.95, curFwdSpeed);
      waveAssistScale =
        state.catchProgress > 0.65
          ? 0.95
          : activelyPaddling
            ? 0.16 + 0.84 * speedLock
            : 0.06 + boardGlideFactor * 0.06;
    }
  }

  // Planing lift thrust activates as water flows under the board on a rising wave face!
  // High-glide longboards sense gentler 4-9° swell slopes much earlier than rockered shortboards!
  const liftSlopeScale = clamp(14 - boardGlideFactor * 6.0, 7.2, 14);
  const liftThrust =
    onFrontFace && waveAlignDot > 0.25
      ? metrics.liftThrustRating *
        (0.48 + 0.52 * clamp(curFwdSpeed / 1.75, 0.25, 1.6)) *
        clamp(wave.faceSlopeDeg / liftSlopeScale, 0, 2.2) *
        (1.68 + boardGlideFactor * 0.42) *
        waveAssistScale
      : 0;

  state.currentSlopePush = onFrontFace && waveAlignDot > 0.25 ? slopeAlongBoard * waveAssistScale : 0;
  state.currentLiftThrust = liftThrust;

  // Hydrodynamic water drag proportional to submerged-body dragIndex (much lower on buoyant logs -> silky glide!)
  const dragCoeff = 0.84 * metrics.dragIndex;
  const totalForwardAccel = paddleThrust + state.currentSlopePush * 0.95 + liftThrust;

  // Apply thrust along board heading + subtle orbital swell push (high-glide hulls get extra orbital carry)
  const orbitalScale =
    (catchDifficulty === "easy" ? 0.45 : catchDifficulty === "intermediate" ? 0.24 : 0.14) *
    (1 + boardGlideFactor * 0.35);
  state.vx += (pFwdX * totalForwardAccel + wave.orbitalVx * orbitalScale) * clampedDt;
  state.vz += (pFwdZ * totalForwardAccel + wave.orbitalVz * orbitalScale) * clampedDt;

  // Apply water drag
  const damp = Math.exp(-dragCoeff * clampedDt);
  state.vx *= damp;
  state.vz *= damp;

  // Turtle Roll (>46L) wave wash push-back: shields you from getting smashed, but the passing
  // whitewater/lip realistically drags a big board ~3–5m back shoreward!
  const turtleWashPush =
    isDuckDiving &&
    isTurtleBoard &&
    (wave.breaking > 0.2 || wave.barrelLipHitZone || Math.abs(wave.signedDistFromCrest) < 5.0);
  if (turtleWashPush) {
    const pushTarget = 2.8 + clamp(wave.breaking * 0.8 + wave.curl * 0.6, 0, 0.9);
    const curWaveComp = state.vx * waveDirX + state.vz * waveDirZ;
    if (curWaveComp < pushTarget) {
      const addPush = (pushTarget - curWaveComp) * Math.min(1, clampedDt * 6.5);
      state.vx += waveDirX * addPush;
      state.vz += waveDirZ * addPush;
    }
    state.sprayIntensity = Math.max(state.sprayIntensity, 0.82);
  }

  // Cap pure flat-water paddle speed if wave isn't locked in pushing you
  const speedNow = Math.hypot(state.vx, state.vz);
  const lockSlopeMin = clamp(8.4 - boardGlideFactor * 5.6, 2.4, 8.4);
  const waveLocked = waveAssistScale > 0.5 && wave.faceSlopeDeg > lockSlopeMin;
  const maxAllowed = waveLocked
    ? wave.phaseSpeed * 1.2
    : turtleWashPush
      ? Math.max(targetTopSpeed * 1.08, 3.8)
      : targetTopSpeed * 1.08;
  if (speedNow > maxAllowed) {
    const sc = maxAllowed / speedNow;
    state.vx *= sc;
    state.vz *= sc;
  }

  state.x += state.vx * clampedDt;
  state.z += state.vz * clampedDt;

  // Full open ocean arena bounds — paddle out to the deep swell, along the whole reef, or in to shore!
  state.x = clamp(state.x, -240, 240);
  state.z = clamp(state.z, -98, 165);

  // Float with tail slightly submerged in the water and mid-board/nose + surfer cleanly above!
  const floatMode = state.phase === "paddling" || state.phase === "popup_ready" ? "paddling" : "waiting";
  const floatPose = computeBoardFloatPose(
    state.x,
    state.z,
    pFwdX,
    pFwdZ,
    board,
    metrics.buoyancyRatio,
    floatMode,
    time,
    swell,
    bathy,
    wc,
    state.rollRad,
    undefined,
    proRealism,
  );
  state.y = floatPose.y - state.duckDiveDepth;
  state.speedMs = Math.hypot(state.vx, state.vz);

  // Visual pitch & roll matching wave surface + tail-in-water trim + Duck Dive plunge/pop-out pitch!
  const targetRoll = (input.right ? 0.14 : input.left ? -0.14 : 0) + state.strokePulse * state.strokeSide * 0.09;
  const targetPaddlePitch = isDuckDiving ? duckDivePitchOffset : floatPose.targetPitch;
  state.pitchRad += (targetPaddlePitch - state.pitchRad) * Math.min(1, clampedDt * (isDuckDiving ? 14 : 8));
  state.rollRad += (targetRoll - state.rollRad) * Math.min(1, clampedDt * 8);

  // ── Barrel Lip Crash While Waiting / Paddling (Duck Dive D passes cleanly UNDER the lip!) ──
  // Easy Mode: crash-free free-for-all! Mid & Pro Modes: duck dive (D) or get crushed by the lip!
  const safeUnderLip = isEasyMode || state.duckDiveDepth > 0.22;
  if (safeUnderLip) {
    state.lipHitExposureSec = 0;
    if (
      state.duckDiveDepth > 0.22 &&
      (wave.barrelLipHitZone || (swell.barrelMode !== false && wave.curl > 0.45 && Math.abs(wave.signedDistFromCrest) < 7.5))
    ) {
      state.maneuverBanner = isTurtleBoard ? "🐢 Turtle Roll" : "🤿 Duck Dive";
      state.maneuverTimer = 1.15;
    }
  } else if (swell.barrelMode !== false && wave.barrelLipHitZone) {
    state.lipHitExposureSec += clampedDt;
    if (state.lipHitExposureSec >= 0.08) {
      // In Comp Mode, only count as a scored wipeout wave if you were actively attempting a takeoff
      if (state.catchProgress > 0.2 || state.phase === "popup_ready") {
        state.lastCompletedWave = evaluateWaveScore({
          rideDistanceM: 0,
          rideTimeSec: 0,
          maxSpeedMs: state.speedMs,
          bottomTurns: 0,
          topSnaps: 0,
          powerCombos: 0,
          cutbacks: 0,
          floaters: 0,
          pumps: 0,
          barrelTimeSec: 0,
          endReason: "wipeout",
          customHighlight: "💥 Crushed by the barrel lip while paddling — press D to duck dive!",
        });
        state.lastCompletedWaveId += 1;
      }
      const sharkMode = rollWipeoutSharkMode();
      state.phase = "wipeout";
      state.wipeoutSharkMode = sharkMode;
      state.boardStolen = false;
      state.sharkThreat = sharkMode === 0 ? 0.25 : sharkMode === 1 ? 0.72 : 1;
      state.lipHitExposureSec = 0;
      state.catchProgress = 0;
      state.isBursting = false;
      state.sprayIntensity = 1.0;

      if (gameMode === "free") {
        // Free Surf paddling lip crush: hold down, tumble, and wash back shoreward!
        const holdDur = clamp(2.0 + swell.height * 0.52, 2.3, 3.8);
        state.wipeoutHoldDown = true;
        state.wipeoutDurationSec = holdDur;
        state.recoveryTimer = holdDur;
        state.vx = waveDirX * wave.phaseSpeed * 1.15;
        state.vz = waveDirZ * wave.phaseSpeed * 1.15;
        state.banner = "💥 Smashed";
        state.feedbackNote =
          "Caught inside by the falling lip! Press D to duck dive under approaching lips as you paddle back out.";
      } else {
        state.wipeoutHoldDown = false;
        state.wipeoutDurationSec = 2.4;
        state.recoveryTimer = 2.4;
        state.banner = "💥 Smashed";
        state.feedbackNote =
          "Caught in the falling barrel impact zone while paddling! Paddle out around the peak or burst early to get in ahead of the lip.";
      }
      return state;
    }
  } else {
    state.lipHitExposureSec = Math.max(0, state.lipHitExposureSec - clampedDt * 4.0);
  }

  // ── Wave Capture / Pop-Up Readiness Evaluation (Scaled by CatchDifficulty) ──
  const effectiveSpeedTowardWave = Math.max(0, state.vx * waveDirX + state.vz * waveDirZ);
  const sDistNow = wave.signedDistFromCrest;

  // Track peak speed attempted on this incoming wave for helpful feedback if missed
  if (state.nextWaveDistM < 18 || onFrontFace) {
    if (wave.waveIndex !== state.attemptWaveIndex) {
      state.attemptWaveIndex = wave.waveIndex;
      state.attemptPeakSpeedMs = 0;
    }
    state.attemptPeakSpeedMs = Math.max(state.attemptPeakSpeedMs, effectiveSpeedTowardWave);
  }

  const minAlign = catchDifficulty === "easy" ? 0.32 : catchDifficulty === "intermediate" ? 0.45 : 0.62;
  const minSlope =
    catchDifficulty === "easy"
      ? clamp(5.0 - boardGlideFactor * 3.0, 1.8, 5.0)
      : catchDifficulty === "intermediate"
        ? clamp(8.4 - boardGlideFactor * 5.6, 2.4, 8.4)
        : clamp(13.8 - boardGlideFactor * 10.6, 2.6, 13.8);
  const speedRatioGate = catchDifficulty === "easy" ? 0.35 : catchDifficulty === "intermediate" ? 0.72 : 0.85;
  const popupThreshold = catchDifficulty === "easy" ? 0.42 : catchDifficulty === "intermediate" ? 0.56 : 0.68;

  const inCatchZone =
    !isDuckDiving &&
    onFrontFace &&
    waveAlignDot >= minAlign &&
    wave.faceSlopeDeg >= minSlope &&
    sDistNow >= -0.35 &&
    sDistNow <= catchDistMax &&
    wave.frontFaceFactor > (0.06 - boardGlideFactor * 0.032) &&
    wave.crestFactor > -0.48 &&
    state.z < 110 &&
    state.z > -90;

  const meetsPaddleGate =
    catchDifficulty === "easy"
      ? effectiveSpeedTowardWave >= requiredCatchSpeed * speedRatioGate
      : (activelyPaddling || state.catchProgress > 0.55) &&
        effectiveSpeedTowardWave >= requiredCatchSpeed * speedRatioGate;

  if (inCatchZone && meetsPaddleGate) {
    const ratio = effectiveSpeedTowardWave / requiredCatchSpeed;
    const fillSpeed =
      catchDifficulty === "easy"
        ? 1.2 + clamp(ratio, 0.45, 1.8) * 2.4
        : catchDifficulty === "intermediate"
          ? 0.55 + clamp(ratio, 0.65, 1.6) * 1.75
          : 0.35 + clamp(ratio - 0.5, 0.2, 1.2) * 1.95;
    state.catchProgress = clamp(state.catchProgress + fillSpeed * clampedDt, 0, 1);

    if (state.catchProgress >= popupThreshold) {
      state.phase = "popup_ready";
      state.banner = "Pop Up!";
    } else {
      state.phase = "paddling";
      state.banner = state.isBursting ? "Bursting!" : "Catching Wave";
    }
  } else {
    // Check if player was actively paddling shoreward for a wave that just rolled under and past them
    const wasTrying = (state.phase === "paddling" || state.phase === "popup_ready") && waveAlignDot > 0.3;
    const crestPassed =
      wave.frontFaceFactor < -0.35 &&
      state.attemptPeakSpeedMs > 1.35 &&
      (state.catchProgress > 0.08 || (catchDifficulty !== "easy" && state.activePaddleSec > 0.05));

    if (wasTrying && crestPassed) {
      state.phase = "missed";
      state.recoveryTimer = 1.35;
      state.catchProgress = 0;
      if (state.stamina < 8) {
        state.banner = "Missed Wave";
        state.feedbackNote = `Ran out of stamina before peak lift (${state.attemptPeakSpeedMs.toFixed(1)} / ${requiredCatchSpeed.toFixed(1)} m/s). Cruise-paddle early and save Burst [Hold SPACE] for the final 2–3s!`;
      } else {
        state.banner = "Missed Wave";
        state.feedbackNote = `Peak speed ${state.attemptPeakSpeedMs.toFixed(1)} m/s vs needed ${requiredCatchSpeed.toFixed(1)} m/s (wave ${wave.phaseSpeed.toFixed(1)} m/s). Time a SPACE Burst right as the steep face lifts your tail!`;
      }
      return state;
    }

    const decayRate = catchDifficulty === "advanced" ? 1.85 : 1.15;
    state.catchProgress = Math.max(0, state.catchProgress - clampedDt * decayRate);
    if (state.phase === "popup_ready" && state.catchProgress < popupThreshold * 0.65) {
      state.phase = "paddling";
    }
    if (state.phase === "paddling" && state.speedMs < 0.35 && !input.spaceDown && !input.up) {
      state.phase = "waiting";
    }

    // ── Santa Cruz "Otter 841" Idle Lineup Tracker ────────────────────────
    // Sitting totally still in the lineup for >5s attracts a curious sea otter that floats closer;
    // passive ocean orbital bobbing does NOT reset idle time — only active paddling/turning does!
    // Stay idle past ~12.5s and Otter 841 climbs right onto your surfboard and steals it!
    const isSittingStill =
      !dolphinProtected &&
      (state.phase === "waiting" || state.phase === "paddling") &&
      state.activePaddleSec <= 0.02 &&
      !isDuckDiving &&
      !input.up &&
      !input.down &&
      !input.left &&
      !input.right &&
      !input.spaceDown;

    if (isSittingStill) {
      state.idleLineupSec += clampedDt;
    } else {
      state.idleLineupSec = Math.max(0, state.idleLineupSec - clampedDt * 3.8);
    }
    state.otterThreat = clamp((state.idleLineupSec - 5.0) / 7.5, 0, 1);

    if (state.idleLineupSec >= 12.5) {
      if (gameMode === "comp") {
        const breakdown = evaluateWaveScore({
          rideDistanceM: 0,
          rideTimeSec: 0,
          maxSpeedMs: 0,
          bottomTurns: 0,
          topSnaps: 0,
          powerCombos: 0,
          cutbacks: 0,
          floaters: 0,
          airs: 0,
          pumps: 0,
          barrelTimeSec: 0,
          endReason: "shark",
          customHighlight: "🦦 Santa Cruz Otter 841 climbed onto & stole your surfboard!",
        });
        state.lastCompletedWave = breakdown;
        state.lastCompletedWaveId += 1;
      }
      state.phase = "wipeout";
      state.wipeoutHoldDown = false;
      state.wipeoutDurationSec = 2.8;
      state.recoveryTimer = 2.8;
      state.wipeoutSharkMode = 0;
      state.boardStolen = true;
      state.otterStoleBoard = true;
      state.otterStealElapsed = 0;
      state.otterStealX = state.x;
      state.otterStealZ = state.z;
      state.sharkThreat = 0;
      state.idleLineupSec = 0;
      state.otterThreat = 1;
      state.catchProgress = 0;
      state.sprayIntensity = 0.85;
      state.banner = "🦦 Otter Got Board!";
      state.feedbackNote =
        "Santa Cruz Otter 841 claimed your deck while you sat idle! Keep paddling in the lineup to keep otters away!";
      return state;
    }

    if (state.phase === "waiting" || state.phase === "paddling") {
      if (state.maneuverTimer > 0 && state.maneuverBanner) {
        state.banner = state.maneuverBanner;
      } else if (isDuckDiving) {
        state.banner = isTurtleBoard ? "🐢 Turtle Roll" : "🤿 Duck Dive";
      } else if (state.otterThreat > 0.12) {
        state.banner = "🦦 Otter — Paddle!";
      } else if (waveAlignDot < -0.25) {
        state.banner = state.isBursting ? "Bursting Out" : "Paddling Out";
      } else if (state.isBursting) {
        state.banner = "Bursting!";
      } else if (inCatchZone && catchDifficulty !== "easy") {
        state.banner = "Burst Now!";
      } else if (state.nextWaveDistM < 15) {
        state.banner = "Paddle Now!";
      } else if (state.nextWaveDistM < 34) {
        state.banner = `Wave · ${state.nextWaveEtaSec.toFixed(0)}s`;
      } else {
        state.banner = "In Lineup";
      }
    }
  }

  return state;
}
