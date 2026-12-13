import type {
  BathymetryConfig,
  BreakerType,
  SwellConfig,
  WaveClassification,
  WaveSample,
} from "./types";

const G = 9.81;
const TWO_PI = Math.PI * 2;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Water depth (meters) at world position (x, z).
 * Coordinate convention:
 *   +z = offshore (deep water)
 *   -z = toward beach (emerges at z = -112)
 *   +x = surfer's right (down-the-line on Right Point)
 *   -x = surfer's left  (down-the-line on Left Reef)
 *
 * Mirrored identically in the WebGPU Hero Wave TSL shader!
 */
export function getBathymetryDepth(
  x: number,
  z: number,
  bathy: BathymetryConfig,
  proRealism = false,
): number {
  const { shape, slope, barDepth, barFocus } = bathy;

  const distFromShore = Math.max(0, z + 112);
  // Deeper open channel away from the reef ridge so shoulders stay wide open (ZERO closeouts!)
  const baseDepth = distFromShore * (0.068 + slope * 0.52);

  const barHalfWidthX = (76 - barFocus * 18) * (proRealism ? 0.86 : 1.0);
  // Broad, ultra-smooth sandbar/reef transition so wave height & face slope glide seamlessly
  // from inside the barrel all the way out onto the open shoulder with ZERO kink or dome!
  // In Pro Mode, tighten the reef contour gently so the shoulder drops off naturally!
  const barHalfWidthZ =
    clamp(28 - slope * 38, 18, 30) * (proRealism ? 0.8 : 1.0);

  let zBar = 4;
  let ridgeInfluence = 0;

  if (shape === "a-frame") {
    // Crisp ~36-40° V-peak peeling makeably both left and right with open glassy shoulders!
    zBar = 24 - Math.abs(x) * (0.58 + barFocus * 0.24);
    const dx = x / (barHalfWidthX * 1.9);
    const dz = (z - zBar) / (barHalfWidthZ * 1.25);
    ridgeInfluence = Math.exp(-(dx * dx * 0.32 + dz * dz));
  } else if (shape === "right-point") {
    // ~38-42° diagonal point reef: outer peak at (-100, +32) peeling smoothly right!
    zBar = 32 - (x + 100) * (0.6 + barFocus * 0.26);
    const dz = (z - zBar) / (barHalfWidthZ * 1.3);
    const xMask = smoothstep(185, 110, x) * smoothstep(-165, -108, x);
    ridgeInfluence = Math.exp(-(dz * dz)) * (0.2 + 0.8 * xMask);
  } else if (shape === "left-reef") {
    // Mirror ~38-42° diagonal reef: outer peak at (+100, +32) peeling smoothly left!
    zBar = 32 + (x - 100) * (0.6 + barFocus * 0.26);
    const dz = (z - zBar) / (barHalfWidthZ * 1.3);
    const xMask = smoothstep(-185, -110, x) * smoothstep(165, 108, x);
    ridgeInfluence = Math.exp(-(dz * dz)) * (0.2 + 0.8 * xMask);
  } else {
    zBar = 6 + Math.cos(x * 0.065) * (6.5 * barFocus);
    const dz = (z - zBar) / barHalfWidthZ;
    ridgeInfluence = Math.exp(-(dz * dz)) * 0.95;
  }

  const offshoreFade = smoothstep(92, 38, z);
  const shoreFade = smoothstep(-108, -86, z);
  const weight = clamp(ridgeInfluence * offshoreFade * shoreFade, 0, 0.94);

  const targetDepth = Math.max(0.35, barDepth + Math.max(0, z - zBar) * slope * 0.35);
  const blended = baseDepth * (1 - weight) + targetDepth * weight;

  return Math.max(0.12, Math.min(22, blended));
}

/**
 * Classifies the breaking wave regime using the coastal Iribarren number.
 */
