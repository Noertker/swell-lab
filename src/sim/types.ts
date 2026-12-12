export type BathymetryShape = "a-frame" | "right-point" | "left-reef" | "beachbreak";

export type OceanPreset = "tropical" | "golden" | "glass" | "storm";

export type BoardShapeId = "shortboard" | "fish" | "midlength" | "longboard" | "gun";

export type CameraMode = "downline" | "barrel" | "pov";

export type CatchDifficulty = "easy" | "intermediate" | "advanced";

export type GraphicsQuality = "low" | "med" | "high";

export type GameMode = "comp" | "free";

export type CompScreen = "menu" | "ready" | "playing" | "wave_summary" | "podium";

export interface WaveScoreBreakdown {
  waveNumber: number;
  judgeScore: number; // 0.0 - 10.0 WSL-style rating
  totalPoints: number;
  rideDistanceM: number;
  rideTimeSec: number;
  maxSpeedMs: number;
  bottomTurns: number;
  topSnaps: number;
  powerCombos: number;
  cutbacks: number;
  floaters: number;
  airs?: number;
  pumps: number;
  barrelTimeSec: number;
  barrelTakeoff?: boolean;
  endReason: "completed" | "peeled" | "shoulder" | "wipeout" | "shark";
  // Component points breakdown
  lengthPts: number;
  speedPts: number;
  maneuverPts: number;
  barrelPts: number;
  highlight: string;
}

export interface CompPlayer {
  id: number;
  name: string;
  color: string;
  boardShape?: BoardShapeId;
  waves: WaveScoreBreakdown[];
}

export type BreakerType = "spilling" | "peeling" | "plunging" | "slab";

export type SurferPhase =
  | "waiting"
  | "paddling"
  | "popup_ready"
  | "riding"
  | "wipeout"
  | "missed";

export interface SwellConfig {
  /** Deep-water significant wave height in meters (0.8 - 4.2) */
  height: number;
  /** Swell period in seconds (6 - 20) */
  period: number;
  /** Swell approach angle in degrees (-40 left to +40 right) */
  angleDeg: number;
  /** Surface ocean preset (feeds ThreeGPU OceanFFT + Sky) */
  preset: OceanPreset;
  /** Wind / surface texture level: 0 = Perfect Glassy (0 kts), 100 = Textured max (current High GFX ceiling) */
  wind?: number;
  /** True = hollow pitching Barrel mode; False = pure Clean Soft Glassy wave mode */
  barrelMode?: boolean;
}

export interface BathymetryConfig {
  shape: BathymetryShape;
  /** Beach/bar slope tan(beta), 0.025 (mellow) to 0.14 (steep slab) */
  slope: number;
  /** Minimum water depth over sandbar crest in meters (0.7 - 2.4) */
  barDepth: number;
  /** Sandbar focus/peel steepness (0.3 - 1.0) */
  barFocus: number;
}

export interface BoardConfig {
  shape: BoardShapeId;
  /** Board volume in liters (22 - 86) */
  volumeL: number;
  /** Board length in feet (5.4 - 9.6) */
  lengthFt: number;
  /** Rocker profile 0 (flat fast glide) to 1 (high steep-drop rocker) */
  rocker: number;
  /** Deck color hex */
  color: string;
}

export interface SurferStats {
  /** Paddling & burst strength (15 - 100) */
  strength: number;
  /** Aerobic/anaerobic stamina pool (15 - 100) */
  stamina: number;
  /** Surfer body mass in kg (50 - 105) */
  weightKg: number;
}

export interface WaveClassification {
  iribarren: number;
  type: BreakerType;
  label: string;
  description: string;
  breakHeightM: number;
  wavelengthDeepM: number;
  waveSpeedDeepMs: number;
  waveSpeedPeakMs: number;
  peelAngleDeg: number;
}

