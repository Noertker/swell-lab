import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from "three/webgpu";
import {
  Fn,
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  max,
  min,
  mix,
  normalize,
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
  sampleWaveField,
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
    sunColor: 0xffd896,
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
  simTimeRef: React.MutableRefObject<number>;
  simStateRef: React.MutableRefObject<SurferSimState>;
}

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

const LIP_MIST_COUNT = 56;

/**
 * Single Unified Seamless Moving-Focus WebGPU Ocean:
 *  - ONE continuous ocean surface mesh stretching all the way to ±780m horizon (ZERO seam or
 *    intersection crease between the flat ocean and the wave trough!)
 *  - Dynamic vertex packing concentrates ultra-fine (~16cm) resolution right onto the moving
 *    Single Hero Wave crest & hollow barrel lip while relaxing smoothly to the horizon!
 *  - Full 256x256 3-cascade ThreeGPU OceanFFT derivative normals applied in true curved
 *    wave-surface tangent space (T, B, N) everywhere for consistent, sparkling liquid water.
 */
export function SurfOcean({
  swell,
  bathy,
  graphicsQuality,
  proRealism,
  simTimeRef,
  simStateRef,
}: SurfOceanProps) {
  const gl = useThree((s) => s.gl);
  const [ready, setReady] = useState(false);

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

  // Wind / surface texture scale: 0 = Perfect Glassy, 100 = current High GFX max texture!
  const windVal = Math.max(0, Math.min(100, swell.wind ?? 80));
  const windBucket = Math.round(windVal / 10) * 10;
  const windNormSpec = windBucket / 100;

  // Scalable ThreeGPU OceanFFT (64x64 2-cascade on Low for Chromebooks -> 256x256 3-cascade on High!)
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

  useEffect(() => {
    let active = true;
    setReady(false);
    ocean.initSpectrum().then(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
      ocean.dispose();
    };
  }, [ocean]);

  const spectrumInit = useRef(false);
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

  // Unified WebGPU TSL Ocean Bowl + Dedicated High-Res Parabolic Pitching Barrel Lip Curtain!
  const { oceanMat, lipMat } = useMemo(() => {
    const cascades: CascadeOutput[] = ocean.cascadeOutputs;
    const scales = cascades.map((c) => c.lengthScale);

    const skyReflect = (dir: any) => {
      const t = smoothstep(float(-0.04), float(0.42), dir.y);
      const grad = mix(u.horizon, u.zenith, t);
      const sd = max(dot(dir, u.sunDir), float(0.0001));
      const disc = pow(sd, float(950)).mul(u.sunColor).mul(8.0);
      const halo = pow(sd, float(8)).mul(u.sunColor).mul(0.4);
      return grad.add(disc).add(halo);
    };

    const computeDepth = (xNode: any, zNode: any) => {
      const distFromShore = max(float(0), zNode.add(112));
      const baseDepth = distFromShore.mul(float(0.068).add(u.bathySlope.mul(0.52)));

      const barHalfWidthX = float(76)
        .sub(u.barFocus.mul(18))
        .mul(float(1.0).sub(u.proRealism.mul(0.22)));
      const barHalfWidthZ = clamp(float(28).sub(u.bathySlope.mul(38)), float(18), float(30)).mul(
        float(1.0).sub(u.proRealism.mul(0.32)),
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

    // Smooth C² Periodic Swell-Train Wave Field (zero seam between consecutive period waves!)
    // Waves march continuously at exact `swell.period` intervals, starting small far offshore
    // and gradually building as they approach the reef and pitch into hollow barrels!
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

      const periodFactor = float(1.0).add(clamp(u.swellPeriod.sub(8).mul(0.028), float(-0.06), float(0.34)));
      const shoalAmp = clamp(pow(float(6.8).div(max(float(0.75), depth)), float(0.16)), float(0.94), float(1.36));
      const rawH = u.swellHeight.mul(1.14).mul(shoalAmp).mul(periodFactor);

      const breakRatio = rawH.div(max(float(0.5), depth));
      const breaking = smoothstep(float(0.65), float(1.45), breakRatio);

      // Smooth shoreline fade + gradual deep-ocean build-up + Pro Mode realistic soft outer shoulders!
      const innerDecay = smoothstep(float(-110), float(-82), zNode);
      const deepBuild = float(0.22).add(float(0.78).mul(float(1.0).sub(smoothstep(float(42), float(220), zNode))));
      const proShoulderSoft = smoothstep(float(2.9), float(6.8), depth).mul(u.proRealism);
      const proHeightMult = float(1.0).sub(proShoulderSoft.mul(0.44));
      const coastFade = float(1).sub(smoothstep(float(185), float(320), abs(xNode)));
      const H = rawH.mul(float(0.18).add(innerDecay.mul(0.82))).mul(deepBuild).mul(proHeightMult).mul(coastFade);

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
        .mul(float(1.0).add(proShoulderSoft.mul(0.45)));
      const backScale = u.backWidth.mul(1.08);

      const sideBlend = smoothstep(float(-5.2), float(5.2), s);
      const wScale = mix(backScale, frontScale, sideBlend);
      const uBell = s.div(wScale);
      const crestBell = exp(uBell.mul(uBell).mul(-1.38));

      const troughMask = smoothstep(float(0), frontScale.mul(0.72), s);
      const troughU = s.sub(frontScale.mul(1.16)).div(frontScale.mul(0.82));
      const troughAmp = float(0.18).mul(float(0.5).add(steepGain.mul(0.5)));
      const troughDip = troughAmp.mul(troughMask).mul(exp(troughU.mul(troughU).negate()));

      // ── Continuous Flush Wave Wall (ZERO kink or pulled-back step between barrel & shoulder!) ──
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

      // Organic turbulent frothy impact boil where the pitching barrel lip slams into the front trough
      const throwRef = curl.mul(frontScale.mul(0.78).add(H.mul(0.38)));
      const impactCenter = float(-0.35).add(throwRef.mul(0.96));
      const impactU = s.sub(impactCenter).div(1.65);
      const impactFoam = exp(impactU.mul(impactU).negate())
        .mul(smoothstep(float(0.18), float(0.65), curl))
        .mul(cellWindow)
        .mul(0.88);
      const shoreFoam = float(1).sub(smoothstep(float(0.18), float(0.62), depth)).mul(0.5);
      const surfFoam = clamp(shoreFoam.add(impactFoam), float(0), float(1));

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

    const mat = new MeshBasicNodeMaterial();
    mat.side = DoubleSide;

    // Unified moving-focus coordinates:
    //   positionGeometry.x = world X [-780, +780] (dense across coast [-170, +170])
    //   positionGeometry.y = local cross-shore offset around heroWaveZ [-220, +720]
    //                        (ultra-dense ~16cm right across [-20, +16] wave band!)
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

      const fftDisp = vec3(0).toVar();
      cascades.forEach((c, i) => {
        fftDisp.addAssign(texture(c.displacement, vec2(wx, wz).div(scales[i])).level(float(0)).xyz);
      });
      const fftFade = smoothstep(float(-108), float(-42), wz).mul(u.fftDispWeight);

      const finalX = wx.add(w.dispX).add(fftDisp.x.mul(fftFade));
      const finalY = w.height.add(fftDisp.y.mul(fftFade));
      const finalZ = wz.add(w.dispZ).add(fftDisp.z.mul(fftFade));

      return vec3(finalX as any, finalY as any, finalZ as any);
    })();

    mat.colorNode = Fn(() => {
      const t = u.time;
      const wx = localX;
      const wz = getWorldZ();
      const w = evaluateHeroWave(wx, wz);

      // Exact displaced 3D surface tangent frame (T along crest, B around barrel arc, N outward)
      // Fine eps = 0.14 keeps the curved pitching lip & underside ceiling razor-smooth!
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
      const baseN = normalize(rawN);

      // Continuous non-stretching arc UV around the barrel roof, pitching lip & concave wall!
      const faceTexUV = vec2(wx, wz.add(w.height.mul(0.55)));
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
      // Upward-drawing liquid glass striations inside the hollow barrel & up the pitching ceiling!
      const drawStriation = texture(
        detailTex,
        vec2(faceTexUV.x.mul(0.16), faceTexUV.y.mul(0.055).sub(t.mul(0.095))),
      )
        .xy.sub(0.5)
        .mul(2);
      const drawWeight = w.crestCore.mul(0.45).add(w.lipCurtain.mul(0.65));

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

      // Schlick Fresnel + sky reflection on upward faces & glowing turquoise water-bounce on barrel ceiling!
      const V = normalize(cameraPosition.sub(positionWorld));
      const ndv = max(dot(N, V), float(0));
      const fresnel = float(0.025).add(
        float(0.975).mul(pow(max(float(0.0001), float(1).sub(ndv)), 5)),
      );
      const R = reflect(V.negate(), N);
      const skyRef = skyReflect(normalize(vec3(R.x, abs(R.y).max(0.02), R.z)));
      const waterBounceRef = mix(u.shallowColor, u.scatterColor, float(0.55) as any).mul(1.15);
      // Downward-facing barrel underside reflects shimmering emerald water below instead of flat white sky!
      const skyVis = smoothstep(float(-0.28), float(0.24), N.y);
      const reflection = mix(waterBounceRef, skyRef, skyVis as any);

      // Shallow sandbar translucency + sandy beach tint right near shore
      const shallowFactor = float(1).sub(smoothstep(float(0.55), float(6.0), w.depth));
      const sandTint = vec3(0.72, 0.68, 0.52);
      const ultraShallow = float(1).sub(smoothstep(float(0.18), float(1.1), w.depth));
      const baseWater = mix(u.deepColor, u.shallowColor, shallowFactor.mul(0.84) as any);
      const depthCol = mix(baseWater, sandTint, ultraShallow.mul(0.42) as any);

      // Physical backlit emerald-turquoise SSS glowing straight through the thin arching barrel lip curtain!
      const Hvec = normalize(N.negate().add(u.sunDir));
      const backLight = pow(max(float(0.0001), saturate(dot(V, Hvec.negate()))), float(3.0));
      const normalSparkle = float(0.75).add(saturate(dot(N, u.sunDir)).mul(0.5));
      const thinWall = saturate(positionWorld.y.mul(0.35).add(0.18)).mul(
        float(0.32).add(w.lipBand.mul(0.55)).add(w.lipCurtain.mul(1.15)),
      );
      const sssAmount = clamp(
        backLight
          .mul(0.72)
          .add(thinWall.mul(0.32))
          .add(w.lipCurtain.mul(0.42))
          .mul(u.sssStrength)
          .mul(normalSparkle)
          .mul(0.38),
        float(0),
        float(0.74),
      );
      const bodyLit = mix(depthCol, u.scatterColor, sssAmount as any);

      // Deep dramatic cavern shadow inside the concave barrel bowl underneath the overhanging roof!
      // Creates unmistakable dark emerald tunnel depth contrasting with the sunlit turquoise outside!
      const pocketU = w.s.sub(w.frontScale.mul(0.38)).div(w.frontScale.mul(0.34));
      const barrelShade = exp(pocketU.mul(pocketU).negate())
        .mul(smoothstep(float(0.18), float(0.75), w.curl))
        .mul(0.52);
      const bodyFinal = bodyLit.mul(float(1.0).sub(barrelShade));

      // Reduce bright sky Fresnel reflection inside the shadowed barrel interior
      const skyRefMask = float(1.0).sub(barrelShade.mul(1.15));
      const water = mix(bodyFinal, reflection, fresnel.mul(0.86).mul(max(float(0.18), skyRefMask)) as any);

      // Bright, frothy, lacy whitewater seafoam (cool sky-tinted shadows, crisp bubbly cutouts — NEVER flat gray!)
      const f1 = texture(detailTex, faceTexUV.mul(0.26).add(vec2(t.mul(0.025), t.mul(-0.075)))).b;
      const f2 = texture(detailTex, faceTexUV.mul(0.92).add(vec2(t.mul(-0.04), t.mul(0.06)))).a;
      const f3 = texture(detailTex, vec2(faceTexUV.x.mul(1.8), faceTexUV.y.mul(2.4).sub(t.mul(0.14)))).b;
      const foamLace = saturate(f1.mul(0.5).add(f2.mul(0.45)).add(f3.mul(0.35)));
      const foamBubbles = smoothstep(float(0.22), float(0.82), foamLace);

      // Lacy broken-edge foam coverage so emerald water peeks cleanly between frothy tendrils
      const foamCov = smoothstep(
        float(0.34),
        float(0.74),
        w.surfFoam.mul(float(0.36).add(foamLace.mul(1.05))),
      );

      // High-albedo sunlit white foam with soft cool sky-blue shadow tint (no muddy gray!)
      const sunHit = saturate(dot(N, u.sunDir));
      const foamShadowCol = vec3(0.78, 0.89, 0.96);
      const foamBright = mix(foamShadowCol, u.foamColor.mul(1.08), smoothstep(float(0.05), float(0.75), sunHit) as any);
      const foamCol = foamBright.mul(float(0.88).add(foamBubbles.mul(0.18)));

      return mix(water, foamCol, foamCov as any);
    })();

    // ── Layer 2: Multi-Wave High-Resolution Parabolic Pitching Barrel Lip Curtains ──
    // Renders 4 simultaneous wave curtains (slot ∈ {-1, 0, +1, +2} packed in positionGeometry.z) in ONE draw call!
    // Each follows its exact refracted reef crest curve so every wave in the swell train barrels cleanly!
    const evalCurtainPoint = (xNode: any, vNode: any, slotNode: any) => {
      const cosSafe = max(float(0.5), u.cosAngle);
      const waveBaseZ = u.heroWaveZ.add(slotNode.mul(u.waveSpacingZ));
      // 2-iteration exact refracted crest line anchor at s0 = -0.35 (tangent inside the rounded crown!)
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
      // Projects cleanly past the bottom-turn line over a spacious hollow cavern and drops into the front trough!
      const throwDist = c.mul(base.frontScale.mul(0.78).add(base.H.mul(0.38)));
      const fwd = throwDist.mul(sin(vClamped.mul(Math.PI * 0.55)));
      const crownArch = c.mul(base.H).mul(0.14).mul(
        sin(min(float(1.0), vClamped.mul(1.45)).mul(Math.PI)),
      );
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

    lipMat.positionNode = Fn(() => {
      const lp = evalCurtainPoint(positionGeometry.x, positionGeometry.y, positionGeometry.z);
      return vec3(lp.posX as any, lp.posY as any, lp.posZ as any);
    })();

    lipMat.colorNode = Fn(() => {
      const t = u.time;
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
      const T = normalize(dX);
      const B = normalize(dV);
      // dX × dV points skyward/outward on top of the arching roof (dX = +X, dV = toward -Z)
      const rawN = vec3(
        dX.y.mul(dV.z).sub(dX.z.mul(dV.y)) as any,
        dX.z.mul(dV.x).sub(dX.x.mul(dV.z)) as any,
        dX.x.mul(dV.y).sub(dX.y.mul(dV.x)) as any,
      );
      const outN = normalize(rawN);

      const V = normalize(cameraPosition.sub(positionWorld));
      // Flip normal cleanly toward the camera on the underside barrel ceiling (DoubleSide)
      const isUnderside = dot(outN, V).lessThan(float(0));
      const baseN = isUnderside.select(outN.negate(), outN);

      // Matching 3-cascade OceanFFT liquid ripples + fast downward-pitching liquid striations!
      const uvArc = vec2(wx, lp.wzCrown.sub(lp.vClamped.mul(7.0)));
      const fftSlopes = sampleFFTSlopes(uvArc).mul(u.fftNormalGain.mul(0.85));
      const drawTex = texture(
        detailTex,
        vec2(wx.mul(0.2), lp.vClamped.mul(1.8).sub(t.mul(0.45))),
      )
        .xy.sub(0.5)
        .mul(2);

      const N = normalize(
        baseN
          .add(T.mul(fftSlopes.x.negate().add(drawTex.x.mul(u.detail).mul(0.7)) as any))
          .add(B.mul(fftSlopes.y.negate().add(drawTex.y.mul(u.detail).mul(0.85)) as any)),
      );

      const ndv = max(dot(N, V), float(0));
      const fresnel = float(0.025).add(
        float(0.975).mul(pow(max(float(0.0001), float(1).sub(ndv)), 5)),
      );
      const R = reflect(V.negate(), N);
      const skyRef = skyReflect(normalize(vec3(R.x, abs(R.y).max(0.02), R.z)));
      const waterBounceRef = mix(u.shallowColor, u.scatterColor, float(0.6) as any).mul(1.18);
      // Outer barrel roof reflects sky & sun; underside ceiling shimmers with turquoise water bounce!
      const reflection = isUnderside.select(waterBounceRef, skyRef);

      // Rich glowing backlit emerald-turquoise translucency through the thin curving lip sheet!
      const shallowFactor = float(1).sub(smoothstep(float(0.55), float(6.0), lp.base.depth));
      const baseWater = mix(u.deepColor, u.shallowColor, shallowFactor.mul(0.84) as any);
      const Hvec = normalize(N.negate().add(u.sunDir));
      const backLight = pow(max(float(0.0001), saturate(dot(V, Hvec.negate()))), float(2.6));
      const thinSheet = smoothstep(float(0.1), float(0.78), lp.vClamped);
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
      const waterCol = mix(
        bodyCol,
        reflection,
        fresnel.mul(isUnderside.select(float(0.58), float(0.85))) as any,
      );

      // World-scale non-stretched bubbly spray along the falling leading edge (v = 0.72 -> 1.0)!
      const arcDist = lp.vClamped.mul(max(float(1.5), lp.throwDist));
      const f1 = texture(detailTex, vec2(wx.mul(0.32), arcDist.mul(0.45).sub(t.mul(0.75)))).b;
      const f2 = texture(detailTex, vec2(wx.mul(0.88), arcDist.mul(1.15).sub(t.mul(1.25)))).a;
      const lace = saturate(f1.mul(0.55).add(f2.mul(0.65)));
      const tipBand = smoothstep(float(0.72), float(0.98), lp.vClamped);
      const foamCov = smoothstep(
        float(0.3),
        float(0.72),
        tipBand.mul(float(0.46).add(lace.mul(1.08))),
      );

      const sunHit = saturate(dot(N, u.sunDir));
      const foamCol = mix(
        vec3(0.82, 0.92, 0.98),
        u.foamColor.mul(1.12),
        smoothstep(float(0.05), float(0.7), sunHit) as any,
      );

      return mix(waterCol, foamCol, foamCov as any);
    })();

    lipMat.opacityNode = Fn(() => {
      const t = u.time;
      const wx = positionGeometry.x;
      const v = positionGeometry.y;
      const slot = positionGeometry.z;
      const lp = evalCurtainPoint(wx, v, slot);

      // Crystal-clear backlit ocean glass across the pitching curtain (~0.42-0.58 opacity) so the
      // surfer stays clearly visible carving inside the tube, with brighter lacy spray at the falling edge!
      const curlVis = smoothstep(float(0.1), float(0.24), lp.c);
      const crownBlend = smoothstep(float(0.0), float(0.12), lp.vClamped);
      const arcDist = lp.vClamped.mul(max(float(1.5), lp.throwDist));
      const edgeNoise1 = texture(detailTex, vec2(wx.mul(0.35), arcDist.mul(0.65).sub(t.mul(0.85)))).b;
      const edgeNoise2 = texture(detailTex, vec2(wx.mul(0.92), arcDist.mul(1.4).sub(t.mul(1.3)))).a;
      const edgeBreakup = edgeNoise1.mul(0.6).add(edgeNoise2.mul(0.4)).sub(0.5).mul(0.24);
      const tipFade = float(1.0).sub(
        smoothstep(float(0.76), float(1.0), lp.vClamped.add(edgeBreakup)),
      );
      // Thin glowing window in the mid-curtain (0.44 alpha) -> slightly denser near crown & frothy lip edge (0.68)
      const windowU = lp.vClamped.sub(0.48).div(0.34);
      const sheetOpacity = float(0.64).sub(exp(windowU.mul(windowU).negate()).mul(0.22));
      return clamp(curlVis.mul(crownBlend).mul(tipFade).mul(sheetOpacity), float(0.0), float(0.75));
    })();

    return { oceanMat: mat, lipMat };
  }, [ocean, u, detailTex]);

  // ONE single seamless unified mesh (300 along-coast x 300 cross-wave = 90,000 verts):
  // Smooth C² non-linear packing puts ~28cm ultra-smooth resolution on the active wave right at the surfer
  // AND ~1m crisp resolution across 3-4 incoming & breaking waves in the periodic swell train!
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
          const wx = (ix / segX * 2 - 1) * 195;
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

  // Volumetric Offshore Lip-Spray Mist Particles
  const mistRef = useRef<InstancedMesh>(null);
  const mistPool = useRef(
    Array.from({ length: LIP_MIST_COUNT }, (_, idx) => ({
      phase: idx / LIP_MIST_COUNT,
      xOff: (idx / LIP_MIST_COUNT - 0.5) * 44,
      jitter: (Math.sin(idx * 12.9898) * 43758.5453) % 1,
    })),
  );
  const dummyMat = useMemo(() => new Matrix4(), []);
  const dummyPos = useMemo(() => new Vector3(), []);
  const dummyQuat = useMemo(() => new Quaternion(), []);
  const dummyScale = useMemo(() => new Vector3(), []);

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

    if (mistRef.current) {
      const surferX = simStateRef.current.x;
      const cosA = Math.cos(angleRad);
      const dirX = Math.sin(angleRad);

      for (let i = 0; i < LIP_MIST_COUNT; i++) {
        const m = mistPool.current[i];
        m.phase = (m.phase + dt * (0.62 + Math.abs(m.jitter) * 0.35)) % 1;
        const px = surferX + m.xOff;
        const approxZ = hero.heroWaveZ + (px * dirX) / Math.max(0.5, cosA);
        const w = sampleWaveField(px, approxZ, simT, swell, bathy, waveClass);

        if (w.breaking > 0.36 && w.curl > 0.15 && w.height > 0.85) {
          const p = m.phase;
          // Crisp small mist plumes blowing lightly off the top of the pitching barrel lip (no big gray blobs!)
          const arcY = w.height + 0.35 + p * (0.95 + w.curl * 0.9) - p * p * 0.55;
          const driftZ = approxZ + w.dispZ + p * (1.9 + w.curl * 1.4);
          const driftX = px + w.dispX + Math.sin(clock.elapsedTime * 1.8 + i) * 0.25;
          const sc = (0.035 + Math.sin(p * Math.PI) * 0.085) * (0.45 + w.curl * 0.65);
          dummyPos.set(driftX, arcY, driftZ);
          dummyScale.set(sc * 1.3, sc * 0.7, sc * 1.3);
        } else {
          dummyPos.set(0, -30, 0);
          dummyScale.set(0.001, 0.001, 0.001);
        }
        dummyMat.compose(dummyPos, dummyQuat, dummyScale);
        mistRef.current.setMatrixAt(i, dummyMat);
      }
      mistRef.current.instanceMatrix.needsUpdate = true;
    }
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
      {/* Dedicated 260×44 Parabolic Pitching Barrel Lip Curtain (Translucent Glass Over Surfer!) */}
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