export function classifyWave(
  swell: SwellConfig,
  bathy: BathymetryConfig,
): WaveClassification {
  const L0 = (G * swell.period * swell.period) / TWO_PI;
  const c0 = (G * swell.period) / TWO_PI;

  const barAbruptness = clamp((2.2 - bathy.barDepth) * 0.028, 0, 0.05);
  const effSlope = bathy.slope + barAbruptness;
  const steepness = Math.max(0.002, swell.height / L0);
  const iribarren = effSlope / Math.sqrt(steepness);

  const periodBoost = 1 + clamp((swell.period - 8) * 0.036, -0.06, 0.45);
  const shoalFactor = clamp(Math.pow(7.2 / Math.max(0.65, bathy.barDepth), 0.28), 1.0, 1.72);
  const breakHeightM = Math.min(
    swell.height * shoalFactor * periodBoost,
    Math.max(1.2, bathy.barDepth * 2.1 + swell.height * 1.18),
  );

  const breakDepth = Math.max(0.85, bathy.barDepth + 0.35);
  const waveSpeedPeakMs = Math.sqrt(G * (breakDepth + breakHeightM * 0.38));

  let basePeel = 45;
  if (bathy.shape === "a-frame") basePeel = 52 - bathy.barFocus * 14;
  else if (bathy.shape === "right-point" || bathy.shape === "left-reef")
    basePeel = 40 - bathy.barFocus * 12;
  else basePeel = 68 - bathy.barFocus * 16;

  const peelAngleDeg = clamp(basePeel - Math.abs(swell.angleDeg) * 0.25, 22, 82);

  let type: BreakerType;
  let label: string;
  let description: string;

  if (iribarren < 0.48) {
    type = "spilling";
    label = "Spilling Crumbler";
    description =
      "Gentle rolling crest with forgiving entry. Glides smoothly on longboards, mid-lengths, and twin fish.";
  } else if (iribarren < 1.15) {
    type = "peeling";
    label = "Clean Peeler";
    description =
      "Crisp glassy wall with lively pocket drive. Ideal for carving down the line and rhythmic pumping.";
  } else if (iribarren < 2.05) {
    type = "plunging";
    label = "Hollow Barrel";
    description =
      "Thick curling lip pitches out over a deep concave tube. Burst early, angle takeoff, and pump through the pocket!";
  } else {
    type = "slab";
    label = "Heavy Ledge Slab";
    description =
      "Abrupt shallow-shelf jack-up with a steep vertical drop. High rocker + angled burst takeoff essential.";
  }

  return {
    iribarren,
    type,
    label,
    description,
    breakHeightM,
    wavelengthDeepM: L0,
    waveSpeedDeepMs: c0,
    waveSpeedPeakMs,
    peelAngleDeg,
  };
}

/**
 * Continuous Periodic Swell-Train Wave Kinematics!
 * Waves march continuously from deep water across the reef to the beach at the exact
 * interval of `swell.period` seconds (`waveSpacingM = speedMs * swell.period`), so you can
 * paddle around freely anywhere in the ocean and catch incoming sets one after another!
 */
export function getHeroWaveKinematics(swell: SwellConfig) {
  // Base propagation speed (m/s): slightly gentler in Barrel mode so real rail-carving physics can make exits!
  const barrelSlow = swell.barrelMode === false ? 1.0 : 0.86;
  const bigWaveSpeed = Math.max(0, swell.height - 3.8) * 0.16;
  const speedMs = clamp((3.6 + (swell.period - 6) * 0.145 + bigWaveSpeed) * barrelSlow, 3.1, 6.8);
  // Smooth big-wave width scaling ONLY above 3.5m so 15–30ft XXL bombs form broad, towering, surfable walls!
  const bigWaveSpread = 1.0 + Math.max(0, swell.height - 3.5) * 0.145;
  const rawFront = clamp(4.6 + swell.period * 0.24, 6.0, 9.5) * bigWaveSpread;
  const rawBack = clamp(9.5 + swell.period * 0.52, 12.5, 20.0) * bigWaveSpread;
  // Exact along-travel crest spacing so waves pass every `swell.period` seconds without overlapping on 30ft bombs!
  const waveSpacingM = Math.max(speedMs * swell.period, 22, (rawFront + rawBack) * 1.48);
  const frontWidthM = Math.min(rawFront, waveSpacingM * 0.25);
  const backWidthM = Math.min(rawBack, waveSpacingM * 0.34);
  const startZ = 124;
  const endZ = -114;
  const cycleDist = waveSpacingM;
  const cycleSec = waveSpacingM / speedMs;
  return { speedMs, waveSpacingM, frontWidthM, backWidthM, startZ, endZ, cycleDist, cycleSec };
}