export interface PaddleMetrics {
  /** Sustained rhythmic paddling speed (m/s) */
  cruiseSpeedMs: number;
  /** Burst power sprint top speed (m/s) */
  burstSpeedMs: number;
  /** How many seconds full burst can be held from 100% stamina */
  burstDurationSec: number;
  /** Burst acceleration responsiveness (m/s^2) */
  burstAccelMs2: number;
  /** Volume-to-weight ratio (L/kg) */
  buoyancyRatio: number;
  /** Hydrodynamic planing lift forward thrust multiplier (0.5 - 1.6) */
  liftThrustRating: number;
  /** Hull waterline speed ceiling (m/s) */
  hullSpeedMs: number;
  /** Wetted drag penalty (lower is sleeker) */
  dragIndex: number;
  /** Max face steepness before pearling on straight drop (degrees) */
  pearlToleranceDeg: number;
  /** Qualitative volume advantage summary */
  volumeTradeoffNote: string;
}

export interface WaveSample {
  /** Displaced water surface Y elevation (m) */
  height: number;
  /** Horizontal curl/orbital displacement along X and Z (m) */
  dispX: number;
  dispZ: number;
  /** Surface unit normal */
  nx: number;
  ny: number;
  nz: number;
  /** Seabed water depth at (x, z) in meters */
  depth: number;
  /** Local wave steepness angle down the face in degrees */
  faceSlopeDeg: number;
  /** Breaking progression 0 (swell) -> 0.5 (pitching peak) -> 1 (whitewater) */
  breaking: number;
  /** Plunging curl lip strength 0..1 */
  curl: number;
  /** Foam intensity 0..1 */
  foam: number;
  /** Water orbital push velocity (m/s) */
  orbitalVx: number;
  orbitalVz: number;
  /** Local wave phase speed (m/s) */
  phaseSpeed: number;
  /** Wave crest elevation factor (-1 trough, +1 crest) and front-face mask (+1 front, -1 back) */
  crestFactor: number;
  frontFaceFactor: number;
  /** Signed distance (m) ahead of the hero wave crest (+ = front face, - = back) */
  signedDistFromCrest: number;
  /** World height (m) of the pitching parabolic barrel lip directly overhead (null if outside overhang) */
  barrelLipHeightM: number | null;
  /** True when directly inside the falling barrel lip impact/guillotine zone */
  barrelLipHitZone: boolean;
  /** Identifier of the active single wave instance */
  waveIndex: number;
}

export interface ControlInput {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  spaceDown: boolean;
  spacePressCount: number;
  spacePressTimeMs: number;
  spaceReleaseTimeMs: number;
  popupTriggerCount: number;
  duckDiveTriggerCount: number;
  airTriggerCount: number;
}

