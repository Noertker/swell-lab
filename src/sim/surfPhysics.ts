import type {
  BathymetryConfig,
  BoardConfig,
  BoardShapeId,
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
  defaultRocker: number;
  defaultColor: string;
  /** Inherent planing hull lift coefficient (flat/wide hulls generate strong forward lift thrust!) */
  baseLiftCoeff: number;
  /** Rail carving responsiveness while riding */
  turnAgility: number;
  /** Nose width factor for visual mesh & pearl sensitivity */
  noseWidth: number;
  tailWidth: number;
  tailStyle: "squash" | "swallow" | "round" | "pin";
  fins: "thruster" | "twin" | "single";
}

export const BOARD_PRESETS: Record<BoardShapeId, BoardPresetSpec> = {
  shortboard: {
    id: "shortboard",
    name: "Performance Shortboard",
    tagline: "Low volume, high rocker — explosive sprint acceleration & steep late drops",
    defaultVolumeL: 28,
    defaultLengthFt: 5.9,
    defaultRocker: 0.78,
    defaultColor: "#f8fafc",
    baseLiftCoeff: 0.82,
    turnAgility: 1.35,
    noseWidth: 0.42,
    tailWidth: 0.52,
    tailStyle: "squash",
    fins: "thruster",
  },
  fish: {
    id: "fish",
    name: "Retro Twin Fish",
    tagline: "Wide flat planing hull — massive forward lift thrust & fast down-the-line glide",
    defaultVolumeL: 36,
    defaultLengthFt: 5.7,
    defaultRocker: 0.28,
    defaultColor: "#fbbf24",
    baseLiftCoeff: 1.42,
    turnAgility: 1.18,
    noseWidth: 0.72,
    tailWidth: 0.78,
    tailStyle: "swallow",
    fins: "twin",
  },
  midlength: {
    id: "midlength",
    name: "Mid-Length Egg",
    tagline: "Balanced volume & smooth waterline glide — early entry with clean carving",
    defaultVolumeL: 48,
    defaultLengthFt: 7.0,
    defaultRocker: 0.45,
    defaultColor: "#38bdf8",
    baseLiftCoeff: 1.24,
    turnAgility: 0.96,
    noseWidth: 0.76,
    tailWidth: 0.64,
    tailStyle: "round",
    fins: "thruster",
  },
  longboard: {
    id: "longboard",
    name: "Classic 9'2\" Log",
    tagline: "High volume & long hull speed — effortless paddle entry, watch steep drops!",
    defaultVolumeL: 74,
    defaultLengthFt: 9.2,
    defaultRocker: 0.22,
    defaultColor: "#f43f5e",
    baseLiftCoeff: 1.36,
    turnAgility: 0.68,
    noseWidth: 0.92,
    tailWidth: 0.66,
    tailStyle: "round",
    fins: "single",
  },
  gun: {
    id: "gun",
    name: "Big-Wave Step-Up",
    tagline: "Long narrow waterline & high rocker — chases down fast long-period groundswells",
    defaultVolumeL: 44,
    defaultLengthFt: 7.5,
    defaultRocker: 0.72,
    defaultColor: "#a7f3d0",
    baseLiftCoeff: 1.05,
    turnAgility: 0.88,
    noseWidth: 0.48,
    tailWidth: 0.36,
    tailStyle: "pin",
    fins: "thruster",
  },
};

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
  const spec = BOARD_PRESETS[board.shape];

  // Buoyancy ratio (Liters per kg body mass)
  // ~0.35 = sunken performance shortboard, ~0.60 = easy cruiser, ~0.95+ = high-float log
  const buoyancyRatio = board.volumeL / Math.max(45, surfer.weightKg);

  // Higher volume lifts surfer's chest & hips out of water, reducing wetted frontal drag.
  // Diminishing returns above ~0.95 L/kg where extra board width adds minor reach drag.
  const floatBenefit = clamp((buoyancyRatio - 0.25) / 0.7, 0, 1.15);
  const widthPenalty = Math.max(0, buoyancyRatio - 0.98) * 0.14;
  const rockerDrag = 0.08 + board.rocker * 0.18; // flat rocker glides faster!
  const dragIndex = clamp(1.38 - floatBenefit * 0.56 + rockerDrag + widthPenalty, 0.58, 1.55);

  // Froude hull waterline speed scales with sqrt(length_ft)
  const hullSpeedMs = 0.74 * Math.sqrt(clamp(board.lengthFt, 5.0, 10.5));

  // Surfer arm power scales nonlinearly with Strength (15..100)
  const strengthNorm = clamp(surfer.strength / 100, 0.15, 1.0);
  const staminaNorm = clamp(surfer.stamina / 100, 0.15, 1.0);

  // Sustained rhythmic cruising paddle speed (m/s)
  // Higher volume + longer hull + lower rocker give a clear cruise speed advantage.
  const baseCruise = (1.15 + 1.12 * Math.pow(strengthNorm, 0.85)) / Math.pow(dragIndex, 0.52);
  const hullWeighting = 0.62 + 0.38 * (hullSpeedMs / 2.15);
  const cruiseSpeedMs = clamp(baseCruise * hullWeighting, 1.05, 2.95);

  // Lower-volume boards have lower inertial mass & narrower rails -> faster burst snap
  // when a strong surfer digs in! High-volume boards still carry top waterline glide.
  const lowVolSprintBonus = clamp((0.68 - buoyancyRatio) * 0.55, -0.06, 0.26);
  const burstMultiplier = 1.28 + 0.24 * strengthNorm + lowVolSprintBonus * strengthNorm;
  const burstSpeedMs = clamp(cruiseSpeedMs * burstMultiplier, cruiseSpeedMs + 0.35, 4.15);

  // Burst acceleration (lower volume = snappier acceleration!)
  const massFactor = 1.0 + (board.volumeL - 28) * 0.0085;
  const burstAccelMs2 = clamp(((1.8 + 2.4 * strengthNorm) / massFactor) * (1.08 - board.rocker * 0.12), 1.4, 4.8);

  // Burst duration in seconds: determined by Stamina (primary) & Strength efficiency
  const burstDurationSec = clamp(1.8 + staminaNorm * 5.8 + strengthNorm * 0.9, 2.0, 8.8);

  // Hydrodynamic planing lift forward thrust:
  // Flat rocker + wide planing hull (fish/log/mid) + adequate buoyancy convert wave slope
  // and upward water flow into strong forward drive!
  const rockerLiftFactor = 1.22 - board.rocker * 0.52;
  const volLiftFactor = clamp(0.82 + floatBenefit * 0.34, 0.78, 1.24);
  const liftThrustRating = clamp(spec.baseLiftCoeff * rockerLiftFactor * volLiftFactor, 0.52, 1.65);

  // Pearl tolerance (max straight-down face slope in degrees before nose buries)
  // Calibrated for pronounced 20°-48° surf faces: high rocker & shorter/narrower nose
  // handle steep hollow drops, while flat longboards must angle takeoff on steep walls!
  const lengthPenalty = Math.max(0, board.lengthFt - 6.0) * 3.4;
  const pearlToleranceDeg = clamp(
    33 + board.rocker * 24 - lengthPenalty - spec.noseWidth * 4.5,
    24,
    56,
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
    airVy: 0,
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
    sharkStealElapsed: 0,
    sharkStealX: spawn.x,
    sharkStealZ: spawn.z,
    sharkStealHeading: 0,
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
  const halfLen = board.lengthFt * 0.3048 * 1.18 * 0.5;
  const halfWidth = 0.32;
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

  // Clearance above analytical wave surface to absorb ThreeGPU FFT vertical chop ripples
  const chopMargin =
    swell.preset === "storm" ? 0.3 : swell.preset === "glass" ? 0.15 : 0.22;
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

/**
 * Advances the surfer simulation by dt seconds.
 * Mutates and returns `state` for zero-GC 60-120fps WebGPU smoothness.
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
  const clampedDt = Math.min(dt, 0.05);
  const wc = waveClass ?? classifyWave(swell, bathy);
  const metrics = calculatePaddleMetrics(board, surfer);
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
  state.airCooldown = Math.max(0, state.airCooldown - clampedDt);
  state.airBufferSec = Math.max(0, state.airBufferSec - clampedDt);
  if (newAirTrigger) {
    state.airBufferSec = 0.38;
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

  // Decay stroke, pump, snap, active paddle & maneuver banner timers
  state.strokePulse = Math.max(0, state.strokePulse - clampedDt * 3.4);
  state.pumpPulse = Math.max(0, state.pumpPulse - clampedDt * 3.8);
  state.snapPulse = Math.max(0, state.snapPulse - clampedDt * 2.6);
  state.pumpBoostMeter = Math.max(0, state.pumpBoostMeter - clampedDt * 1.4);
  state.maneuverTimer = Math.max(0, state.maneuverTimer - clampedDt);
  state.activePaddleSec = Math.max(0, state.activePaddleSec - clampedDt);

  // ── Recovery states: Wipeout / Missed / Shark Board Theft ─────────────
  if (state.phase === "wipeout" || state.phase === "missed") {
    state.recoveryTimer -= clampedDt;
    if (state.phase === "wipeout" && !state.boardStolen) {
      // Falling splashes attract the shark immediately — it rushes in and grabs your board ~0.55s into any wipeout!
      // Keep the original wipeout cause banner & coaching feedback intact so players see WHY they fell!
      state.sharkThreat = 1;
      if (state.recoveryTimer <= 1.85) {
        state.boardStolen = true;
        state.sharkStealElapsed = 0;
        state.sharkStealX = state.x;
        state.sharkStealZ = state.z;
        state.sharkStealHeading = state.headingRad;
        state.sprayIntensity = 1.0;
      }
    }
    if (state.boardStolen) {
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
      const wasStolen = state.boardStolen;
      state.phase = "waiting";
      state.boardStolen = false;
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
      state.banner = wasStolen
        ? "FRESH BOARD DROPPED — CARVE TURNS TO KEEP SHARKS AWAY!"
        : gameMode === "free"
          ? "BACK ON BOARD — PADDLE OUT! (D TO DUCK DIVE)"
          : "BACK IN THE LINEUP";
    }
    state.speedMs = Math.hypot(state.vx, state.vz);
    return state;
  }

  // ── RIDING PHASE (Rail-Driven Carving Physics, Wave-Powered Thrust & Timed Lip Snaps!) ──
  if (state.phase === "riding") {
    state.standBlend = Math.min(1, state.standBlend + clampedDt * 5.2);
    state.isBursting = false;

    // ── Authentic Rail-Driven Carving (NO spinning in place!) ─────────────
    // Left / Right leans the surfer onto their left or right RAIL smoothly with inertia.
    // The curved rail & fins bite into the water and draw a smooth carving arc whose turn
    // rate depends on rail lean + actual water speed + board turn radius!
    let steer: -1 | 0 | 1 = 0;
    if (input.left) steer = -1;
    if (input.right) steer = 1;

    // Rail-to-rail transition speed (snappy on shortboards/fish, soulful & sweeping on 9'2" logs)
    const railResponse = 4.2 + spec.turnAgility * 2.6;
    const railReturn = 5.0 + spec.turnAgility * 1.4;
    const targetRail = steer;
    const rate = steer !== 0 ? railResponse : railReturn;
    state.railLean += (targetRail - state.railLean) * Math.min(1, clampedDt * rate);

    // Turning requires moving water across the fins & rail (while mid-air, arrow keys drive `airSpinRad` directly
    // at the same natural rate so we never double-spin `headingRad` + `airSpinRad`!)
    const inMidAirNow = state.airHeightM > 0.01 || state.airVy > 0;
    const speedAuthority = clamp((state.speedMs - 0.5) / 4.2, 0.12, 1.2);
    // Deep bottom turns hold a committed, powerful, slightly broader arc; top turns stay snappy!
    const bottomArcMod = 1.0 - state.bottomTurnDepth * 0.22;
    const maxCarveRate = (1.35 + spec.turnAgility * 0.85) * speedAuthority * bottomArcMod;
    // During an active off-the-lip snap, immediately initiate a smooth, progressive tail-release pivot
    // over ~0.35s (crisp front-loaded turn off the back foot, zero 1-frame teleport!)
    const snapWhipRate =
      state.snapPulse > 0.04
        ? Math.pow(state.snapPulse, 0.7) * (4.4 + spec.turnAgility * 1.65) * state.snapDir
        : 0;
    if (!inMidAirNow) {
      state.headingRad = clamp(
        state.headingRad + (state.railLean * maxCarveRate + snapWhipRate) * clampedDt,
        -2.48,
        2.48,
      );
    }

    const rFwdX = Math.sin(state.headingRad);
    const rFwdZ = -Math.cos(state.headingRad);

    // ── Board-Length & Lift Shoulder Requirement ──────────────────────────
    // Pro Mode requires staying closer to the steep pocket shoulder ahead of the barrel!
    const minShoulderSlopeDeg = clamp(
      (proRealism ? 17.0 : 14.5) - (board.lengthFt - 5.4) * 1.35 - (metrics.liftThrustRating - 0.8) * 4.5,
      proRealism ? 7.2 : 4.8,
      proRealism ? 14.5 : 11.5,
    );

    // ── True Wave Energy Under the Board ──────────────────────────────────
    const sDist = wave.signedDistFromCrest;
    const snappingDown = state.snapPulse > 0.15;
    const onFrontWall = snappingDown || (sDist > -0.45 && wave.frontFaceFactor > -0.12);
    const crestPushDropoff = snappingDown ? 1.0 : clamp((sDist + 0.15) / 1.9, 0, 1);
    const shoulderRatio = onFrontWall
      ? clamp((wave.faceSlopeDeg - (minShoulderSlopeDeg - 2.5)) / 18, 0, 1.5)
      : 0;
    const wallHeightFactor = onFrontWall
      ? clamp((wave.crestFactor + 0.45) / 1.1, 0.1, 1.25)
      : 0;

    const pocketEnergy =
      shoulderRatio *
      crestPushDropoff *
      (0.55 + 0.45 * wallHeightFactor) *
      (1.0 + wave.breaking * 0.34 + wave.curl * 0.28);

    state.wavePowerPct = Math.round(clamp(pocketEnergy * 88, 0, 100));

    // ── Deep Bottom Turn Detection & Elastic Power Generation ─────────────
    // In the lower face / bottom trough (sDist >= 2.2m), burying your rail into a committed turn
    // compresses the surfer deep over the inside rail and loads massive drive to launch back up the wall!
    const inBottomZone = onFrontWall && sDist >= 2.2 && sDist <= 10.5;
    const committedCarve = Math.abs(state.railLean) > 0.42 && state.speedMs > 3.2;
    const doingBottomTurn = inBottomZone && committedCarve && !snappingDown;

    if (doingBottomTurn) {
      // Smoothly deepen squat & rail engagement into the wave trough
      const targetDepth = clamp(Math.abs(state.railLean) * clamp(state.speedMs / 5.5, 0.55, 1.1), 0, 1);
      state.bottomTurnDepth += (targetDepth - state.bottomTurnDepth) * Math.min(1, clampedDt * 5.2);
      // Build stored elastic bottom-turn drive power!
      state.bottomTurnPower = clamp(
        state.bottomTurnPower + clampedDt * (1.28 + spec.turnAgility * 0.42) * Math.max(0.45, state.bottomTurnDepth),
        0,
        1.0,
      );
      if (state.bottomTurnDepth > 0.58 && !state.inBottomTurnCounted) {
        state.inBottomTurnCounted = true;
        state.rideBottomTurns += 1;
        state.rideScore += 190;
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
        state.rideScore += pts;
        state.bestScore = Math.max(state.bestScore, Math.round(state.rideScore));
        state.maneuverBanner = `🔄 CARVING CUTBACK! +${pts}`;
        state.maneuverTimer = 1.35;
        state.sprayIntensity = Math.max(state.sprayIntensity, 0.95);
      }
    } else if (!onFrontWall) {
      state.cutbackPeakHeadingRad *= 0.9;
    }

    // Power generated by a deep bottom turn: continuous drive through the arc + launch surge climbing up!
    const bottomTurnDrive =
      doingBottomTurn
        ? (1.45 + 1.95 * state.bottomTurnDepth) * metrics.liftThrustRating * (0.65 + 0.35 * clamp(pocketEnergy, 0, 1.2))
        : state.bottomTurnPower > 0.15 && onFrontWall
          ? state.bottomTurnPower * 2.4 * (0.6 + 0.4 * spec.turnAgility)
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
        state.rideScore += pts;
        state.bestScore = Math.max(state.bestScore, Math.round(state.rideScore));
        state.maneuverBanner =
          comboMult > 1.1
            ? `🔥 POWER BOTTOM TURN → SNAP! +${pts}`
            : `🔥 SNAP OFF THE TOP! +${pts}`;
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
        state.rideScore += pts;
        state.bestScore = Math.max(state.bestScore, Math.round(state.rideScore));
        state.maneuverBanner = `🌊 LIP FLOATER! +${pts}`;
        state.maneuverTimer = 1.4;
        snapSpeedBoost = 1.4;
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
    const slopeAccelX = wave.nx * G * 1.25;
    const slopeAccelZ = wave.nz * G * 1.25;
    const rawSlopePush = slopeAccelX * fFwdX + slopeAccelZ * fFwdZ;
    const gravityPush = onFrontWall ? clamp(rawSlopePush, -3.4, 5.6) : -1.2;

    // 2) Board Hydrodynamic Planing Lift Thrust (strictly wave-powered along the rail!)
    //    Carving smoothly on a rail redirects downward gravity energy along your rail line
    //    with dt-scaled turn scrub (NEVER per-frame decay!).
    const currentSpeed = Math.hypot(state.vx, state.vz);
    const forwardSpeed = Math.max(0, state.vx * fFwdX + state.vz * fFwdZ);
    const turnScrub = Math.exp(-(0.18 + Math.abs(state.railLean) * (snappingDown ? 0.45 : 0.28)) * clampedDt);
    const railSpeed = Math.max(forwardSpeed, currentSpeed * turnScrub);

    // 2.5) BARREL STALL: Hold S (or ↓) while riding to sink the tail & drag your hand in the wall,
    //      smoothly scrubbing down-the-line speed so the peeling barrel catches up and covers you!
    const isStalling = !isCurrentlyAirborne && input.down;
    state.stallBlend += ((isStalling ? 1 : 0) - state.stallBlend) * Math.min(1, clampedDt * 8.5);

    const flowFactor = clamp(railSpeed / 3.8, 0.2, 1.35);
    const trimFactor = input.up ? 1.15 : isStalling ? 0.32 : 1.0;

    const liftDrive =
      onFrontWall && pocketEnergy > 0.04
        ? metrics.liftThrustRating * pocketEnergy * (1.85 + 1.55 * flowFactor) * trimFactor
        : 0;

    // 3) Active Surf Pumping — Turning (←/→ rail-to-rail S-turns) IS Pumping!
    let railSwitchPump = false;
    if (steer !== 0 && steer !== state.lastSteerSign) {
      const sinceFlip = time - state.lastSteerFlipSec;
      if (state.lastSteerSign !== 0 && sinceFlip >= 0.22 && sinceFlip <= 1.35) {
        railSwitchPump = true;
      }
      state.lastSteerSign = steer;
      state.lastSteerFlipSec = time;
    }

    let pumpImpulse = 0;
    if (railSwitchPump && !isStalling && state.stamina > 3 && sDist > -0.3) {
      const cadence = time - state.lastPumpTimeSec;
      const minCadence = 0.24 + (board.lengthFt - 5.5) * 0.045;
      if (cadence >= minCadence) {
        state.lastPumpTimeSec = time;
        const rhythmQuality =
          cadence < minCadence * 1.35 ? 0.78 : cadence <= 1.2 ? 1.0 : 0.85;
        const strengthFactor = 0.75 + (surfer.strength / 100) * 0.52;
        const boardPumpAgility = clamp(spec.turnAgility * (0.85 + (1 - board.rocker) * 0.25), 0.55, 1.55);
        const wavePumpLeverage = onFrontWall ? 0.28 + clamp(pocketEnergy, 0, 1.2) * 0.98 : 0.08;

        pumpImpulse =
          1.45 *
          rhythmQuality *
          strengthFactor *
          boardPumpAgility *
          wavePumpLeverage;

        state.pumpPulse = 1.0;
        state.ridePumps += 1;
        state.pumpBoostMeter = clamp(pumpImpulse / 2.2, 0.2, 1.0);
        state.stamina = Math.max(0, state.stamina - 2.2);
        state.sprayIntensity = Math.max(state.sprayIntensity, 0.85);
      }
    } else {
      state.stamina = Math.min(100, state.stamina + clampedDt * (7 + surfer.stamina * 0.08));
    }

    state.currentSlopePush = Math.max(0, gravityPush);
    state.currentLiftThrust = liftDrive + bottomTurnDrive;

    // 4) Hydrodynamic Drag + Barrel Stall Tail Brake + Carve Edge Drag
    const flatWaterPenalty = onFrontWall ? 1.0 : 1.65;
    const stallDrag = state.stallBlend * 1.25;
    const carveEdgeDrag = Math.abs(state.railLean) * (doingBottomTurn ? 0.05 : 0.12);
    const quadDrag = (0.044 * metrics.dragIndex + stallDrag * 0.11) * railSpeed * railSpeed;
    const linDrag = (0.21 * metrics.dragIndex * flatWaterPenalty + stallDrag * 0.65 + carveEdgeDrag) * railSpeed;

    const netForwardAccel = gravityPush + liftDrive + bottomTurnDrive - quadDrag - linDrag;
    const snapSpeedFloor = snappingDown ? Math.min(currentSpeed, Math.max(4.8, wave.phaseSpeed * 0.96)) : 0;
    // While stalling on the face, keep enough minimum glide speed (~2.6 m/s) so you stay on plane
    // as the barrel lip overtakes you, without bogging off the back of the wave!
    const stallGlideFloor = isStalling && onFrontWall ? Math.min(currentSpeed, 2.75) : 0;
    const newRailSpeed = clamp(
      Math.max(
        railSpeed + netForwardAccel * clampedDt + pumpImpulse + snapSpeedBoost,
        snapSpeedFloor,
        stallGlideFloor,
      ),
      0.0,
      12.2,
    );

    // 5) TRUE RAIL-TRACKED VELOCITY (Board moves WHERE ITS RAIL POINTS — ZERO side-skid spin!)
    //    Fins lock lateral slip near zero; only a subtle wave orbital push carries the water parcel!
    const swellRad = (swell.angleDeg * Math.PI) / 180;
    const waveDirX = Math.sin(swellRad);
    const waveDirZ = -Math.cos(swellRad);

    const climbingUpOut = Math.abs(state.headingRad) > 1.56;
    // Start from pure rail-aligned velocity (board follows its exact curved rail line!)
    let nextVx = fFwdX * newRailSpeed;
    let nextVz = fFwdZ * newRailSpeed;

    // Add gentle natural wave water-parcel carry (subtle — NEVER overrides the board's carved direction!)
    if (snappingDown) {
      // Pivot on the lip without sliding backward over the crest: match wave travel speed down the face
      // so you stay cleanly in the upper pocket and drop smoothly back down — zero rocket-speed jump!
      const crossVel = nextVx * waveDirX + nextVz * waveDirZ;
      const minDownFace = wave.phaseSpeed * 1.1;
      if (crossVel < minDownFace) {
        const lipHold = (minDownFace - crossVel) * Math.min(1, clampedDt * 12.0);
        nextVx += waveDirX * lipHold;
        nextVz += waveDirZ * lipHold;
      }
    } else if (onFrontWall && pocketEnergy > 0.06 && !climbingUpOut) {
      // Gentle trough braking if too far ahead in flat water + mild wave-face lift flow
      const curCross = nextVx * waveDirX + nextVz * waveDirZ;
      const desiredCross = clamp(
        wave.phaseSpeed + (wave.crestFactor - 0.42) * 2.4 + (input.up ? 0.4 : input.down ? -1.1 : 0),
        wave.phaseSpeed * 0.35,
        wave.phaseSpeed * 1.25,
      );
      // Softly nudge only the cross-wave speed component while keeping board heading aligned with velocity!
      const gentleNudge = (desiredCross - curCross) * Math.min(1, clampedDt * 1.85);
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
    // ── LIP AIR LAUNCH (Press A at the lip — requires a deep Bottom Turn & scales with speed!) ──
    const isAirborne = state.airHeightM > 0.01 || state.airVy > 0;
    const insideClosedTube =
      swell.barrelMode !== false &&
      wave.barrelLipHeightM !== null &&
      wave.curl >= 0.88 &&
      sDist < 2.8;
    const inAirLipZone =
      !isAirborne &&
      state.airCooldown <= 0 &&
      sDist >= -0.7 &&
      sDist <= 3.8 &&
      wave.height >= 0.55;
    const hasDeepBottomTurn = state.bottomTurnPower >= 0.35;
    const hasAirSpeed = state.speedMs >= 3.5;
    const canLaunchAir = inAirLipZone && !insideClosedTube && hasDeepBottomTurn && hasAirSpeed;
    const wantsAirNow = newAirTrigger || state.airBufferSec > 0;

    if (newAirTrigger && !canLaunchAir && !isAirborne && state.airCooldown <= 0) {
      if (insideClosedTube) {
        state.maneuverBanner = "EXIT THE BARREL TO THE OPEN LIP TO BOOST AN AIR!";
        state.maneuverTimer = 1.2;
      } else if (!hasDeepBottomTurn) {
        state.maneuverBanner = "CARVE A DEEP BOTTOM TURN FIRST TO BOOST AN AIR!";
        state.maneuverTimer = 1.25;
      } else if (!hasAirSpeed) {
        state.maneuverBanner = "PUMP FOR MORE SPEED TO BOOST AN AIR!";
        state.maneuverTimer = 1.2;
      } else if (sDist > 3.8) {
        state.maneuverBanner = "PROJECT UP TO THE LIP & PRESS [A] TO LAUNCH!";
        state.maneuverTimer = 1.1;
      }
    }

    if (wantsAirNow && canLaunchAir) {
      // Natural realistic lip release: keep exact heading, pose & horizontal momentum (ZERO frame-1 snap!)
      // Realistic surfing air heights: ~0.4-0.8m on normal lip hits, ~1.2-1.5m on huge max-speed boosts!
      const boardAirPop = 0.9 + clamp(spec.turnAgility, 0.6, 1.45) * 0.12;
      const launchVy = clamp((state.speedMs - 1.8) * 0.56, 2.5, 5.1) * boardAirPop;
      const airGravity = G;
      state.airVy = launchVy;
      state.airHeightM = 0;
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

      state.maneuverBanner = `🚀 ${state.speedMs.toFixed(1)} m/s LIP RELEASE — STEER WITH ←→↑↓!`;
      state.maneuverTimer = 1.25;
    }

    // Smoothly unwind any active 180° reverse tailslide revert back into clean forward rail alignment!
    if (Math.abs(state.revertSpinRad) > 0.01) {
      const unwindStep = 7.2 * clampedDt;
      if (Math.abs(state.revertSpinRad) <= unwindStep) {
        state.revertSpinRad = 0;
      } else {
        state.revertSpinRad -= Math.sign(state.revertSpinRad) * unwindStep;
      }
      state.sprayIntensity = Math.max(state.sprayIntensity, 0.95);
    }

    // Step mid-air vertical trajectory + live 4-arrow mid-air board control!
    // ←/→: spin board & bank roll + steer landing line; ↑/↓: subtle nose pitch tweak & hang adjustment!
    let airborneNow = state.airHeightM > 0 || state.airVy > 0;
    if (airborneNow) {
      const airGravity = G;
      state.airElapsedSec += clampedDt;
      state.airVy -= airGravity * clampedDt;
      state.airHeightM += state.airVy * clampedDt;
      state.airPeakHeightM = Math.max(state.airPeakHeightM, state.airHeightM);

      // Smooth continuous lip-projection carry in the wave's moving frame (ZERO frame-1 snap,
      // yet ramps smoothly over ~0.18s so even steep 105° climbs project cleanly out in front
      // of the crest and stomp right into the mid-face transition!)
      const curAirCross = state.vx * waveDirX + state.vz * waveDirZ;
      const targetAirCross =
        wave.phaseSpeed * 1.42 + (input.up ? 0.9 : input.down ? -0.7 : 0);
      if (curAirCross < targetAirCross) {
        const smoothCarry = (targetAirCross - curAirCross) * Math.min(1, clampedDt * 8.5);
        state.vx += waveDirX * smoothCarry;
        state.vz += waveDirZ * smoothCarry;
      }

      // Live arrow-key mid-air board movement (~1.65x water carving rate for crisp, controllable aerials):
      //  - Medium speed + ←/→ = snappy Air to Re-Entry (~110°-160°)
      //  - High speed + long hangtime + ←/→ = 180° Air Reverse or full 360° Air Reverse!
      //  - ↑ / ↓ subtly pitches nose down/up without leaning backward!
      const airSpeedSpinBoost = clamp((state.speedMs - 4.0) / 5.5, 0, 1) * 0.75;
      const naturalAirTurnRate =
        (1.35 + clamp(spec.turnAgility, 0.6, 1.45) * 0.85 + airSpeedSpinBoost) * 1.65;
      state.airSpinRad -= state.railLean * naturalAirTurnRate * clampedDt;
      state.airSpinTotalRad = Math.max(state.airSpinTotalRad, Math.abs(state.airSpinRad));
      if (steer !== 0) {
        state.vx += fSideX * steer * 1.6 * clampedDt;
        state.vz += fSideZ * steer * 1.6 * clampedDt;
      }
      const targetAirRoll = state.railLean * 0.28;
      state.airRollTweak += (targetAirRoll - state.airRollTweak) * Math.min(1, clampedDt * 8);

      const pitchInput = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      // Balanced forward stance in the air: slight +3° lift on pop, smoothly pitching nose-down (-9°) into landing!
      const naturalPitch = state.airVy > 0 ? 0.05 : -0.15;
      const targetAirPitch = pitchInput !== 0 ? pitchInput * 0.24 : naturalPitch;
      state.airPitchTweak += (targetAirPitch - state.airPitchTweak) * Math.min(1, clampedDt * 9);
      if (pitchInput !== 0) {
        const airNudge = -pitchInput * 1.4 * clampedDt;
        state.vx += fFwdX * airNudge;
        state.vz += fFwdZ * airNudge;
      }

      if (state.airHeightM <= 0 && state.airVy < 0) {
        // Evaluate landing alignment:
        //  - Clean forward (`|delta| <= 53°`): Stomped clean landing!
        //  - Smooth reverse (`|delta| >= 141°`, low roll): Smooth tail-first Reverse -> Auto 180° Revert slide!
        //  - Sideways / caught edge (`53° < |delta| < 141°`): Crash wipeout (forgiving on Easy Mode)!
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

        const cleanForward = absDelta <= 0.92; // within ±53° of straight forward
        const smoothReverse = absDelta >= 2.46 && Math.abs(state.airRollTweak) < 0.36; // within ±39° of clean 180° tail-first!
        const caughtEdgeCrash = !isEasyMode && !cleanForward && !smoothReverse;

        state.airHeightM = 0;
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
            customHighlight: `💥 Caught an edge landing (${Math.round((absDelta * 180) / Math.PI)}° off line)!`,
          });
          state.lastCompletedWave = breakdown;
          state.lastCompletedWaveId += 1;
          state.bestScore = Math.max(state.bestScore, breakdown.totalPoints);

          state.phase = "wipeout";
          state.recoveryTimer = 2.4;
          state.sharkThreat = 1;
          state.inBarrel = false;
          state.stallBlend = 0;
          state.revertSpinRad = 0;
          state.sprayIntensity = 1.0;
          state.banner = `💥 CAUGHT AN EDGE ON LANDING! (${Math.round((absDelta * 180) / Math.PI)}° OFF)`;
          state.feedbackNote =
            "Land straight forward (or cleanly 180° reverse for an auto-revert) using ←/→ in the air!";
          return state;
        }

        if (smoothReverse) {
          // Clean 180° tail-first reverse landing -> smoothly revert the board back forward on the water!
          const rideHeading = clamp(travelHeading, -1.35, 1.35);
          state.headingRad = rideHeading;
          // Exact visual continuity at touch-down: -rideHeading + revertSpinRad === -boardYaw!
          let revOffset = rideHeading - boardYaw;
          while (revOffset > Math.PI) revOffset -= Math.PI * 2;
          while (revOffset < -Math.PI) revOffset += Math.PI * 2;
          state.revertSpinRad = revOffset;
        } else {
          state.headingRad = clamp(boardYaw, -1.35, 1.35);
          state.revertSpinRad = 0;
        }

        if (sDist >= -0.45) {
          // Fins bite into the steep face on stomp, carrying clean drive down the line!
          const landFwdX = Math.sin(state.headingRad);
          const landFwdZ = -Math.cos(state.headingRad);
          const landSpeed = clamp(
            Math.max(Math.hypot(state.vx, state.vz) * (smoothReverse ? 0.88 : 0.94), wave.phaseSpeed * 1.06),
            4.2,
            8.6,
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
          state.pumpPulse = 1.0; // absorb landing cleanly with knee compression!
          state.sprayIntensity = 1.0;
          const basePts = did360 ? 2250 : smoothReverse ? 2050 : didReverseSpin ? 1800 : didReEntry ? 1550 : 1400;
          const pts = Math.round(basePts * (wasCombo ? 1.3 : 1.0) * clamp(peakH / 0.9, 0.85, 1.35));
          state.maneuverBanner = did360
            ? `🚀 STOMPED 360° AIR REVERSE (${peakH.toFixed(1)}m)! +${pts}`
            : smoothReverse
              ? `🔄 STOMPED AIR REVERSE → REVERT (${peakH.toFixed(1)}m)! +${pts}`
              : didReEntry
                ? `🚀 STOMPED AIR TO RE-ENTRY (${peakH.toFixed(1)}m)! +${pts}`
                : `🚀 STOMPED GRAB AIR (${peakH.toFixed(1)}m)! +${pts}`;
          state.maneuverTimer = 1.65;
        }
      }
    }

    state.y = ridePose.y + Math.max(0, state.airHeightM);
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

    // ── SHARK CHASE: Riding Straight Too Long Without Turning! ───────────
    // If you cruise straight without carving a turn (`|railLean| < 0.34`), a shark locks onto your tail
    // after 1.6s and lunges up to STEAL YOUR SURFBOARD at 4.2s! Carve a turn to shake it off!
    const activelyCarving =
      Math.abs(state.railLean) >= 0.34 ||
      state.snapPulse > 0.08 ||
      airborneNow ||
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
      state.recoveryTimer = 2.4;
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
      state.banner = "🦈 SHARK STOLE YOUR BOARD!!";
      state.feedbackNote =
        "You rode straight too long without turning! Carve ←/→ turns to shake the shark next time!";
      return state;
    }

    if (state.maneuverTimer > 0 && state.maneuverBanner) {
      state.banner = state.maneuverBanner;
    } else if (state.sharkThreat > 0.12) {
      state.banner =
        state.sharkThreat > 0.65
          ? "🦈 SHARK RIGHT BEHIND YOU — CARVE ←/→ NOW!!"
          : "🦈 SHARK ON YOUR TAIL — TURN TO SHAKE IT!";
    } else if (state.floaterSec > 0.18) {
      state.banner = "FLOATING THE LIP — DROP BACK IN!";
    } else if (canLaunchAir) {
      state.banner = "🚀 BOTTOM TURN LOADED — PRESS [A] FOR AIR OR REVERSE ←/→ TO SNAP!";
    } else if (state.lipWindowSec > 0.08) {
      state.banner = "AT THE LIP — TURN SHARP BACK DOWN TO SNAP!";
    } else if (state.bottomTurnDepth > 0.42) {
      state.banner = "DEEP BOTTOM TURN — LOADING RAIL POWER!";
    } else if (state.pumpPulse > 0.45) {
      state.banner = "PUMPING DOWN THE LINE!";
    } else if (handsFreeTube) {
      state.banner = "IN THE BARREL! (2.8× HANDS-FREE BONUS)";
    } else if (inTube && isStalling) {
      state.banner = "✋ HAND-DRAG IN TUBE — RELEASE S FOR BARREL BONUS!";
    } else if (isStalling) {
      state.banner = "✋ STALLING FOR THE BARREL — LET IT COVER YOU!";
    } else if (pocketBonus > 1.5) {
      state.banner = "CARVING THE POCKET";
    } else if (wave.faceSlopeDeg < minShoulderSlopeDeg) {
      state.banner = "SOFT SHOULDER — CARVE ←/→ TO PUMP BACK TO POCKET!";
    } else {
      state.banner = "RIDING THE SHOULDER";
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

      state.phase = "wipeout";
      state.recoveryTimer = 2.4;
      state.sharkThreat = 1;
      state.lipHitExposureSec = 0;
      state.inBarrel = false;
      state.stallBlend = 0;
      state.sprayIntensity = 1.0;
      if (suckedOverFalls) {
        // Pitch the surfer forward over the falls with the wave lip instead of coasting out the back!
        state.vx = waveDirX * wave.phaseSpeed * 0.65;
        state.vz = waveDirZ * wave.phaseSpeed * 0.65;
      }
      state.banner = suckedOverFalls
        ? "💥 PITCHED THROUGH THE BARREL ROOF!"
        : "💥 CRUSHED BY THE BARREL LIP!";
      state.feedbackNote = suckedOverFalls
        ? `Crashed out through the top of the barrel! Stay low on the concave wall and exit out the open end!`
        : `Hit by the falling front lip! Stay tucked inside the pocket and shoot out the open end!`;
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
    const boggedOffPlane = state.rideTimeSec > 2.0 && state.offWaveSec > 1.65 && state.speedMs < 2.6;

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
        state.banner = `PEELED OFF THE TOP · ${breakdown.judgeScore.toFixed(1)}/10 (${finalScore} PTS)`;
        state.feedbackNote = `${breakdown.highlight} · ${breakdown.rideDistanceM}m in ${breakdown.rideTimeSec}s`;
      } else if (boggedOffPlane) {
        state.banner = `LOST THE SHOULDER · ${breakdown.judgeScore.toFixed(1)}/10 (${finalScore} PTS)`;
        state.feedbackNote = `${breakdown.highlight} · ${breakdown.rideDistanceM}m in ${breakdown.rideTimeSec}s`;
      } else {
        state.banner = `WAVE COMPLETE · ${breakdown.judgeScore.toFixed(1)}/10 (${finalScore} PTS)`;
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
      state.snapPulse = 0;
      state.pumpBoostMeter = 0;
      state.maneuverTimer = 0;
      state.sprayIntensity = 0;
      state.inBarrel = false;
      state.stallBlend = 0;
    }

    return state;
  }

  // ── WAITING / PADDLING / POPUP_READY PHASES (360° FREE-OCEAN PADDLING + DUCK DIVE!) ──
  state.inBarrel = false;
  state.stallBlend = 0;
  state.standBlend = Math.max(0, state.standBlend - clampedDt * 4.5);

  const DUCK_DIVE_DURATION = 1.35;
  const duckDiveStaminaCost = clamp(10 + board.volumeL * 0.18, 12, 26);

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
      state.vx += ddFwdX * 1.15;
      state.vz += ddFwdZ * 1.15;
      if (state.phase === "popup_ready") state.phase = "paddling";
    } else {
      state.maneuverBanner = "TOO TIRED TO DUCK DIVE — RECOVER STAMINA!";
      state.maneuverTimer = 1.2;
    }
  }

  const isDuckDiving = state.duckDiveTimer > 0;
  let duckDivePitchOffset = 0;
  if (isDuckDiving) {
    state.duckDiveTimer = Math.max(0, state.duckDiveTimer - clampedDt);
    const p = clamp(1 - state.duckDiveTimer / DUCK_DIVE_DURATION, 0, 1);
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
    if (p > 0.85) state.sprayIntensity = Math.max(state.sprayIntensity, 0.7);
  } else {
    state.duckDiveDepth = Math.max(0, state.duckDiveDepth - clampedDt * 5.0);
  }

  // Full 360° steering with ←/→ so you can paddle out to the lineup (+Z), along the reef (±X),
  // or turn shoreward (-Z) to hunt and catch any wave anywhere in the ocean!
  const yawRate = 2.05;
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
      state.lastCompletedWaveId += 1;
      state.phase = "wipeout";
      state.recoveryTimer = 2.4;
      state.sharkThreat = 1;
      state.banner = "PEARLED! NOSE DIVE";
      state.feedbackNote = `Steep ${wave.faceSlopeDeg.toFixed(0)}° drop exceeded your board's ${metrics.pearlToleranceDeg.toFixed(0)}° straight-drop rocker limit (angle ${takeoffAngleAbs.toFixed(0)}°). Angle 25°–45° with ←/→ or add rocker!`;
      state.sprayIntensity = 1.0;
      return state;
    }

    // Successful Pop-Up!!
    state.phase = "riding";
    state.headingRad = clamp(state.headingRad, -2.2, 2.2);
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
    state.maxRideSpeedMs = Math.max(state.speedMs, wave.phaseSpeed * 0.85);

    const rPopFwdX = Math.sin(state.headingRad);
    const rPopFwdZ = -Math.cos(state.headingRad);
    const slopeDropSpeed = clamp(wave.faceSlopeDeg * 0.16, 0.8, 3.6);
    const dropBoost = Math.max(state.speedMs + 0.55, wave.phaseSpeed * 0.68 + slopeDropSpeed * 0.65);
    state.vx = rPopFwdX * dropBoost;
    state.vz = rPopFwdZ * dropBoost;
    if (poppedInBarrel) {
      state.maneuverBanner = "🔥 BARREL TAKEOFF! +2,200";
      state.maneuverTimer = 1.9;
      state.banner = "🔥 BARREL TAKEOFF! +2,200";
      state.feedbackNote = `High-commitment pop-up right inside the barrel! Hold your line and shoot out the open end for full points!`;
      state.sprayIntensity = 1.0;
    } else {
      state.banner = `POPPED UP! (${Math.round(state.takeoffAngleDeg)}° ANGLE)`;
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

  // ── Difficulty-Scaled Required Catch Speed & Wave-Face Assist ─────────
  // Only engage full wave-face planing lift once the real rising wall (`s0 <= 6.2m`, not flat trough 9m ahead!)
  // reaches the surfer so you catch the steep pocket right under the lip instead of out in the flats!
  const sDistPaddle = wave.signedDistFromCrest;
  const onFrontFace =
    wave.frontFaceFactor > 0.06 &&
    wave.crestFactor > -0.45 &&
    sDistPaddle >= -0.45 &&
    sDistPaddle <= 6.4;
  const slopeDownX = wave.nx * G;
  const slopeDownZ = wave.nz * G;
  const slopeAlongBoard = Math.max(0, slopeDownX * pFwdX + slopeDownZ * pFwdZ);

  const curFwdSpeed = Math.max(0, state.vx * pFwdX + state.vz * pFwdZ);
  const activelyPaddling = state.activePaddleSec > 0.05 || canBurst || input.up;

  // Target speed needed to match the wave & get scooped into a takeoff:
  //  - Easy: very low threshold — 8ft 15s scoops you effortlessly even without paddling!
  //  - Intermediate: requires genuine paddling strokes or a short burst in position.
  //  - Advanced: requires matching a high fraction of wave speed via smart stamina + timed Burst Power!
  const requiredCatchSpeed =
    catchDifficulty === "easy"
      ? Math.max(
          1.15,
          wave.phaseSpeed * (0.48 - (metrics.liftThrustRating - 1.0) * 0.14) -
            clamp(wave.faceSlopeDeg * 0.045, 0, 1.35),
        )
      : catchDifficulty === "intermediate"
        ? clamp(
            wave.phaseSpeed * (0.62 - (metrics.liftThrustRating - 1.0) * 0.14) -
              clamp(wave.faceSlopeDeg * 0.024, 0, 0.65),
            1.85,
            metrics.burstSpeedMs * 0.85,
          )
        : clamp(
            wave.phaseSpeed * (0.78 - (metrics.liftThrustRating - 1.0) * 0.14) -
              clamp((wave.faceSlopeDeg - 16) * 0.02, 0, 0.35),
            2.55,
            metrics.burstSpeedMs * 0.92,
          );
  state.requiredCatchSpeedMs = requiredCatchSpeed;

  // How much passive wave-face slope & lift push you get BEFORE you're up to planing catch speed:
  //  - Easy: 100% passive pickup (instant catch feel!)
  //  - Intermediate: minimal push if sitting still (0.14x); full planing lift once actively paddling!
  //  - Advanced: almost zero free ride (0.10x) until actively sprinting near requiredCatchSpeed!
  let waveAssistScale = 0;
  if (onFrontFace && waveAlignDot > 0.25) {
    if (catchDifficulty === "easy") {
      waveAssistScale = 1.0;
    } else if (catchDifficulty === "intermediate") {
      const speedLock = clamp(curFwdSpeed / Math.max(1.5, requiredCatchSpeed * 0.78), 0, 1);
      waveAssistScale = activelyPaddling ? 0.32 + 0.68 * speedLock : 0.12;
    } else {
      const speedLock = smoothstep(requiredCatchSpeed * 0.68, requiredCatchSpeed * 0.98, curFwdSpeed);
      waveAssistScale =
        state.catchProgress > 0.65
          ? 0.95
          : activelyPaddling
            ? 0.14 + 0.86 * speedLock
            : 0.06;
    }
  }

  // Planing lift thrust activates as water flows under the board on a rising wave face!
  const liftThrust =
    onFrontFace && waveAlignDot > 0.25
      ? metrics.liftThrustRating *
        (0.45 + 0.55 * clamp(curFwdSpeed / 1.8, 0.25, 1.6)) *
        clamp(wave.faceSlopeDeg / 14, 0, 2.2) *
        1.65 *
        waveAssistScale
      : 0;

  state.currentSlopePush = onFrontFace && waveAlignDot > 0.25 ? slopeAlongBoard * waveAssistScale : 0;
  state.currentLiftThrust = liftThrust;

  // Hydrodynamic water drag proportional to dragIndex & speed
  const dragCoeff = 0.95 * metrics.dragIndex;
  const totalForwardAccel = paddleThrust + state.currentSlopePush * 0.95 + liftThrust;

  // Apply thrust along board heading + subtle orbital swell swell-bob drift
  const orbitalScale = catchDifficulty === "easy" ? 0.45 : catchDifficulty === "intermediate" ? 0.22 : 0.12;
  state.vx += (pFwdX * totalForwardAccel + wave.orbitalVx * orbitalScale) * clampedDt;
  state.vz += (pFwdZ * totalForwardAccel + wave.orbitalVz * orbitalScale) * clampedDt;

  // Apply quadratic/linear water drag
  const damp = Math.exp(-dragCoeff * clampedDt);
  state.vx *= damp;
  state.vz *= damp;

  // Cap pure flat-water paddle speed if wave isn't locked in pushing you
  const speedNow = Math.hypot(state.vx, state.vz);
  const waveLocked = waveAssistScale > 0.6 && wave.faceSlopeDeg > 8;
  const maxAllowed = waveLocked ? wave.phaseSpeed * 1.2 : targetTopSpeed * 1.06;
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
      state.maneuverBanner = "🤿 CLEAN DUCK DIVE UNDER THE LIP!";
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
      state.phase = "wipeout";
      state.recoveryTimer = 2.4;
      state.sharkThreat = 1;
      state.lipHitExposureSec = 0;
      state.catchProgress = 0;
      state.isBursting = false;
      state.banner = "💥 CRUSHED BY THE BARREL LIP!";
      state.feedbackNote =
        "Caught in the falling barrel impact zone while paddling! Paddle out around the peak or burst early to get in ahead of the lip.";
      state.sprayIntensity = 1.0;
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
  const minSlope = catchDifficulty === "easy" ? 4.8 : catchDifficulty === "intermediate" ? 7.2 : 14.5;
  const speedRatioGate = catchDifficulty === "easy" ? 0.35 : catchDifficulty === "intermediate" ? 0.74 : 0.89;
  const popupThreshold = catchDifficulty === "easy" ? 0.42 : catchDifficulty === "intermediate" ? 0.58 : 0.72;

  const inCatchZone =
    !isDuckDiving &&
    onFrontFace &&
    waveAlignDot >= minAlign &&
    wave.faceSlopeDeg >= minSlope &&
    sDistNow >= -0.35 &&
    sDistNow <= 6.2 &&
    wave.frontFaceFactor > 0.06 &&
    wave.crestFactor > -0.45 &&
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
      state.banner =
        catchDifficulty === "advanced"
          ? "LOCKED IN — TAP SPACE OR ↑ NOW TO POP UP!"
          : input.spaceDown
            ? "GLIDING! RELEASE SPACE (OR TAP ↑) TO POP UP!"
            : "WAVE LIFTING YOU — TAP SPACE TO POP UP!";
    } else {
      state.phase = "paddling";
      state.banner = state.isBursting
        ? `BURST SPRINT (${effectiveSpeedTowardWave.toFixed(1)} / ${requiredCatchSpeed.toFixed(1)} m/s) — DIG IN!`
        : `WAVE LIFTING — HOLD SPACE TO BURST (${effectiveSpeedTowardWave.toFixed(1)} / ${requiredCatchSpeed.toFixed(1)} m/s)!`;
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
        state.banner = "BURNED OUT — WAVE PASSED!";
        state.feedbackNote = `Ran out of stamina before peak lift (${state.attemptPeakSpeedMs.toFixed(1)} / ${requiredCatchSpeed.toFixed(1)} m/s). Cruise-paddle early and save Burst [Hold SPACE] for the final 2–3s!`;
      } else {
        state.banner = "WAVE ROLLED UNDER YOU";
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

    if (state.phase === "waiting" || state.phase === "paddling") {
      if (state.maneuverTimer > 0 && state.maneuverBanner) {
        state.banner = state.maneuverBanner;
      } else if (isDuckDiving) {
        state.banner = "🤿 DUCK DIVING UNDER THE WAVE!";
      } else if (waveAlignDot < -0.25) {
        state.banner = state.isBursting
          ? "BURST PADDLING OUT TO THE LINEUP!"
          : input.up || state.speedMs > 0.6
            ? "PADDLING OUT TO MEET THE SWELL"
            : "FACING OFFSHORE — ↑ / SPACE TO PADDLE OUT · ←/→ TO TURN";
      } else if (state.isBursting) {
        state.banner =
          catchDifficulty === "easy"
            ? "BURST POWER SPRINT!"
            : `BURST SPRINT · ${effectiveSpeedTowardWave.toFixed(1)} / ${requiredCatchSpeed.toFixed(1)} m/s`;
      } else if (inCatchZone && catchDifficulty !== "easy") {
        state.banner = `HOLD SPACE TO BURST! NEED ${requiredCatchSpeed.toFixed(1)} m/s (AT ${effectiveSpeedTowardWave.toFixed(1)})`;
      } else if (state.nextWaveDistM < 15) {
        state.banner =
          catchDifficulty === "advanced"
            ? `WAVE ARRIVING — TIME YOUR BURST (${requiredCatchSpeed.toFixed(1)} m/s NEEDED)!`
            : "WAVE APPROACHING — PADDLE NOW! [SPACE]";
      } else if (state.nextWaveDistM < 34) {
        state.banner = `WAVE INCOMING (${state.nextWaveEtaSec.toFixed(1)}s · ${state.nextWaveDistM.toFixed(0)}m) — PADDLE INTO POSITION`;
      } else {
        state.banner = "OPEN OCEAN — PADDLE WITH ↑/SPACE · STEER 360° WITH ←/→";
      }
    }
  }

  return state;
}