/**
 * Returns the world Z coordinate (at x = 0) and integer waveIndex of the active wave crest
 * in the periodic swell train nearest to `(refX, refZ)` at `time`.
 */
export function getHeroWaveState(
  time: number,
  swell: SwellConfig,
  refX = 0,
  refZ = 0,
): { heroWaveZ: number; waveIndex: number; speedMs: number; waveSpacingZ: number } {
  const kin = getHeroWaveKinematics(swell);
  const angleRad = (swell.angleDeg * Math.PI) / 180;
  const dirX = Math.sin(angleRad);
  const dirZ = -Math.cos(angleRad);
  const cosSafe = Math.max(0.5, Math.cos(angleRad));

  const travelPhase = time * kin.speedMs;
  const refTravel = refX * dirX + refZ * dirZ;
  const rawS = refTravel - travelPhase;
  const nearestIdx = Math.round(rawS / kin.waveSpacingM);
  const waveCenterTravel = travelPhase + nearestIdx * kin.waveSpacingM;
  const heroWaveZ = -waveCenterTravel / cosSafe;
  const waveIndex = -nearestIdx;
  const waveSpacingZ = kin.waveSpacingM / cosSafe;
  return { heroWaveZ, waveIndex, speedMs: kin.speedMs, waveSpacingZ };
}

/**
 * Evaluates the EXACT Single Hero Wave surface, hollow barrel curl, normal,
 * orbital velocity, and foam at world (x, z, time).
 * Mirrored 1-to-1 inside the high-density WebGPU Hero Wave TSL shader!
 */
