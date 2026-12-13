import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Texture,
  Vector3,
} from "three/webgpu";
import {
  Fn,
  If,
  PI,
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  length,
  log2,
  max,
  min,
  mix,
  normalize,
  pmremTexture,
  positionGeometry,
  positionWorld,
  pow,
  reflect,
  saturate,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { OceanFFT, FFT_DEFAULTS, type CascadeOutput } from "@threegpu/ocean-fft";
import { makeDetailTexture } from "@threegpu/ocean-material";
import type {
  BathymetryConfig,
  GraphicsQuality,
  OceanPreset,
  SurferSimState,
  SwellConfig,
} from "../sim/types";
import {
  classifyWave,
  getHeroWaveKinematics,
  getHeroWaveState,
} from "../sim/waveField";

interface PresetPalette {
  windSpeed: number;
  swell: number;
  choppiness: number;
  fftDispWeight: number;
  fftNormalGain: number;
  waterColor: string;
  shallowColor: string;
  scatterColor: string;
  foamColor: string;
  subsurface: number;
  detailNoise: number;
  horizon: number;
  zenith: number;
  sunColor: number;
  sunSpecGain: number;
  sunDir: [number, number, number];
}

export const OCEAN_PRESETS: Record<OceanPreset, PresetPalette> = {
  tropical: {
    windSpeed: 8.0,
    swell: 0.25,
    choppiness: 1.15,
    fftDispWeight: 0.14,
    fftNormalGain: 1.85,
    waterColor: "#001f2e",
    shallowColor: "#0b6e75",
    scatterColor: "#059e8c",
    foamColor: "#f7fcff",
    subsurface: 1.75,
    detailNoise: 0.24,
    horizon: 0xaad6eb,
    zenith: 0x1b66b8,
    sunColor: 0xfff7e6,
    sunSpecGain: 3.4,
    sunDir: [0.46, 0.44, 0.77],
  },
  golden: {
    windSpeed: 8.5,
    swell: 0.28,
    choppiness: 1.2,
    fftDispWeight: 0.14,
    fftNormalGain: 1.85,
    waterColor: "#031e30",
    shallowColor: "#0c6c75",
    scatterColor: "#09b898",
    foamColor: "#fff8ee",
    subsurface: 1.9,
    detailNoise: 0.24,
    horizon: 0xcfe0ec,
    zenith: 0x1a4b88,
    sunColor: 0xffd185,
    sunSpecGain: 4.1,
    sunDir: [0.58, 0.28, 0.76],
  },
  glass: {
    windSpeed: 4.5,
    swell: 0.14,
    choppiness: 0.85,
    fftDispWeight: 0.08,
    fftNormalGain: 1.45,
    waterColor: "#011b2b",
    shallowColor: "#0c787a",
    scatterColor: "#06a892",
    foamColor: "#ffffff",
    subsurface: 1.9,
    detailNoise: 0.16,
    horizon: 0xbfe2f5,
    zenith: 0x2569bd,
    sunColor: 0xfff8ed,
    sunSpecGain: 3.6,
    sunDir: [0.38, 0.52, 0.76],
  },
  storm: {
    windSpeed: 18.0,
    swell: 0.55,
    choppiness: 1.65,
    fftDispWeight: 0.28,
    fftNormalGain: 2.25,
    waterColor: "#021118",
    shallowColor: "#14474d",
    scatterColor: "#1e6e66",
    foamColor: "#dce6eb",
    subsurface: 1.35,
    detailNoise: 0.32,
    horizon: 0x6f8391,
    zenith: 0x243442,
    sunColor: 0xdbe6ef,
    sunSpecGain: 1.6,
    sunDir: [0.28, 0.38, 0.88],
  },
};

const SHAPE_TO_INDEX: Record<BathymetryConfig["shape"], number> = {
  "a-frame": 0,
  "right-point": 1,
  "left-reef": 2,
  beachbreak: 3,
};

interface SurfOceanProps {
  swell: SwellConfig;
  bathy: BathymetryConfig;
  graphicsQuality: GraphicsQuality;
  proRealism: boolean;
  /** Calibrated sky PMREM Texture baked by SkyDome for real IBL reflections & horizon haze. */
  envTexture?: Texture | null;
  simPaused?: boolean;
  simTimeRef: React.MutableRefObject<number>;
  simStateRef: React.MutableRefObject<SurferSimState>;
}

// OceanFFT ONLY supports even log2 resolutions (64 or 256 — NEVER 128!).
const QUALITY_SPECS: Record<
  GraphicsQuality,
  {
    fftRes: number;
    cascades: number;
    oceanSegX: number;
    oceanSegZ: number;
    lipSegX: number;
    lipSegV: number;
    lipSlots: number[];
  }
> = {
  low: {
    fftRes: 64,
    cascades: 2,
    oceanSegX: 140,
    oceanSegZ: 140,
    lipSegX: 100,
    lipSegV: 18,
    lipSlots: [-1, 0, 1],
  },
  med: {
    fftRes: 64,
    cascades: 3,
    oceanSegX: 210,
    oceanSegZ: 210,
    lipSegX: 150,
    lipSegV: 24,
    lipSlots: [-1, 0, 1, 2],
  },
  high: {
    fftRes: 256,
    cascades: 3,
    oceanSegX: 300,
    oceanSegZ: 300,
    lipSegX: 220,
    lipSegV: 36,
    lipSlots: [-1, 0, 1, 2],
  },
};

/**
 * Single Unified Seamless Moving-Focus WebGPU Ocean:
 *  - ONE continuous ocean surface mesh stretching all the way to ±780m horizon (ZERO seam or
 *    intersection crease between the flat ocean and the wave trough!)
 *  - Per-vertex wave, bathymetry & tangent-frame evaluation interpolated via TSL varyings
 *    (eliminates 3×–4× per-pixel bathymetry/wave evaluations for a massive GPU speedup!)
 *  - Real baked SkyDome PMREM IBL reflections (roughness-modulated by wind & distance) +
 *    physically grounded GGX sun glitter with water Fresnel (F0 = 0.02) + matching PMREM
 *    atmospheric horizon haze + persistent advected whitewater foam wash!
 */
export function SurfOcean({
  swell,
  bathy,
  graphicsQuality,
  proRealism,
  envTexture = null,
  simPaused = false,
  simTimeRef,
  simStateRef,
}: SurfOceanProps) {
  const gl = useThree((s) => s.gl);
  const [ready, setReady] = useState(false);
  const oceanClockRef = useRef(0);

  const qSpec = QUALITY_SPECS[graphicsQuality];
  const palette = OCEAN_PRESETS[swell.preset];
  const waveClass = useMemo(() => classifyWave(swell, bathy), [swell, bathy]);
  const kin = useMemo(() => getHeroWaveKinematics(swell), [swell]);

  const u = useMemo(
    () => ({
      time: uniform(0),
      heroWaveZ: uniform(58),
      waveTravelPhase: uniform(0),
      waveSpacingM: uniform(63.3),
      waveSpacingZ: uniform(64.7),
      sunDir: uniform(new Vector3(0.46, 0.44, 0.77)),
      deepColor: uniform(new Color("#001f2e")),
      shallowColor: uniform(new Color("#0b6e75")),
      scatterColor: uniform(new Color("#059e8c")),
      foamColor: uniform(new Color("#f7fcff")),
      sssStrength: uniform(1.75),
      detail: uniform(0.24),
      horizon: uniform(new Color(0xaad6eb)),
      zenith: uniform(new Color(0x1b66b8)),
      sunColor: uniform(new Color(0xfff7e6)),
      sunSpecGain: uniform(3.4),
      windNorm: uniform(0.8),
      fftDispWeight: uniform(0.14),
      fftNormalGain: uniform(1.85),
      // Hero wave swell uniforms
      swellHeight: uniform(2.3),
      swellPeriod: uniform(15),
      dirX: uniform(-0.2),
      dirZ: uniform(-0.98),
      cosAngle: uniform(0.98),
      frontWidth: uniform(8.2),
      backWidth: uniform(17.3),
      hollowness: uniform(0.6),
      barrelEnabled: uniform(1),
      // Bathymetry uniforms
      bathyShape: uniform(1),
      bathySlope: uniform(0.062),
      barDepth: uniform(1.15),
      barFocus: uniform(0.55),
      proRealism: uniform(0),
    }),
    [],
  );

  const detailTex = useMemo(() => makeDetailTexture(512, 3), []);
  useEffect(() => () => detailTex.dispose(), [detailTex]);

  // Wind / surface texture scale: 0 = Perfect Glassy, 100 = Textured max ceiling!
  const windVal = Math.max(0, Math.min(100, swell.wind ?? 80));
  const windBucket = Math.round(windVal / 10) * 10;
  const windNormSpec = windBucket / 100;

  // Scalable ThreeGPU OceanFFT (64x64 2-cascade Low -> 64x64 3-cascade Med -> 256x256 3-cascade High)
  const ocean = useMemo(
    () =>
      new OceanFFT(gl, {
        ...FFT_DEFAULTS,
        resolution: qSpec.fftRes,
        cascadeCount: qSpec.cascades,
        windSpeed: Math.max(1.5, palette.windSpeed * (0.22 + 0.78 * windNormSpec)),
        windDirection: 180 + swell.angleDeg,
        fetch: 480,
        depth: 120,
        swell: palette.swell,
        swellDirection: 180 + swell.angleDeg,
        directionality: 0.75,
        amplitude: 0.65,
        choppiness: palette.choppiness * (0.28 + 0.72 * windNormSpec),
        foamDecay: 0.08,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gl, qSpec.fftRes, qSpec.cascades],
  );

  // CRITICAL Cold-Start WebGPU Deadlock Fix:
  // NEVER call ocean.dispose() synchronously while ocean.initSpectrum() is still pending —
  // defer disposal until initSpectrum settles so toggling Shaping Room on cold start never
  // deadlocks the WebGPU device/swapchain at 300×150!
  const spectrumInit = useRef(false);
  useEffect(() => {
    let active = true;
    let initDone = false;
    let disposed = false;
    spectrumInit.current = false;
    setReady(false);

    const safeDispose = () => {
      if (disposed) return;
      disposed = true;
      ocean.dispose();
    };

    ocean
      .initSpectrum()
      .then(() => {
        initDone = true;
        if (active) {
          setReady(true);
        } else {
          safeDispose();
        }
      })
      .catch(() => {
        initDone = true;
        if (!active) safeDispose();
      });

    return () => {
      active = false;
      if (initDone) {
        safeDispose();
      }
    };
  }, [ocean]);

  useEffect(() => {
    if (!ready) return;
    if (!spectrumInit.current) {
      spectrumInit.current = true;
      return;
    }
    ocean.updateSpectrum({
      windSpeed: Math.max(1.5, palette.windSpeed * (0.22 + 0.78 * windNormSpec)),
      windDirection: 180 + swell.angleDeg,
      fetch: 480,
      depth: 120,
      swell: palette.swell,
      swellDirection: 180 + swell.angleDeg,
      directionality: 0.75,
      amplitude: 0.65,
      choppiness: palette.choppiness * (0.28 + 0.72 * windNormSpec),
      foamDecay: 0.08,
    });
  }, [ready, ocean, palette, swell.angleDeg, windNormSpec]);

  // Track latest live PMREM texture without forcing shader recompilation on preset switches
  const latestEnvRef = useRef<Texture | null>(envTexture);
  latestEnvRef.current = envTexture;
  const hasEnv = Boolean(envTexture);

  // Unified WebGPU TSL Ocean Bowl + Dedicated High-Res Parabolic Pitching Barrel Lip Curtain!
  const { oceanMat, lipMat, pmremNodes } = useMemo(() => {
    const cascades: CascadeOutput[] = ocean.cascadeOutputs;
    const scales = cascades.map((c) => c.lengthScale);
    const seedEnv = latestEnvRef.current;
    const envSamplers: Array<ReturnType<typeof pmremTexture>> = [];

    const sampleSkyEnv = (dirNode: any, roughNode: any) => {
      if (seedEnv) {
        const node = pmremTexture(seedEnv, dirNode, roughNode);
        envSamplers.push(node);
        return node;
      }
      // Calibrated analytic fallback when rendered standalone without SkyDome
      const tGrad = smoothstep(float(-0.04), float(0.42), dirNode.y);
      const grad = mix(u.horizon, u.zenith, tGrad);
      const sd = max(dot(dirNode, u.sunDir), float(0.0001));
      const halo = pow(sd, float(7.0)).mul(u.sunColor).mul(0.28);
      return grad.add(halo);
    };

    // Physically grounded Trowbridge-Reitz GGX sun specular lobe with exact water F0 = 0.02.
    // Roughness rises with swell.wind (0% = crisp glassy mirror sun, 100% = broad sparkling path)
    // AND rises gently with camera distance to eliminate distant sparkle aliasing!
    const computeGGXSun = (N: any, V: any, camDist: any) => {
      const L = u.sunDir;
      const H = normalize(L.add(V));
      const NdotH = max(dot(N, H), float(0.0));
      const NdotL = max(dot(N, L), float(0.0));
      const NdotV = max(dot(N, V), float(0.001));
      const VdotH = max(dot(V, H), float(0.0));

      const baseRough = mix(float(0.032), float(0.145), u.windNorm);
      const distAntiAlias = smoothstep(float(38.0), float(420.0), camDist).mul(0.14);
      const rough = clamp(baseRough.add(distAntiAlias), float(0.028), float(0.36));

      const alpha = rough.mul(rough);
      const alpha2 = max(alpha.mul(alpha), float(1e-6));
      const denomBase = NdotH.mul(NdotH).mul(alpha2.sub(1.0)).add(1.0);
      const D = alpha2.div(max(PI.mul(denomBase).mul(denomBase), float(1e-6)));

      // Height-correlated Smith-GGX visibility term
      const oneMinusA2 = float(1.0).sub(alpha2);
      const ggxV = NdotL.mul(sqrt(NdotV.mul(NdotV).mul(oneMinusA2).add(alpha2)));
      const ggxL = NdotV.mul(sqrt(NdotL.mul(NdotL).mul(oneMinusA2).add(alpha2)));
      const vis = float(0.5).div(max(ggxV.add(ggxL), float(0.001)));

      // Schlick Fresnel with dielectric air-water F0 = 0.02
      const F = float(0.02).add(
        float(0.98).mul(pow(max(float(0.0001), float(1.0).sub(VdotH)), float(5.0))),
      );

      const rawSpec = D.mul(vis).mul(F).mul(NdotL).mul(u.sunSpecGain);
      // Soft cap keeps glints vivid for AgX + High-tier bloom without sub-pixel fireflies
      const cappedSpec = min(rawSpec, float(12.0));
      return u.sunColor.mul(cappedSpec);
    };

    const computeDepth = (xNode: any, zNode: any) => {
      const distFromShore = max(float(0), zNode.add(112));
      const baseDepth = distFromShore.mul(float(0.068).add(u.bathySlope.mul(0.52)));

      const barHalfWidthX = float(76)
        .sub(u.barFocus.mul(18))
        .mul(float(1.0).sub(u.proRealism.mul(0.14)));
      const barHalfWidthZ = clamp(float(28).sub(u.bathySlope.mul(38)), float(18), float(30)).mul(
        float(1.0).sub(u.proRealism.mul(0.2)),
      );

      // 0: A-Frame
      const zBar0 = float(24).sub(abs(xNode).mul(float(0.58).add(u.barFocus.mul(0.24))));
      const dx0 = xNode.div(barHalfWidthX.mul(1.9));
      const dz0 = zNode.sub(zBar0).div(barHalfWidthZ.mul(1.25));
      const inf0 = exp(dx0.mul(dx0).mul(0.32).add(dz0.mul(dz0)).negate());

      // 1: Right Point (~38-42° makeable peeling reef, broad seamless shoulder!)
      const zBar1 = float(32).sub(xNode.add(100).mul(float(0.6).add(u.barFocus.mul(0.26))));
      const dz1 = zNode.sub(zBar1).div(barHalfWidthZ.mul(1.3));
      const xMask1 = float(1)
        .sub(smoothstep(float(110), float(185), xNode))
        .mul(smoothstep(float(-165), float(-108), xNode));
      const inf1 = exp(dz1.mul(dz1).negate()).mul(float(0.2).add(xMask1.mul(0.8)));

      // 2: Left Reef (mirror ~38-42° makeable peeling reef, broad seamless shoulder!)
      const zBar2 = float(32).add(xNode.sub(100).mul(float(0.6).add(u.barFocus.mul(0.26))));
      const dz2 = zNode.sub(zBar2).div(barHalfWidthZ.mul(1.3));
      const xMask2 = smoothstep(float(-185), float(-110), xNode).mul(
        float(1).sub(smoothstep(float(108), float(165), xNode)),
      );
      const inf2 = exp(dz2.mul(dz2).negate()).mul(float(0.2).add(xMask2.mul(0.8)));

      // 3: Beachbreak
      const zBar3 = float(6).add(cos(xNode.mul(0.065)).mul(float(6.5).mul(u.barFocus)));
      const dz3 = zNode.sub(zBar3).div(barHalfWidthZ);
      const inf3 = exp(dz3.mul(dz3).negate()).mul(0.95);

      const is1 = step(float(0.5), u.bathyShape).mul(step(u.bathyShape, float(1.5)));
      const is2 = step(float(1.5), u.bathyShape).mul(step(u.bathyShape, float(2.5)));
      const is3 = step(float(2.5), u.bathyShape);
      const is0 = float(1).sub(is1).sub(is2).sub(is3);

      const zBar = zBar0.mul(is0).add(zBar1.mul(is1)).add(zBar2.mul(is2)).add(zBar3.mul(is3));
      const ridgeInf = inf0.mul(is0).add(inf1.mul(is1)).add(inf2.mul(is2)).add(inf3.mul(is3));

      const offshoreFade = float(1).sub(smoothstep(float(38), float(92), zNode));
      const shoreFade = smoothstep(float(-108), float(-86), zNode);
      const weight = clamp(ridgeInf.mul(offshoreFade).mul(shoreFade), float(0), float(0.94));

      const targetDepth = max(
        float(0.35),
        u.barDepth.add(max(float(0), zNode.sub(zBar)).mul(u.bathySlope).mul(0.35)),
      );
      const blended = mix(baseDepth, targetDepth, weight);
      return clamp(blended, float(0.12), float(22));
    };

    // Smooth C² Periodic Swell-Train Wave Field (1-to-1 mathematically synced with waveField.ts!)
    const evaluateHeroWave = (xNode: any, zNode: any) => {
      const depth = computeDepth(xNode, zNode);
      const depthRatio = clamp(depth.div(8.0), float(0.14), float(1.0));
      const cFactor = sqrt(depthRatio);
      const refractLagM = float(1.0).sub(cFactor).mul(0.35);

      const pointTravel = xNode.mul(u.dirX).add(zNode.mul(u.dirZ));
      const rawS = pointTravel.sub(u.waveTravelPhase.sub(refractLagM));
      const nearestIdx = floor(rawS.div(u.waveSpacingM).add(0.5));
      const s = rawS.sub(nearestIdx.mul(u.waveSpacingM));
      const halfSpace = u.waveSpacingM.mul(0.5);
      // C² cell window fades height & displacement cleanly to 0 at ±waveSpacingM/2 (zero wrap seam!)
      const cellWindow = float(1.0).sub(smoothstep(halfSpace.mul(0.68), halfSpace, abs(s)));

      const periodFactor = float(1.0).add(
        clamp(u.swellPeriod.sub(8).mul(0.028), float(-0.06), float(0.34)),
      );
      const bigSwellNorm = smoothstep(float(3.0), float(9.2), u.swellHeight);
      const shoalExp = float(0.16).sub(bigSwellNorm.mul(0.07));
      const shoalMax = float(1.36).sub(bigSwellNorm.mul(0.18));
      const shoalAmp = clamp(
        pow(float(6.8).div(max(float(0.75), depth)), shoalExp),
        float(0.94),
        shoalMax,
      );
      const rawH = u.swellHeight.mul(1.14).mul(shoalAmp).mul(periodFactor);

      const breakRatio = rawH.div(max(float(0.5), depth));
      const breaking = smoothstep(float(0.65), float(1.45), breakRatio);

      // Smooth shoreline fade + gradual deep-ocean build-up + Pro Mode realistic soft outer shoulders!
      const innerDecay = smoothstep(float(-110), float(-82), zNode);
      const deepBuild = float(0.22).add(
        float(0.78).mul(float(1.0).sub(smoothstep(float(42), float(220), zNode))),
      );
      const proShoulderSoft = smoothstep(float(2.4), float(9.6), depth).mul(u.proRealism);
      const proDropAmp = float(0.34).sub(bigSwellNorm.mul(0.19));
      const proHeightMult = float(1.0).sub(proShoulderSoft.mul(proDropAmp));
      const coastFade = float(1).sub(smoothstep(float(185), float(320), abs(xNode)));
      const H = rawH
        .mul(float(0.18).add(innerDecay.mul(0.82)))
        .mul(deepBuild)
        .mul(proHeightMult)
        .mul(coastFade);

      // Hollow Barrel progression driven by bathymetry shoaling + Iribarren hollowness:
      const steepGain = smoothstep(float(0.1), float(0.9), breaking).mul(
        float(0.35).add(u.hollowness.mul(0.65)),
      );
      const barrelFade = smoothstep(float(-98), float(-64), zNode);
      const curl = smoothstep(float(0.24), float(0.86), breaking)
        .mul(float(0.18).add(u.hollowness.mul(0.82)))
        .mul(barrelFade)
        .mul(coastFade)
        .mul(u.barrelEnabled);

      const frontScale = u.frontWidth
        .mul(float(1.0).sub(steepGain.mul(0.14)))
        .mul(float(1.0).add(proShoulderSoft.mul(0.52)));
      const backScale = u.backWidth.mul(1.08);

      const sideBlend = smoothstep(float(-5.2), float(5.2), s);
      const wScale = mix(backScale, frontScale, sideBlend);
      const uBell = s.div(wScale);
      const crestBell = exp(uBell.mul(uBell).mul(-1.38));

      const troughMask = smoothstep(float(0), frontScale.mul(0.72), s);
      const troughU = s.sub(frontScale.mul(1.16)).div(frontScale.mul(0.82));
      const troughAmp = float(0.18).mul(float(0.5).add(steepGain.mul(0.5)));
      const troughDip = troughAmp.mul(troughMask).mul(exp(troughU.mul(troughU).negate()));

      // Continuous Flush Wave Wall (1-to-1 with waveField.ts)
      const archU = s.sub(0.15).div(frontScale.mul(0.45));
      const lipBand = exp(archU.mul(archU).negate());
      const lipForward = frontScale
        .mul(crestBell.mul(0.08).add(steepGain.mul(lipBand).mul(0.1)))
        .mul(cellWindow);

      const height = H.mul(crestBell.sub(troughDip)).mul(cellWindow);

      const dispX = u.dirX.mul(lipForward);
      const dispZ = u.dirZ.mul(lipForward);

      // Subtle backlit wall translucency on upper thin face
      const curtainU = s.sub(0.6).div(2.0);
      const lipCurtain = exp(curtainU.mul(curtainU).negate()).mul(curl).mul(cellWindow);

      // ── Rich Multi-Zone Whitewater & Persistent Trailing Foam Wash ──
      // 1. Barrel foam ball & turbulent frothy impact boil where the pitching lip hits the trough
      const throwRef = curl.mul(frontScale.mul(0.78).add(H.mul(0.38)));
      const impactCenter = float(-0.35).add(throwRef.mul(0.96));
      const impactU = s.sub(impactCenter).div(2.1);
      const impactFoam = exp(impactU.mul(impactU).negate())
        .mul(smoothstep(float(0.15), float(0.62), curl))
        .mul(cellWindow)
        .mul(0.96);

      // 2. Forward surge bore just ahead of the barrel foam ball
      const boreDist = max(float(0.0), s.sub(impactCenter));
      const boreGate = smoothstep(impactCenter.sub(0.4), impactCenter.add(0.9), s);
      const boreWash = boreGate
        .mul(exp(boreDist.mul(-0.34)))
        .mul(smoothstep(float(0.28), float(0.82), curl))
        .mul(cellWindow)
        .mul(0.55);

      // 3. Spilling/crumbling crest whitewater (active on both barrel peaks & soft-glassy breakers)
      const crestCapU = s.add(0.35).div(1.75);
      const crestCapFoam = exp(crestCapU.mul(crestCapU).negate())
        .mul(smoothstep(float(0.38), float(0.92), breaking))
        .mul(coastFade)
        .mul(cellWindow)
        .mul(0.68);

      // 4. Shallow shoreline swash foam
      const shoreFoam = float(1).sub(smoothstep(float(0.18), float(0.72), depth)).mul(0.58);
      const surfFoam = clamp(
        shoreFoam.add(impactFoam).add(boreWash).add(crestCapFoam),
        float(0),
        float(1),
      );

      // 5. Persistent lacy trailing whitewater wake stretching behind breaking crests (s < 0)
      const behindMask = smoothstep(float(0.9), float(-1.6), s);
      const behindDecay = exp(max(float(0.0), s.negate().sub(1.2)).mul(-0.072));
      const trailStrength = smoothstep(float(0.22), float(0.84), breaking)
        .mul(coastFade)
        .mul(cellWindow);
      const trailFoam = clamp(
        behindMask.mul(behindDecay).mul(trailStrength).mul(0.88),
        float(0),
        float(1),
      );

      return {
        height,
        dispX,
        dispZ,
        depth,
        breaking,
        curl,
        crestCore: crestBell,
        lipBand,
        lipCurtain,
        s,
        H,
        frontScale,
        surfFoam,
        trailFoam,
      };
    };

    const sampleFFTSlopes = (xzNode: any) => {
      const d = vec4(0).toVar();
      cascades.forEach((c, i) => {
        d.addAssign(texture(c.derivatives, xzNode.div(scales[i])));
      });
      const sx = d.x.div(float(1).add(d.z));
      const sz = d.y.div(float(1).add(d.w));
      return vec2(sx as any, sz as any);
    };

    // ── Layer 1: Unified Seamless Ocean Surface Material ──
    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;

    // Inter-stage varyings: compute expensive wave + bathymetry + tangent frame ONCE per vertex!
    const vBaseN = varyingProperty("vec3", "vOceanBaseN");
    const vT = varyingProperty("vec3", "vOceanT");
    const vB = varyingProperty("vec3", "vOceanB");
    const vWaveA = varyingProperty("vec4", "vOceanWaveA"); // (depth, curl, trailFoam, surfFoam)
    const vWaveB = varyingProperty("vec4", "vOceanWaveB"); // (lipBand, lipCurtain, crestCore, s)
    const vWaveC = varyingProperty("vec4", "vOceanWaveC"); // (wx, wz, height, frontScale)

    const localX = positionGeometry.x;
    const localOffsetZ = positionGeometry.y;

    const getWorldZ = () => {
      const angleTiltZ = clamp(localX, float(-220), float(220))
        .mul(u.dirX)
        .div(max(float(0.5), u.cosAngle));
      return u.heroWaveZ.add(localOffsetZ).add(angleTiltZ);
    };

    mat.positionNode = Fn(() => {
      const wx = localX;
      const wz = getWorldZ();
      const w = evaluateHeroWave(wx, wz);

      // Exact displaced 3D surface tangent frame computed per-vertex (20× faster than per-pixel!)
      const epsX = float(0.24);
      const epsZ = float(0.14);
      const wPx = evaluateHeroWave(wx.add(epsX), wz);
      const wPz = evaluateHeroWave(wx, wz.add(epsZ));

      const dX = vec3(
        epsX.add(wPx.dispX.sub(w.dispX)) as any,
        wPx.height.sub(w.height) as any,
        wPx.dispZ.sub(w.dispZ) as any,
      );
      const dZ = vec3(
        wPz.dispX.sub(w.dispX) as any,
        wPz.height.sub(w.height) as any,
        epsZ.add(wPz.dispZ.sub(w.dispZ)) as any,
      );

      const T = normalize(dX);
      const B = normalize(dZ);
      const rawN = vec3(
        dZ.y.mul(dX.z).sub(dZ.z.mul(dX.y)) as any,
        dZ.z.mul(dX.x).sub(dZ.x.mul(dX.z)) as any,
        dZ.x.mul(dX.y).sub(dZ.y.mul(dX.x)) as any,
      );

      vT.assign(T);
      vB.assign(B);
      vBaseN.assign(normalize(rawN));
      vWaveA.assign(vec4(w.depth, w.curl, w.trailFoam, w.surfFoam));
      vWaveB.assign(vec4(w.lipBand, w.lipCurtain, w.crestCore, w.s));
      vWaveC.assign(vec4(wx, wz, w.height, w.frontScale));

      const fftDisp = vec3(0).toVar();
      cascades.forEach((c, i) => {
        fftDisp.addAssign(
          texture(c.displacement, vec2(wx, wz).div(scales[i])).level(float(0)).xyz,
        );
      });
      const fftFade = smoothstep(float(-108), float(-42), wz).mul(u.fftDispWeight);

      const finalX = wx.add(w.dispX).add(fftDisp.x.mul(fftFade));
      const finalY = w.height.add(fftDisp.y.mul(fftFade));
      const finalZ = wz.add(w.dispZ).add(fftDisp.z.mul(fftFade));

      return vec3(finalX as any, finalY as any, finalZ as any);
    })();

    mat.colorNode = Fn(() => {
      const t = u.time;

      // Read interpolated per-vertex wave fields & re-normalize tangent frame
      const baseN = normalize(vBaseN);
      const T = normalize(vT);
      const B = normalize(vB);

      const wDepth = vWaveA.x;
      const wCurl = vWaveA.y;
      const wTrailFoam = vWaveA.z;
      const wSurfFoam = vWaveA.w;

      const wLipBand = vWaveB.x;
      const wLipCurtain = vWaveB.y;
      const wCrestCore = vWaveB.z;
      const wS = vWaveB.w;

      const wx = vWaveC.x;
      const wz = vWaveC.y;
      const wHeight = vWaveC.z;
      const wFrontScale = vWaveC.w;

      const viewVec = cameraPosition.sub(positionWorld);
      const camDist = length(viewVec);
      const V = viewVec.div(max(camDist, float(0.0001)));

      // Continuous non-stretching arc UV around the barrel roof, pitching lip & concave wall
      const faceTexUV = vec2(wx, wz.add(wHeight.mul(0.55)));
      const fftNormalFade = smoothstep(float(-108), float(-42), wz).mul(u.fftNormalGain);
      const fftSlopes = sampleFFTSlopes(faceTexUV).mul(fftNormalFade);

      const det1 = texture(
        detailTex,
        faceTexUV.mul(0.065).add(vec2(t.mul(0.015), t.mul(-0.025))),
      )
        .xy.sub(0.5)
        .mul(2);
      const det2 = texture(
        detailTex,
        faceTexUV.mul(0.21).add(vec2(t.mul(-0.028), t.mul(0.032))),
      )
        .xy.sub(0.5)
        .mul(2);

      // Guarded upward-drawing liquid glass striations (skipped on flat open ocean!)
      const drawWeight = wCrestCore.mul(0.45).add(wLipCurtain.mul(0.65));
      const drawStriation = vec2(0.0).toVar();
      If(drawWeight.greaterThan(float(0.02)), () => {
        const striationLod = clamp(log2(max(float(1.0), camDist.mul(0.05))), float(0.0), float(5.0));
        drawStriation.assign(
          texture(
            detailTex,
            vec2(faceTexUV.x.mul(0.16), faceTexUV.y.mul(0.055).sub(t.mul(0.095))),
          )
            .level(striationLod)
            .xy.sub(0.5)
            .mul(2),
        );
      });

      const rippleU = fftSlopes.x
        .negate()
        .add(det1.x.mul(u.detail))
        .add(det2.x.mul(u.detail).mul(0.65))
        .add(drawStriation.x.mul(u.detail).mul(drawWeight));
      const rippleV = fftSlopes.y
        .negate()
        .add(det1.y.mul(u.detail))
        .add(det2.y.mul(u.detail).mul(0.65))
        .add(drawStriation.y.mul(u.detail).mul(drawWeight));

      const N = normalize(
        baseN.add(T.mul(rippleU as any)).add(B.mul(rippleV as any)),
      );

      // Physical water Schlick Fresnel (F0 = 0.02) + Real Baked Sky PMREM IBL reflection!
      const ndv = max(dot(N, V), float(0.0));
      const fresnel = float(0.02).add(
        float(0.98).mul(pow(max(float(0.0001), float(1.0).sub(ndv)), float(5.0))),
      );
      const R = reflect(V.negate(), N);
      const reflDir = normalize(vec3(R.x, max(abs(R.y), float(0.02)), R.z));
      const envRough = clamp(
        mix(float(0.025), float(0.16), u.windNorm).add(
          smoothstep(float(35.0), float(380.0), camDist).mul(0.18),
        ),
        float(0.02),
        float(0.45),
      );
      const skyRef = sampleSkyEnv(reflDir, envRough);
      const waterBounceRef = mix(u.shallowColor, u.scatterColor, float(0.55) as any).mul(1.15);
      // Downward-facing barrel underside reflects shimmering emerald water below instead of sky
      const skyVis = smoothstep(float(-0.28), float(0.24), N.y);
      const reflection = mix(waterBounceRef, skyRef, skyVis as any);

      // Shallow sandbar translucency + sandy beach tint right near shore
      const shallowFactor = float(1).sub(smoothstep(float(0.55), float(6.0), wDepth));
      const sandTint = vec3(0.72, 0.68, 0.52);
      const ultraShallow = float(1).sub(smoothstep(float(0.18), float(1.1), wDepth));
      const baseWater = mix(u.deepColor, u.shallowColor, shallowFactor.mul(0.84) as any);
      const depthCol = mix(baseWater, sandTint, ultraShallow.mul(0.42) as any);

      // Physical backlit emerald-turquoise SSS glowing through thin arching walls & lips
      const Hvec = normalize(N.negate().add(u.sunDir));
      const backLight = pow(max(float(0.0001), saturate(dot(V, Hvec.negate()))), float(3.0));
      const normalSparkle = float(0.75).add(saturate(dot(N, u.sunDir)).mul(0.5));
      const thinWall = saturate(positionWorld.y.mul(0.35).add(0.18)).mul(
        float(0.32).add(wLipBand.mul(0.55)).add(wLipCurtain.mul(1.15)),
      );
      const sssAmount = clamp(
        backLight
          .mul(0.72)
          .add(thinWall.mul(0.32))
          .add(wLipCurtain.mul(0.42))
          .mul(u.sssStrength)
          .mul(normalSparkle)
          .mul(0.38),
        float(0),
        float(0.74),
      );
      const bodyLit = mix(depthCol, u.scatterColor, sssAmount as any);

      // Deep dramatic cavern shadow inside the concave barrel bowl underneath the overhanging roof
      const pocketU = wS.sub(wFrontScale.mul(0.38)).div(max(wFrontScale.mul(0.34), float(0.1)));
      const barrelShade = exp(pocketU.mul(pocketU).negate())
        .mul(smoothstep(float(0.18), float(0.75), wCurl))
        .mul(0.52);
      const bodyFinal = bodyLit.mul(float(1.0).sub(barrelShade));

      // Reduce bright sky Fresnel reflection inside the shadowed barrel interior
      const skyRefMask = max(float(0.18), float(1.0).sub(barrelShade.mul(1.15)));
      const waterBase = mix(
        bodyFinal,
        reflection,
        fresnel.mul(0.88).mul(skyRefMask) as any,
      );

      // Physically grounded GGX Sun Glitter Specular (attenuated inside barrel shade)
      const ggxSun = computeGGXSun(N, V, camDist).mul(skyVis).mul(skyRefMask);

      // Guarded multi-scale lacy whitewater + persistent advected trailing foam wash!
      // Skips all 3 detailTex foam lookups across deep unbroken ocean pixels!
      const foamSeed = max(wSurfFoam, wTrailFoam);
      const foamCov = float(0.0).toVar();
      const foamBubbles = float(0.0).toVar();

      If(foamSeed.greaterThan(float(0.015)), () => {
        const foamLod = clamp(log2(max(float(1.0), camDist.mul(0.07))), float(0.0), float(5.5));
        // Advect foam along wave propagation direction (dirX, dirZ) + subtle peel swirl
        const advectA = vec2(u.dirX.mul(t).mul(-0.085), u.dirZ.mul(t).mul(-0.085));
        const advectB = vec2(
          u.dirX.mul(-0.05).sub(u.dirZ.mul(0.035)).mul(t),
          u.dirZ.mul(-0.05).add(u.dirX.mul(0.035)).mul(t),
        );

        const f1 = texture(detailTex, faceTexUV.mul(0.22).add(advectA)).level(foamLod).b;
        const f2 = texture(detailTex, faceTexUV.mul(0.78).add(advectB)).level(foamLod).a;
        const f3 = texture(
          detailTex,
          vec2(faceTexUV.x.mul(1.65), faceTexUV.y.mul(2.15)).add(advectA.mul(1.6)),
        )
          .level(foamLod)
          .b;

        const foamLace = saturate(f1.mul(0.48).add(f2.mul(0.44)).add(f3.mul(0.36)));
        foamBubbles.assign(smoothstep(float(0.22), float(0.84), foamLace));

        // Dense frothy impact/crest/swash whitewater
        const denseCov = smoothstep(
          float(0.32),
          float(0.72),
          wSurfFoam.mul(float(0.4).add(foamLace.mul(1.02))),
        );
        // Cobweb-lacy persistent trailing whitewater veins behind breaking crests
        const veinPattern = smoothstep(float(0.32), float(0.86), f1.mul(0.55).add(f2.mul(0.6)));
        const trailCov = smoothstep(
          float(0.28),
          float(0.78),
          wTrailFoam.mul(float(0.22).add(veinPattern.mul(1.12))),
        ).mul(0.86);

        foamCov.assign(max(denseCov, trailCov));
      });

      const waterWithSun = waterBase.add(ggxSun.mul(float(1.0).sub(foamCov.mul(0.85))));

      // High-albedo sunlit white foam with soft cool sky-blue shadow tint (never flat gray!)
      const sunHit = saturate(dot(N, u.sunDir));
      const foamShadowCol = vec3(0.74, 0.86, 0.94);
      const foamBright = mix(
        foamShadowCol,
        u.foamColor.mul(1.06),
        smoothstep(float(0.05), float(0.75), sunHit) as any,
      );
      const foamCol = foamBright.mul(float(0.88).add(foamBubbles.mul(0.18)));
      const surfaceCol = mix(waterWithSun, foamCol, foamCov as any);

      // Atmospheric Horizon Distance Haze: melts distant water seamlessly into the actual sky horizon!
      const horizDist = length(positionWorld.xz.sub(cameraPosition.xz));
      const hazeFactor = clamp(
        smoothstep(float(115.0), float(730.0), horizDist).mul(0.95),
        float(0.0),
        float(0.96),
      );
      const horizDir = normalize(vec3(V.x.negate(), float(0.035), V.z.negate()));
      const horizonCol = sampleSkyEnv(horizDir, float(0.28));

      return mix(surfaceCol, horizonCol, hazeFactor as any);
    })();

    // ── Layer 2: Multi-Wave High-Resolution Parabolic Pitching Barrel Lip Curtains ──
    // Renders 3-4 simultaneous wave curtains (slot ∈ lipSlots packed in positionGeometry.z) in ONE draw call!
    const evalCurtainPoint = (xNode: any, vNode: any, slotNode: any) => {
      const cosSafe = max(float(0.5), u.cosAngle);
      const waveBaseZ = u.heroWaveZ.add(slotNode.mul(u.waveSpacingZ));
      // 2-iteration exact refracted crest line anchor at s0 = -0.35 (matches waveField.ts 1-to-1!)
      const wz0 = waveBaseZ.add(xNode.mul(u.dirX).div(cosSafe));
      const d0 = computeDepth(xNode, wz0);
      const lag1 = float(1.0)
        .sub(sqrt(clamp(d0.div(8.0), float(0.14), float(1.0))))
        .mul(0.35);
      const wz1 = waveBaseZ.add(xNode.mul(u.dirX).add(lag1).add(0.35).div(cosSafe));
      const d1 = computeDepth(xNode, wz1);
      const lag2 = float(1.0)
        .sub(sqrt(clamp(d1.div(8.0), float(0.14), float(1.0))))
        .mul(0.35);
      const wzCrown = waveBaseZ.add(xNode.mul(u.dirX).add(lag2).add(0.35).div(cosSafe));

      const base = evaluateHeroWave(xNode, wzCrown);
      const c = base.curl;
      const vClamped = clamp(vNode, float(0.0), float(1.0));
      const vSafe = max(float(0.0001), vClamped);

      // Wide, roomy Pipeline O-ring barrel arch!
      const throwDist = c.mul(base.frontScale.mul(0.78).add(base.H.mul(0.38)));
      const fwd = throwDist.mul(sin(vClamped.mul(Math.PI * 0.55)));
      const crownArch = c
        .mul(min(base.H, float(5.5)).mul(0.11).add(base.H.mul(0.025)))
        .mul(sin(min(float(1.0), vClamped.mul(1.45)).mul(Math.PI)));
      const fall = c.mul(base.height.add(base.H.mul(0.18))).mul(pow(vSafe, float(2.45)));

      // Tuck 22cm cleanly below ocean crown where curl is zero (open glassy shoulders)
      const hideDrop = float(1.0).sub(smoothstep(float(0.08), float(0.22), c)).mul(0.22);

      const posX = xNode.add(base.dispX).add(u.dirX.mul(fwd));
      const posY = base.height.add(crownArch).sub(fall).sub(hideDrop);
      const posZ = wzCrown.add(base.dispZ).add(u.dirZ.mul(fwd));

      return { posX, posY, posZ, base, c, vClamped, wzCrown, throwDist };
    };

    const lipMat = new MeshBasicNodeMaterial();
    lipMat.side = DoubleSide;
    lipMat.transparent = true;
    // Translucent crystal-clear barrel glass so you can ALWAYS see the surfer carving inside the tube!
    lipMat.depthWrite = false;

    // Per-vertex curtain varyings (eliminates 4× per-pixel evalCurtainPoint = 12× computeDepth/px!)
    const vLipOutN = varyingProperty("vec3", "vLipOutN");
    const vLipT = varyingProperty("vec3", "vLipT");
    const vLipB = varyingProperty("vec3", "vLipB");
    const vLipA = varyingProperty("vec4", "vLipA"); // (wx, wzCrown, vClamped, curl)
    const vLipBData = varyingProperty("vec4", "vLipBData"); // (depth, throwDist, 0, 0)

    lipMat.positionNode = Fn(() => {
      const wx = positionGeometry.x;
      const v = positionGeometry.y;
      const slot = positionGeometry.z;

      const lp = evalCurtainPoint(wx, v, slot);
      const lpX = evalCurtainPoint(wx.add(0.25), v, slot);
      const lpV = evalCurtainPoint(wx, v.add(0.025), slot);

      const dX = vec3(
        lpX.posX.sub(lp.posX) as any,
        lpX.posY.sub(lp.posY) as any,
        lpX.posZ.sub(lp.posZ) as any,
      );
      const dV = vec3(
        lpV.posX.sub(lp.posX) as any,
        lpV.posY.sub(lp.posY) as any,
        lpV.posZ.sub(lp.posZ) as any,
      );
      const rawN = vec3(
        dX.y.mul(dV.z).sub(dX.z.mul(dV.y)) as any,
        dX.z.mul(dV.x).sub(dX.x.mul(dV.z)) as any,
        dX.x.mul(dV.y).sub(dX.y.mul(dV.x)) as any,
      );

      vLipT.assign(normalize(dX));
      vLipB.assign(normalize(dV));
      vLipOutN.assign(normalize(rawN));
      vLipA.assign(vec4(wx, lp.wzCrown, lp.vClamped, lp.c));
      vLipBData.assign(vec4(lp.base.depth, lp.throwDist, float(0.0), float(0.0)));

      return vec3(lp.posX as any, lp.posY as any, lp.posZ as any);
    })();

    lipMat.colorNode = Fn(() => {
      const t = u.time;
      const T = normalize(vLipT);
      const B = normalize(vLipB);
      const outN = normalize(vLipOutN);

      const wx = vLipA.x;
      const wzCrown = vLipA.y;
      const vClamped = vLipA.z;
      const wDepth = vLipBData.x;
      const throwDist = vLipBData.y;

      const viewVec = cameraPosition.sub(positionWorld);
      const camDist = length(viewVec);
      const V = viewVec.div(max(camDist, float(0.0001)));

      // Flip normal cleanly toward the camera on the underside barrel ceiling (DoubleSide)
      const isUnderside = dot(outN, V).lessThan(float(0));
      const baseN = isUnderside.select(outN.negate(), outN);

      // Matching 3-cascade OceanFFT liquid ripples + fast downward-pitching liquid striations
      const uvArc = vec2(wx, wzCrown.sub(vClamped.mul(7.0)));
      const fftSlopes = sampleFFTSlopes(uvArc).mul(u.fftNormalGain.mul(0.85));
      const drawTex = texture(
        detailTex,
        vec2(wx.mul(0.2), vClamped.mul(1.8).sub(t.mul(0.45))),
      )
        .xy.sub(0.5)
        .mul(2);

      const N = normalize(
        baseN
          .add(T.mul(fftSlopes.x.negate().add(drawTex.x.mul(u.detail).mul(0.7)) as any))
          .add(B.mul(fftSlopes.y.negate().add(drawTex.y.mul(u.detail).mul(0.85)) as any)),
      );

      const ndv = max(dot(N, V), float(0.0));
      const fresnel = float(0.02).add(
        float(0.98).mul(pow(max(float(0.0001), float(1.0).sub(ndv)), float(5.0))),
      );
      const R = reflect(V.negate(), N);
      const reflDir = normalize(vec3(R.x, max(abs(R.y), float(0.02)), R.z));
      const envRough = clamp(
        mix(float(0.025), float(0.15), u.windNorm).add(
          smoothstep(float(35.0), float(380.0), camDist).mul(0.16),
        ),
        float(0.02),
        float(0.42),
      );
      const skyRef = sampleSkyEnv(reflDir, envRough);
      const waterBounceRef = mix(u.shallowColor, u.scatterColor, float(0.6) as any).mul(1.18);
      // Outer barrel roof reflects real sky IBL; underside ceiling shimmers with turquoise bounce!
      const reflection = isUnderside.select(waterBounceRef, skyRef);

      // Rich glowing backlit emerald-turquoise translucency through the thin curving lip sheet
      const shallowFactor = float(1).sub(smoothstep(float(0.55), float(6.0), wDepth));
      const baseWater = mix(u.deepColor, u.shallowColor, shallowFactor.mul(0.84) as any);
      const Hvec = normalize(N.negate().add(u.sunDir));
      const backLight = pow(max(float(0.0001), saturate(dot(V, Hvec.negate()))), float(2.6));
      const thinSheet = smoothstep(float(0.1), float(0.78), vClamped);
      const glowAmt = clamp(
        backLight
          .mul(0.65)
          .add(thinSheet.mul(0.55))
          .add(isUnderside.select(float(0.22), float(0.0)))
          .mul(u.sssStrength)
          .mul(0.44),
        float(0),
        float(0.84),
      );
      const bodyCol = mix(baseWater, u.scatterColor, glowAmt as any);
      const waterBase = mix(
        bodyCol,
        reflection,
        fresnel.mul(isUnderside.select(float(0.58), float(0.86))) as any,
      );

      // GGX Sun Glitter on outer pitching barrel roof
      const ggxSun = computeGGXSun(N, V, camDist).mul(isUnderside.select(float(0.12), float(1.0)));

      // Guarded bubbly spray along the falling leading edge (v = 0.68 -> 1.0)
      const foamCov = float(0.0).toVar();
      If(vClamped.greaterThan(float(0.66)), () => {
        const foamLod = clamp(log2(max(float(1.0), camDist.mul(0.06))), float(0.0), float(5.0));
        const arcDist = vClamped.mul(max(float(1.5), throwDist));
        const f1 = texture(detailTex, vec2(wx.mul(0.32), arcDist.mul(0.45).sub(t.mul(0.75))))
          .level(foamLod)
          .b;
        const f2 = texture(detailTex, vec2(wx.mul(0.88), arcDist.mul(1.15).sub(t.mul(1.25))))
          .level(foamLod)
          .a;
        const lace = saturate(f1.mul(0.55).add(f2.mul(0.65)));
        const tipBand = smoothstep(float(0.72), float(0.98), vClamped);
        foamCov.assign(
          smoothstep(float(0.3), float(0.72), tipBand.mul(float(0.46).add(lace.mul(1.08)))),
        );
      });

      const waterCol = waterBase.add(ggxSun.mul(float(1.0).sub(foamCov.mul(0.85))));
      const sunHit = saturate(dot(N, u.sunDir));
      const foamCol = mix(
        vec3(0.8, 0.9, 0.97),
        u.foamColor.mul(1.1),
        smoothstep(float(0.05), float(0.7), sunHit) as any,
      );

      return mix(waterCol, foamCol, foamCov as any);
    })();

    lipMat.opacityNode = Fn(() => {
      const t = u.time;
      const wx = vLipA.x;
      const vClamped = vLipA.z;
      const c = vLipA.w;
      const throwDist = vLipBData.y;

      // Crystal-clear backlit ocean glass across the pitching curtain (~0.42-0.58 opacity) so the
      // surfer stays clearly visible carving inside the tube, with brighter lacy spray at the falling edge!
      const curlVis = smoothstep(float(0.1), float(0.24), c);
      const crownBlend = smoothstep(float(0.0), float(0.12), vClamped);

      const tipFade = float(1.0).toVar();
      If(vClamped.greaterThan(float(0.6)), () => {
        const arcDist = vClamped.mul(max(float(1.5), throwDist));
        const edgeNoise1 = texture(
          detailTex,
          vec2(wx.mul(0.35), arcDist.mul(0.65).sub(t.mul(0.85))),
        )
          .level(float(0.0))
          .b;
        const edgeNoise2 = texture(
          detailTex,
          vec2(wx.mul(0.92), arcDist.mul(1.4).sub(t.mul(1.3))),
        )
          .level(float(0.0))
          .a;
        const edgeBreakup = edgeNoise1.mul(0.6).add(edgeNoise2.mul(0.4)).sub(0.5).mul(0.24);
        tipFade.assign(float(1.0).sub(smoothstep(float(0.76), float(1.0), vClamped.add(edgeBreakup))));
      });

      // Thin glowing window in the mid-curtain (0.42 alpha) -> slightly denser near crown & frothy lip edge (0.64)
      const windowU = vClamped.sub(0.48).div(0.34);
      const sheetOpacity = float(0.64).sub(exp(windowU.mul(windowU).negate()).mul(0.22));
      return clamp(curlVis.mul(crownBlend).mul(tipFade).mul(sheetOpacity), float(0.0), float(0.75));
    })();

    return { oceanMat: mat, lipMat, pmremNodes: envSamplers };
  }, [ocean, u, detailTex, hasEnv]);

  // Hot-swap PMREM texture on preset switches with ZERO shader recompilation!
  useLayoutEffect(() => {
    if (!envTexture || pmremNodes.length === 0) return;
    for (let i = 0; i < pmremNodes.length; i++) {
      pmremNodes[i].value = envTexture;
    }
  }, [envTexture, pmremNodes]);

  // ONE single seamless unified mesh scaled by GraphicsQuality:
  // Smooth C² non-linear packing puts ultra-fine resolution on the active wave right at the surfer
  // AND crisp resolution across 3-4 incoming & breaking waves in the periodic swell train!
  const oceanGeom = useMemo(() => {
    const geom = new PlaneGeometry(2, 2, qSpec.oceanSegX, qSpec.oceanSegZ);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const xn = pos.getX(i); // [-1, +1]
      const yn = pos.getY(i); // [-1, +1]

      // Smooth C² lateral expansion: dense coast [-175, +175] -> ±780m horizon
      const ax = Math.abs(xn);
      const worldX = Math.sign(xn) * (ax * 195 + ax * ax * ax * ax * ax * 585);

      // Multi-wave C² cross-shore packing centered on the active wave (yn = 0):
      const ay = Math.abs(yn);
      let offsetZ: number;
      if (yn >= 0) {
        offsetZ = ay * 42 + Math.pow(ay, 2.2) * 188 + Math.pow(ay, 6) * 530;
      } else {
        offsetZ = -(ay * 42 + Math.pow(ay, 2.2) * 148 + Math.pow(ay, 5) * 90);
      }

      pos.setXY(i, worldX, offsetZ);
    }
    pos.needsUpdate = true;
    return geom;
  }, [qSpec.oceanSegX, qSpec.oceanSegZ]);

  // Multi-Wave Parabolic Barrel Lip Curtain Geometry scaled by GraphicsQuality!
  const lipGeom = useMemo(() => {
    const segX = qSpec.lipSegX;
    const segV = qSpec.lipSegV;
    const slots = qSpec.lipSlots;
    const vertsPerStrip = (segX + 1) * (segV + 1);
    const positions = new Float32Array(slots.length * vertsPerStrip * 3);
    const indices: number[] = [];

    let pIdx = 0;
    for (let sIdx = 0; sIdx < slots.length; sIdx++) {
      const slot = slots[sIdx];
      const baseVert = sIdx * vertsPerStrip;
      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV;
        for (let ix = 0; ix <= segX; ix++) {
          const wx = ((ix / segX) * 2 - 1) * 195;
          positions[pIdx++] = wx;
          positions[pIdx++] = v;
          positions[pIdx++] = slot;
        }
      }
      for (let iv = 0; iv < segV; iv++) {
        for (let ix = 0; ix < segX; ix++) {
          const a = baseVert + iv * (segX + 1) + ix;
          const b = a + 1;
          const c = a + (segX + 1);
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }

    const geom = new BufferGeometry();
    geom.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geom.setIndex(indices);
    return geom;
  }, [qSpec.lipSegX, qSpec.lipSegV, qSpec.lipSlots]);

  useEffect(() => {
    return () => {
      oceanMat.dispose();
      lipMat.dispose();
      oceanGeom.dispose();
      lipGeom.dispose();
    };
  }, [oceanMat, lipMat, oceanGeom, lipGeom]);

  useFrame(({ clock }, delta) => {
    if (!ready) return;

    const dt = Math.min(delta, 0.05);
    const simT = simTimeRef.current;
    const hero = getHeroWaveState(simT, swell, simStateRef.current.x, simStateRef.current.z);
    const angleRad = (swell.angleDeg * Math.PI) / 180;
    const hollow = Math.max(0, Math.min(1, (waveClass.iribarren - 0.35) / 0.85));

    u.time.value = clock.elapsedTime;
    u.heroWaveZ.value = hero.heroWaveZ;
    u.waveTravelPhase.value = simT * kin.speedMs;
    u.waveSpacingM.value = kin.waveSpacingM;
    u.waveSpacingZ.value = hero.waveSpacingZ;
    u.sunDir.value.set(...palette.sunDir).normalize();
    u.deepColor.value.set(palette.waterColor);
    u.shallowColor.value.set(palette.shallowColor);
    u.scatterColor.value.set(palette.scatterColor);
    u.foamColor.value.set(palette.foamColor);

    const wNorm = Math.max(0, Math.min(1, (swell.wind ?? 80) / 100));
    const detailScale = 0.14 + 0.86 * wNorm;
    const dispScale = 0.08 + 0.92 * wNorm;
    const normalScale = 0.1 + 0.9 * Math.pow(wNorm, 0.85);

    u.sssStrength.value = palette.subsurface;
    u.detail.value = palette.detailNoise * detailScale;
    u.horizon.value.set(palette.horizon);
    u.zenith.value.set(palette.zenith);
    u.sunColor.value.set(palette.sunColor);
    u.sunSpecGain.value = palette.sunSpecGain;
    u.windNorm.value = wNorm;
    u.fftDispWeight.value = palette.fftDispWeight * dispScale;
    u.fftNormalGain.value = palette.fftNormalGain * normalScale;

    u.swellHeight.value = swell.height;
    u.swellPeriod.value = swell.period;
    u.dirX.value = Math.sin(angleRad);
    u.dirZ.value = -Math.cos(angleRad);
    u.cosAngle.value = Math.cos(angleRad);
    u.frontWidth.value = kin.frontWidthM;
    u.backWidth.value = kin.backWidthM;
    u.hollowness.value = hollow;
    u.barrelEnabled.value = swell.barrelMode === false ? 0 : 1;

    u.bathyShape.value = SHAPE_TO_INDEX[bathy.shape];
    u.bathySlope.value = bathy.slope;
    u.barDepth.value = bathy.barDepth;
    u.barFocus.value = bathy.barFocus;
    u.proRealism.value = proRealism ? 1 : 0;

    ocean.evolve(clock.elapsedTime, dt);
  });

  return (
    <group>
      {/* Single Seamless Unified ThreeGPU Ocean + Concave Half-Pipe Bowl */}
      <mesh
        key={`${oceanGeom.uuid}-${oceanMat.uuid}`}
        geometry={oceanGeom}
        material={oceanMat}
        position={[0, 0, 0]}
        frustumCulled={false}
        dispose={null}
      />
      {/* Dedicated Parabolic Pitching Barrel Lip Curtain (Translucent Glass Over Surfer!) */}
      <mesh
        key={`${lipGeom.uuid}-${lipMat.uuid}`}
        geometry={lipGeom}
        material={lipMat}
        position={[0, 0, 0]}
        renderOrder={2}
        visible={swell.barrelMode !== false}
        frustumCulled={false}
        dispose={null}
      />
    </group>
  );
}