export interface SurferSimState {
  phase: SurferPhase;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Heading in radians: 0 = straight toward shore (-Z), + = right (+X), - = left (-X) */
  headingRad: number;
  /** Committed rail lean angle (-1 left rail .. +1 right rail) driving authentic carving arcs */
  railLean: number;
  /** Deep bottom-turn compression & inward wave-lean intensity (0..1) */
  bottomTurnDepth: number;
  /** Stored elastic power generated by a deep bottom turn to fuel the climb & top snap (0..1) */
  bottomTurnPower: number;
  pitchRad: number;
  rollRad: number;
  speedMs: number;
  currentLiftThrust: number;
  currentSlopePush: number;
  stamina: number;
  isBursting: boolean;
  spaceHoldSec: number;
  strokePulse: number;
  strokeSide: 1 | -1;
  strokeTimer: number;
  standBlend: number;
  pumpPulse: number;
  snapPulse: number;
  snapDir: -1 | 1;
  lipWindowSec: number;
  lipClimbDir: -1 | 0 | 1;
  floaterSec: number;
  maneuverBanner: string;
  maneuverTimer: number;
  pumpBoostMeter: number;
  wavePowerPct: number;
  lastPumpTimeSec: number;
  lastSteerSign: -1 | 0 | 1;
  lastSteerFlipSec: number;
  offWaveSec: number;
  catchProgress: number;
  takeoffAngleDeg: number;
  nextWaveDistM: number;
  nextWaveEtaSec: number;
  isSetWave: boolean;
  localWaveSpeedMs: number;
  localFaceSlopeDeg: number;
  /** Current hero wave front Z coordinate (moves from offshore -> beach) */
  heroWaveZ: number;
  heroWaveIndex: number;
  rideTimeSec: number;
  rideDistanceM: number;
  maxRideSpeedMs: number;
  rideScore: number;
  bestScore: number;
  wavesCaught: number;
  recoveryTimer: number;
  banner: string;
  feedbackNote: string;
  sprayIntensity: number;
  lastSpacePressCount: number;
  lastPopupTriggerCount: number;
  attemptPeakSpeedMs: number;
  attemptWaveIndex: number;
  /** Target paddle speed (m/s) needed to catch the current wave at the active CatchDifficulty */
  requiredCatchSpeedMs: number;
  /** Seconds remaining in recent active paddling window (decays smoothly when resting) */
  activePaddleSec: number;
  /** Per-ride maneuver & judging telemetry (reset on each pop-up) */
  rideBottomTurns: number;
  rideTopSnaps: number;
  ridePowerCombos: number;
  rideCutbacks: number;
  rideFloaters: number;
  rideAirs: number;
  ridePumps: number;
  rideBarrelSec: number;
  rideBarrelTakeoff: boolean;
  inBottomTurnCounted: boolean;
  cutbackPeakHeadingRad: number;
  cutbackCooldownSec: number;
  /** Seconds spent continuously inside the heavy falling barrel lip guillotine (grace window before wipeout) */
  lipHitExposureSec: number;
  /** True when actively tucked inside the hollow barrel tube */
  inBarrel: boolean;
  /** Smooth 0..1 barrel-stall intensity (Hold SPACE or ↓ while riding to hand-drag & stall!) */
  stallBlend: number;
  /** Remaining duration (seconds) of an active Duck Dive under the lip */
  duckDiveTimer: number;
  /** Current submersion depth (meters below wave surface) during Duck Dive */
  duckDiveDepth: number;
  /** Short recovery cooldown (seconds) before next Duck Dive */
  duckDiveCooldown: number;
  lastDuckDiveTriggerCount: number;
  /** Height (meters) above the wave surface during a Lip Air */
  airHeightM: number;
  /** Vertical velocity (m/s) during a Lip Air */
  airVy: number;
  /** Current mid-air spin angle (radians) controlled live with ←/→ arrow keys */
  airSpinRad: number;
  airPitchTweak: number;
  airRollTweak: number;
  airSpinTotalRad: number;
  airElapsedSec: number;
  airDurationSec: number;
  airPeakHeightM: number;
  airIsCombo: boolean;
  airIsSpin360: boolean;
  airCooldown: number;
  airBufferSec: number;
  /** Residual 180° tailslide revert angle (radians) smoothly unwinding on water after a clean Reverse landing */
  revertSpinRad: number;
  lastAirTriggerCount: number;
  /** Seconds ridden straight without carving a turn (triggers shark chase -> board theft!) */
  straightLineSec: number;
  /** 0..1 shark approach urgency (0 = patrolling, 0.1..0.99 = stalking/closing in, 1 = stealing board!) */
  sharkThreat: number;
  /** True while a shark has snatched the surfer's surfboard and is swimming away with it! */
  boardStolen: boolean;
  /** Elapsed seconds since the shark snatched the board (drives lunge & getaway animation) */
  sharkStealElapsed: number;
  /** World position & heading where the shark snatched the board */
  sharkStealX: number;
  sharkStealZ: number;
  sharkStealHeading: number;
  /** Incremented whenever a wave ride ends or wipes out so Comp Mode captures the exact breakdown */
  lastCompletedWaveId: number;
  lastCompletedWave: WaveScoreBreakdown | null;
}