export function sampleWaveField(
  x: number,
  z: number,
  time: number,
  swell: SwellConfig,
  bathy: BathymetryConfig,
  waveClass?: WaveClassification,
  proRealism = false,
): WaveSample {
  const wc = waveClass ?? classifyWave(swell, bathy);
  const depth = getBathymetryDepth(x, z, bathy, proRealism);
  const kin = getHeroWaveKinematics(swell);

  const angleRad = (swell.angleDeg * Math.PI) / 180;
  const dirX = Math.sin(angleRad);
  const dirZ = -Math.cos(angleRad); // wave travels toward -Z
  const cosSafe = Math.max(0.5, Math.cos(angleRad));

  // Clean, continuous crest line (near-zero local refraction kink so barrel & shoulder flow as ONE smooth wall!)
  const depthRatio = clamp(depth / 8.0, 0.14, 1.0);
  const cFactor = Math.sqrt(depthRatio);
  const refractLagM = (1.0 - cFactor) * 0.35;

  // Continuous periodic wave train: wrap signed distance `s` cleanly to the nearest crest in [-spacing/2, +spacing/2]
  const travelPhase = time * kin.speedMs;
  const pointTravel = x * dirX + z * dirZ;
  const rawS = pointTravel - (travelPhase - refractLagM);
  const nearestIdx = Math.round(rawS / kin.waveSpacingM);
  const s = rawS - nearestIdx * kin.waveSpacingM;
  const waveIndex = -nearestIdx;
  const activeWaveZ = -(travelPhase + nearestIdx * kin.waveSpacingM) / cosSafe;
  const halfSpace = kin.waveSpacingM * 0.5;

  // Smooth, gradual shoaling height (ease shoaling jack-up on 15–30ft XXL swells so peaks stay broad & sweeping!)
  const periodFactor = 1.0 + clamp((swell.period - 8) * 0.028, -0.06, 0.34);
  const bigSwellNorm = smoothstep(3.0, 9.2, swell.height);
  const shoalExp = 0.16 - bigSwellNorm * 0.07;
  const shoalMax = 1.36 - bigSwellNorm * 0.18;
  const shoalAmp = clamp(Math.pow(6.8 / Math.max(0.75, depth), shoalExp), 0.94, shoalMax);
  let H = swell.height * 1.14 * shoalAmp * periodFactor;

  // Shoaling steepness progression (used for clean steep glassy wall shaping — no crumbling collapse!)
  const breakRatio = H / Math.max(0.5, depth);
  const breaking = smoothstep(0.65, 1.45, breakRatio);

  // Smooth fade at the dry sandy shoreline AND gradual deep-ocean build-up so distant offshore
  // set waves start as gentle low rolling swells and build smoothly as they approach the reef!
  // In Pro Mode, shoulders further out in deeper water soften smoothly via wider face slope &
  // proportional height taper (eased on XXL swells so 30ft peaks never look like an isolated dome!).
  const innerDecay = smoothstep(-110, -82, z);
  const deepBuild = 0.22 + 0.78 * (1 - smoothstep(42, 220, z));
  const proShoulderSoft = proRealism ? smoothstep(2.4, 9.6, depth) : 0;
  const proDropAmp = 0.34 - bigSwellNorm * 0.19;
  const proHeightMult = 1.0 - proShoulderSoft * proDropAmp;
  H = H * (0.18 + 0.82 * innerDecay) * deepBuild * proHeightMult;

  // Steepness & Hollow Barrel curl progression (matches SurfOcean.tsx 1-to-1!)
  const hollowness = clamp((wc.iribarren - 0.35) / 0.85, 0.0, 1.0);
  const steepGain = smoothstep(0.1, 0.9, breaking) * (0.35 + 0.65 * hollowness);
  const barrelFade = smoothstep(-98, -64, z);
  const coastFade = 1 - smoothstep(185, 320, Math.abs(x));
  const barrelActive = swell.barrelMode === false ? 0 : 1;
  const curl =
    barrelActive *
    smoothstep(0.24, 0.86, breaking) *
    (0.18 + 0.82 * hollowness) *
    barrelFade *
    coastFade;

  // ── Smooth Continuous Wave Wall (ZERO kink or pulled-back step between barrel and open shoulder!) ──
  // In Pro Mode, deeper shoulders widen smoothly so their face slope rolls off into a soft swell!
  const frontScale = kin.frontWidthM * (1.0 - 0.14 * steepGain) * (1.0 + proShoulderSoft * 0.52);
  const backScale = kin.backWidthM * 1.08;
  const troughAmp = 0.18 * (0.5 + 0.5 * steepGain);

  // Flush monotone forward lean (ZERO backward scoop kink so barrel inner wall flows seamlessly into shoulder!)
  // C² cellWindow fades smoothly to 0 at ±waveSpacingM/2 so consecutive swell lines meet with ZERO seam!
  const evalSurfableShift = (sv: number) => {
    const cw = smoothstep(halfSpace, halfSpace * 0.68, Math.abs(sv));
    const sb = smoothstep(-5.2, 5.2, sv);
    const ws = backScale + (frontScale - backScale) * sb;
    const ub = sv / ws;
    const cb = Math.exp(-ub * ub * 1.38);
    const arch = Math.exp(-Math.pow((sv - 0.15) / (frontScale * 0.45), 2));
    return frontScale * (0.08 * cb + 0.1 * steepGain * arch) * cw;
  };

  const evalSurfableHeight = (sv: number) => {
    const cw = smoothstep(halfSpace, halfSpace * 0.68, Math.abs(sv));
    const sb = smoothstep(-5.2, 5.2, sv);
    const ws = backScale + (frontScale - backScale) * sb;
    const ub = sv / ws;
    const cb = Math.exp(-ub * ub * 1.38);
    const tm = smoothstep(0, frontScale * 0.72, sv);
    const tu = (sv - frontScale * 1.16) / (frontScale * 0.82);
    return H * (cb - troughAmp * tm * Math.exp(-tu * tu)) * cw;
  };

  // Exact Eulerian-to-Lagrangian inversion along the surfable concave inner wall
  let s0 = s;
  for (let iter = 0; iter < 4; iter++) {
    const lf = evalSurfableShift(s0);
    const f = s0 + lf - s;
    const dLf = (evalSurfableShift(s0 + 0.05) - evalSurfableShift(s0 - 0.05)) * 10;
    const df = Math.max(0.28, 1 + dLf);
    s0 -= f / df;
  }

  const sideBlend = smoothstep(-5.2, 5.2, s0);
  const wScale = backScale + (frontScale - backScale) * sideBlend;
  const uBell = s0 / wScale;
  const crestBell = Math.exp(-uBell * uBell * 1.38);

  const height = evalSurfableHeight(s0);

  // Horizontal forward displacement of the pitching lip crown (for lip-mist particle placement)
  const lipForward = evalSurfableShift(s0) + curl * H * 1.15 * Math.exp(-Math.pow((s0 - 0.9) / 1.15, 2));
  const dispX = dirX * lipForward;
  const dispZ = dirZ * lipForward;

  // Exact world-space derivative dH/ds_world on the concave inner wall (clamped denominator so steep
  // hollow pockets read an authentic surfable 35-48° without spiking to 85° false-pearl slopes!)
  const dHdS0 = (evalSurfableHeight(s0 + 0.16) - evalSurfableHeight(s0 - 0.16)) / 0.32;
  const dLfS0 = (evalSurfableShift(s0 + 0.16) - evalSurfableShift(s0 - 0.16)) / 0.32;
  const dHdS = dHdS0 / Math.max(0.75, 1 + dLfS0);
  const crestCore = crestBell;
  const frontWallMask = s0 >= 0 ? clamp(smoothstep(frontScale * 1.55, 0, s0), 0, 1) : 0;

  // Cross-slope from bathymetry refraction gradient
  const eps = 1.5;
  const dPlus = getBathymetryDepth(x + eps, z, bathy, proRealism);
  const dMinus = getBathymetryDepth(x - eps, z, bathy, proRealism);
  const dDepthDx = (dPlus - dMinus) / (2 * eps);

  const dHdX = dHdS * dirX - dDepthDx * 0.06 * H * crestCore;
  const dHdZ = dHdS * dirZ;
  const invLen = 1 / Math.sqrt(dHdX * dHdX + 1 + dHdZ * dHdZ);
  const nx = -dHdX * invLen;
  const ny = invLen;
  const nz = -dHdZ * invLen;

  // Front face steepness in degrees (authentic surfable range: 15-30° mellow, 34-48° hollow barrel!)
  const rawSlope = s0 >= -0.8 ? Math.max(0, -dHdS) : 0;
  const faceSlopeDeg = clamp((Math.atan(rawSlope * 0.72) * 180) / Math.PI, 0, 48);

  // Local phase speed (slows gracefully over shallow reef!)
  const phaseSpeed = clamp(kin.speedMs * (0.8 + 0.25 * cFactor), 3.1, 6.4);

  // Orbital water velocity: strong forward push on the face/crest, subtle draw up the trough
  const orbitalMag = (H / Math.max(1.0, depth)) * phaseSpeed * 0.38;
  const orbitalPush = (crestCore - 0.18 * (1 - crestCore) * frontWallMask) * orbitalMag;
  const orbitalVx = dirX * orbitalPush;
  const orbitalVz = dirZ * orbitalPush;

  // Normalized crestFactor (-1 in front trough, +1 at crest peak, 0 on calm flat ocean)
  const crestFactor =
    s0 >= 0
      ? clamp(crestCore * 1.15 - (1 - crestCore) * frontWallMask * 0.55, -0.65, 1.0)
      : clamp(crestCore - (1 - crestCore) * 0.4, -0.4, 1.0);

  // frontFaceFactor: +1 on active surfable front wall, 0 far away, -1 on back slope
  const frontFaceFactor =
    s0 >= -0.6 && s0 <= frontScale * 1.45
      ? clamp(smoothstep(-0.6, 0.4, s0) * smoothstep(frontScale * 1.45, frontScale * 0.3, s0), 0, 1)
      : s0 < -0.6 && s0 > -backScale * 1.2
        ? -smoothstep(-backScale * 1.2, -1.2, s0)
        : 0;

  // Pure glassy unbroken wave (no breaking foam smear)
  const foam = 0;

  // Exact Parabolic Barrel Front Crashing Lip Wall vs Open Tube End (mirrors SurfOcean.tsx evalCurtainPoint 1-to-1!):
  // Evaluates curl & throwDist at the EXACT refracted crest `(xCrown, wzCrown)` that launches the falling lip:
  //  - Open barrel mouth (`curlCrown < 0.90`, where the pitching lip is still airborne above the shoulder)
  //    stays 100% OPEN so you can stall, enter, and exit along ANY face line without false lip hits!
  //  - Inside the hollow tube (`sRel < throwDist * 0.96`, where the arching roof sits 1.8–4.0m overhead!)
  //    stays 100% SAFE & records `barrelLipHeightM` so tube riding is tracked accurately at every swell height.
  //  - ONLY the true vertical crashing front waterfall curtain (`curlCrown >= 0.90`, `sRel ∈ [0.96, 1.07] * throwDist`)
  //    triggers `barrelLipHitZone`, knocking off riders or paddlers who punch into the crashing lip wall!
  let barrelLipHeightM: number | null = null;
  let barrelLipHitZone = false;
  if (barrelActive > 0) {
    // Trace back along swell direction `(dirX, dirZ)` to the exact crown X that threw the curtain overhead
    const approxAhead = Math.max(0, s - 0.8);
    const xCrown = x - dirX * approxAhead;
    const wz0 = activeWaveZ + (xCrown * dirX) / cosSafe;
    const d0 = getBathymetryDepth(xCrown, wz0, bathy, proRealism);
    const lag1 = (1 - Math.sqrt(clamp(d0 / 8, 0.14, 1))) * 0.35;
    const wz1 = activeWaveZ + (xCrown * dirX + lag1 + 0.35) / cosSafe;
    const d1 = getBathymetryDepth(xCrown, wz1, bathy, proRealism);
    const lag2 = (1 - Math.sqrt(clamp(d1 / 8, 0.14, 1))) * 0.35;
    const wzCrown = activeWaveZ + (xCrown * dirX + lag2 + 0.35) / cosSafe;

    const dCrown = getBathymetryDepth(xCrown, wzCrown, bathy, proRealism);
    const shoalCrown = clamp(Math.pow(6.8 / Math.max(0.75, dCrown), shoalExp), 0.94, shoalMax);
    const rawHCrown = swell.height * 1.14 * shoalCrown * periodFactor;
    const breakCrown = smoothstep(0.65, 1.45, rawHCrown / Math.max(0.5, dCrown));
    const innerCrown = smoothstep(-110, -82, wzCrown);
    const deepBuildCrown = 0.22 + 0.78 * (1 - smoothstep(42, 220, wzCrown));
    const proSoftCrown = proRealism ? smoothstep(2.4, 9.6, dCrown) : 0;
    const coastCrown = 1 - smoothstep(185, 320, Math.abs(xCrown));
    const HCrown =
      rawHCrown *
      (0.18 + 0.82 * innerCrown) *
      deepBuildCrown *
      (1.0 - proSoftCrown * proDropAmp) *
      coastCrown;
    const steepCrown = smoothstep(0.1, 0.9, breakCrown) * (0.35 + 0.65 * hollowness);
    const curlCrown =
      smoothstep(0.24, 0.86, breakCrown) *
      (0.18 + 0.82 * hollowness) *
      smoothstep(-98, -64, wzCrown) *
      coastCrown;

    if (curlCrown >= 0.55) {
      const fScaleCrown = kin.frontWidthM * (1.0 - 0.14 * steepCrown);
      const throwDist = curlCrown * (fScaleCrown * 0.78 + HCrown * 0.38);
      // Travel distance of surfer ahead of the crown anchor (positive = shoreward in front of crown)
      const crownTravel = xCrown * dirX + wzCrown * dirZ;
      const crownShift = fScaleCrown * (0.08 + 0.1 * steepCrown);
      const sRel = pointTravel - (crownTravel + crownShift);

      if (throwDist > 1.8 && sRel >= 0.35 && sRel <= throwDist * 1.07) {
        const u = clamp(sRel / throwDist, 0, 1);
        const v = clamp(Math.asin(u) / (Math.PI * 0.55), 0, 1);
        const crownArch =
          curlCrown *
          (Math.min(HCrown, 5.5) * 0.11 + HCrown * 0.025) *
          Math.sin(Math.min(1, v * 1.45) * Math.PI);
        const fall = curlCrown * (HCrown + HCrown * 0.18) * Math.pow(Math.max(0.0001, v), 2.45);
        barrelLipHeightM = HCrown + crownArch - fall;

        // Only the fully-pitched vertical front waterfall wall (`curlCrown >= 0.90`, `sRel ∈ [0.96, 1.07] * throwDist`)
        // knocks the surfer off — NEVER the open arching mouth or the roomy pocket under the high barrel ceiling!
        if (curlCrown >= 0.9 && sRel >= throwDist * 0.96 && sRel <= throwDist * 1.07) {
          barrelLipHitZone = true;
        }
      }
    }
  }

  return {
    height,
    dispX,
    dispZ,
    nx,
    ny,
    nz,
    depth,
    faceSlopeDeg,
    breaking,
    curl,
    foam,
    orbitalVx,
    orbitalVz,
    phaseSpeed,
    crestFactor,
    frontFaceFactor,
    signedDistFromCrest: s0,
    barrelLipHeightM,
    barrelLipHitZone,
    waveIndex,
  };
}

