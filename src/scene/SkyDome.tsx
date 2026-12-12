import { useEffect, useLayoutEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { Color, PMREMGenerator, Scene, type Texture } from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  cameraPosition,
  dot,
  float,
  floor,
  fract,
  max,
  mix,
  normalize,
  positionWorld,
  pow,
  saturate,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

export interface SkyDomeProps {
  /** Sun direction (magnitude ignored; normalized in shader). Matches directionalLight position. */
  sunPosition?: [number, number, number];
  /** Preetham atmospheric turbidity (haze/dust). */
  turbidity?: number;
  /** Preetham Rayleigh scattering strength. */
  rayleigh?: number;
  mieCoefficient?: number;
  mieDirectionalG?: number;
  /** Render the solar disc on the sky dome (always hidden during PMREM bake). */
  sunDisc?: boolean;
  /** Procedural cumulus cloud coverage 0..1. */
  cloudCoverage?: number;
  /** Procedural cumulus cloud opacity/density 0..1. */
  cloudDensity?: number;
  /** Spatial frequency scale of cloud field. */
  cloudScale?: number;
  /** Drift speed of animated clouds. */
  cloudSpeed?: number;
  /**
   * Exposure gain applied to Preetham HDR sky radiance BEFORE baking into PMREM
   * and on the sky dome itself so AgX tone mapping displays rich zenith-to-horizon
   * gradients and crisp sunlit clouds instead of clipping flat white.
   */
  exposure?: number;
  /** Soft atmospheric shoulder compression to preserve horizon color saturation under AgX. */
  horizonCompress?: number;
  /** Cloud underside shadow tint (hex string). */
  cloudShadowColor?: string;
  /** Sunlit cloud top tint (hex string). */
  cloudLightColor?: string;
  /** Deep ocean bounce color used below the horizon inside the baked PMREM. */
  groundBounceColor?: string;
  /** Bake the calibrated sky into scene.environment via PMREMGenerator. */
  environment?: boolean;
  /** Notifies parent when the calibrated PMREM texture is baked (or cleared on unmount). */
  onEnvironmentReady?: (envTexture: Texture | null) => void;
  /** Sky dome box scale. */
  distance?: number;
}

/**
 * Exposure-Calibrated WebGPU Preetham Sky Dome + Live PMREM Environment Baker.
 *
 * Wraps Three.js r185's TSL `SkyMesh` (Preetham physical atmosphere) and applies:
 *  1. Linear exposure calibration + soft atmospheric highlight compression BEFORE both
 *     rendering and PMREM baking so AgX renders vivid blue zeniths and warm luminous horizons.
 *  2. Sunlit multi-octave procedural cumulus clouds with directional self-shadowing and
 *     solar silver-lining glow (replacing SkyMesh's under-lit default cloud pass).
 *  3. Physically plausible deep-ocean lower-hemisphere bounce inside the baked PMREM so
 *     curved surfaces (board rails, surfer, barrel ceiling) receive natural water bounce IBL.
 */
export function SkyDome({
  sunPosition = [55, 53, 92],
  turbidity = 2.2,
  rayleigh = 1.35,
  mieCoefficient = 0.005,
  mieDirectionalG = 0.8,
  sunDisc = true,
  cloudCoverage = 0.34,
  cloudDensity = 0.58,
  cloudScale = 0.62,
  cloudSpeed = 0.01,
  exposure = 0.24,
  horizonCompress = 0.24,
  cloudShadowColor = "#6f8fb0",
  cloudLightColor = "#fffbf2",
  groundBounceColor = "#062a3a",
  environment = true,
  onEnvironmentReady,
  distance = 45000,
}: SkyDomeProps) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);

  const { sky, u } = useMemo(() => {
    const mesh = new SkyMesh();
    mesh.frustumCulled = false;
    // Disable SkyMesh's internal cloud loop — we composite sunlit calibrated clouds below.
    mesh.cloudCoverage.value = 0;

    const uniforms = {
      exposure: uniform(0.24),
      horizonCompress: uniform(0.24),
      cloudCoverage: uniform(0.34),
      cloudDensity: uniform(0.58),
      cloudScale: uniform(0.62),
      cloudSpeed: uniform(0.01),
      cloudBakeWeight: uniform(1.0),
      cloudAnimEnabled: uniform(1.0),
      cloudShadow: uniform(new Color("#6f8fb0")),
      cloudLight: uniform(new Color("#fffbf2")),
      groundBounce: uniform(new Color("#062a3a")),
    };

    const basePreethamNode = mesh.material.colorNode as any;

    const hash2 = Fn(([p]: [any]) =>
      fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123)),
    );

    const valueNoise2 = Fn(([pIn]: [any]) => {
      const p = vec2(pIn).toVar();
      const i = floor(p);
      const f = fract(p);
      const ff = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
      const a = hash2(i);
      const b = hash2(i.add(vec2(1.0, 0.0)));
      const c = hash2(i.add(vec2(0.0, 1.0)));
      const d = hash2(i.add(vec2(1.0, 1.0)));
      return mix(mix(a, b, ff.x), mix(c, d, ff.x), ff.y);
    });

    const fbm4 = Fn(([pIn]: [any]) => {
      const p = vec2(pIn).toVar();
      const val = float(0.0).toVar();
      const amp = float(0.5).toVar();
      Loop(4, () => {
        val.addAssign(amp.mul(valueNoise2(p)));
        // Slight rotation/shear between octaves eliminates grid-aligned cloud artifacts
        p.assign(vec2(p.x.mul(1.92).sub(p.y.mul(0.55)), p.x.mul(0.55).add(p.y.mul(1.92))));
        amp.mulAssign(0.5);
      });
      return val;
    });

    mesh.material.colorNode = Fn(() => {
      const raw = basePreethamNode.xyz;
      const dir = normalize(positionWorld.sub(cameraPosition));
      const sunDir = normalize(mesh.sunPosition);

      // Exposure calibration + gentle shoulder roll-off preserves blue zenith & soft horizon glow under AgX
      const exposed = raw.mul(uniforms.exposure);
      const compressed = exposed.div(vec3(1.0).add(exposed.mul(uniforms.horizonCompress)));

      // Preserve crisp HDR punch on the solar disc (feeds subtle High-tier bloom cleanly)
      const cosSun = max(dot(dir, sunDir), float(0.0));
      const discCore = smoothstep(float(0.9996), float(0.99993), cosSun).mul(mesh.showSunDisc);
      const skyCol = compressed.add(uniforms.cloudLight.mul(discCore.mul(4.5))).toVar();

      // Sunlit billowing cumulus clouds projected on a curved dome plane
      If(
        dir.y.greaterThan(float(0.005)).and(uniforms.cloudCoverage.greaterThan(float(0.01))),
        () => {
          const domeY = dir.y.add(0.16);
          const drift = time.mul(uniforms.cloudSpeed).mul(uniforms.cloudAnimEnabled);
          const uvBase = dir.xz
            .div(domeY)
            .mul(uniforms.cloudScale)
            .add(vec2(drift, drift.mul(0.32)));

          const nMain = fbm4(uvBase.mul(1.75));
          const nFine = fbm4(uvBase.mul(3.9).add(vec2(4.7, 2.3)));
          const shape = nMain.mul(0.72).add(nFine.mul(0.28));

          // Directional self-shadowing: sample toward sun for bright tops & soft cool undersides
          const nSun = fbm4(uvBase.add(sunDir.xz.mul(0.13)).mul(1.75));
          const selfLit = saturate(float(0.52).add(nMain.sub(nSun).mul(2.5)));

          const thresh = float(1.0).sub(uniforms.cloudCoverage.mul(0.72));
          const mask = smoothstep(thresh.sub(0.16), thresh.add(0.22), shape);
          const horizonFade = smoothstep(float(0.005), float(0.17), dir.y);
          const alpha = mask
            .mul(horizonFade)
            .mul(uniforms.cloudDensity)
            .mul(uniforms.cloudBakeWeight);

          const silverLining = pow(cosSun, float(7.0))
            .mul(0.42)
            .mul(float(1.0).sub(mask.mul(0.55)));
          const litFactor = saturate(selfLit.mul(0.76).add(cosSun.mul(0.26)));
          const cloudTint = mix(uniforms.cloudShadow, uniforms.cloudLight, litFactor as any);
          const finalCloud = cloudTint.add(uniforms.cloudLight.mul(silverLining));

          skyCol.assign(mix(skyCol, finalCloud, alpha as any));
        },
      );

      // Lower hemisphere blends smoothly to deep ocean bounce (critical for realistic PMREM IBL)
      const belowMask = smoothstep(float(0.0), float(-0.32), dir.y);
      skyCol.assign(mix(skyCol, uniforms.groundBounce, belowMask as any));

      return vec4(skyCol, float(1.0));
    })();

    return { sky: mesh, u: uniforms };
  }, []);

  // Dispose SkyMesh GPU resources cleanly on unmount (e.g. entering Shaping Room)
  useEffect(() => {
    return () => {
      sky.geometry.dispose();
      sky.material.dispose();
    };
  }, [sky]);

  useLayoutEffect(() => {
    sky.scale.setScalar(distance);
    sky.sunPosition.value.set(...sunPosition);
    sky.turbidity.value = turbidity;
    sky.rayleigh.value = rayleigh;
    sky.mieCoefficient.value = mieCoefficient;
    sky.mieDirectionalG.value = mieDirectionalG;
    sky.showSunDisc.value = sunDisc ? 1 : 0;
    sky.cloudCoverage.value = 0;

    u.exposure.value = exposure;
    u.horizonCompress.value = horizonCompress;
    u.cloudCoverage.value = cloudCoverage;
    u.cloudDensity.value = cloudDensity;
    u.cloudScale.value = cloudScale;
    u.cloudSpeed.value = cloudSpeed;
    u.cloudShadow.value.set(cloudShadowColor);
    u.cloudLight.value.set(cloudLightColor);
    u.groundBounce.value.set(groundBounceColor);
  }, [
    sky,
    u,
    distance,
    turbidity,
    rayleigh,
    mieCoefficient,
    mieDirectionalG,
    sunDisc,
    exposure,
    horizonCompress,
    cloudCoverage,
    cloudDensity,
    cloudScale,
    cloudSpeed,
    cloudShadowColor,
    cloudLightColor,
    groundBounceColor,
    ...sunPosition,
  ]);

  // Bake exposure-calibrated sky (with subtle static clouds, zero solar disc ringing) into scene.environment
  useLayoutEffect(() => {
    if (!environment) {
      onEnvironmentReady?.(null);
      return;
    }

    const prevDisc = sky.showSunDisc.value;
    const prevBakeWeight = u.cloudBakeWeight.value;
    const prevAnim = u.cloudAnimEnabled.value;

    sky.showSunDisc.value = 0;
    // Include soft deterministic cloud tonal variation in the PMREM reflection map
    u.cloudBakeWeight.value = 0.52;
    u.cloudAnimEnabled.value = 0.0;

    const parent = sky.parent;
    const scratch = new Scene();
    scratch.add(sky);
    const pmrem = new PMREMGenerator(gl as never);
    const target = pmrem.fromScene(scratch);
    pmrem.dispose();
    if (parent) parent.add(sky);

    sky.showSunDisc.value = prevDisc;
    u.cloudBakeWeight.value = prevBakeWeight;
    u.cloudAnimEnabled.value = prevAnim;

    const prevEnvironment = scene.environment;
    scene.environment = target.texture;
    onEnvironmentReady?.(target.texture);

    return () => {
      scene.environment = prevEnvironment;
      onEnvironmentReady?.(null);
      target.dispose();
    };
  }, [
    environment,
    gl,
    scene,
    sky,
    u,
    onEnvironmentReady,
    turbidity,
    rayleigh,
    mieCoefficient,
    mieDirectionalG,
    exposure,
    horizonCompress,
    cloudCoverage,
    cloudDensity,
    cloudScale,
    cloudShadowColor,
    cloudLightColor,
    groundBounceColor,
    ...sunPosition,
  ]);

  return <primitive object={sky} />;
}