/**
 * Distance & ETA from (x, z) to the next approaching wave crest in the periodic swell train.
 */
export function getNextApproachingWaveInfo(
  x: number,
  z: number,
  time: number,
  swell: SwellConfig,
  bathy: BathymetryConfig,
  proRealism = false,
): { distM: number; etaSec: number; isSetWave: boolean } {
  const depth = getBathymetryDepth(x, z, bathy, proRealism);
  const kin = getHeroWaveKinematics(swell);

  const angleRad = (swell.angleDeg * Math.PI) / 180;
  const dirX = Math.sin(angleRad);
  const dirZ = -Math.cos(angleRad);
  const depthRatio = clamp(depth / 8.0, 0.14, 1.0);
  const cFactor = Math.sqrt(depthRatio);
  const refractLagM = (1.0 - cFactor) * 0.35;

  const travelPhase = time * kin.speedMs;
  const pointTravel = x * dirX + z * dirZ;
  const rawS = pointTravel - (travelPhase - refractLagM);
  // Wrap cleanly into [-2.5, waveSpacingM - 2.5) so once a crest passes >2.5m ahead of you,
  // ETA immediately counts down the exact next swell-period wave approaching from offshore!
  const wrappedS =
    ((((rawS + 2.5) % kin.waveSpacingM) + kin.waveSpacingM) % kin.waveSpacingM) - 2.5;
  const distM = Math.max(0, wrappedS);
  const etaSec = distM / Math.max(1, kin.speedMs);
  return { distM, etaSec, isSetWave: true };
}

export function getNextApproachingWaveDist(
  x: number,
  z: number,
  time: number,
  swell: SwellConfig,
  bathy: BathymetryConfig,
): number {
  return getNextApproachingWaveInfo(x, z, time, swell, bathy).distM;
}
