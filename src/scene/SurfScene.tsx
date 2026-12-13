import { Component, type ReactNode, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Canvas, Effects } from "@threegpu/fiber";
import { type Texture, Vector3 } from "three/webgpu";
import type {
  BathymetryConfig,
  BoardConfig,
  CameraMode,
  CatchDifficulty,
  ControlInput,
  GameMode,
  GraphicsQuality,
  SurferSimState,
  SurferStats,
  SwellConfig,
} from "../sim/types";
import { classifyWave, sampleWaveField } from "../sim/waveField";
import { getWaveLaunchTime, stepSurferPhysics } from "../sim/surfPhysics";
import { OCEAN_PRESETS, SurfOcean } from "./SurfOcean";
import { SkyDome } from "./SkyDome";
import { SeabedAndBeach } from "./SeabedAndBeach";
import { Sharks } from "./Sharks";
import { OceanWildlife } from "./OceanWildlife";
import { SurferAndBoard } from "./SurferAndBoard";
import { ShapingRoomScene, type ShapingCameraPreset } from "./ShapingRoomScene";

interface SurfSceneProps {
  swell: SwellConfig;
  bathy: BathymetryConfig;
  board: BoardConfig;
  surfer: SurferStats;
  cameraMode: CameraMode;
  catchDifficulty: CatchDifficulty;
  graphicsQuality: GraphicsQuality;
  gameMode: GameMode;
  compSharkUrgency?: number;
  showBathyGrid: boolean;
  simPaused?: boolean;
  shapingMode?: boolean;
  shapingCameraPreset?: ShapingCameraPreset;
  shapingCameraResetNonce?: number;
  shapingBoardFlipped?: boolean;
  shapingZoom?: number;
  onShapingZoomChange?: (z: number) => void;
  simTimeRef: React.MutableRefObject<number>;
  simStateRef: React.MutableRefObject<SurferSimState>;
  inputRef: React.MutableRefObject<ControlInput>;
  onHudSync: (snapshot: SurferSimState) => void;
}

class WebGPUErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="webgpu-error">
          <h2>WebGPU Renderer Unavailable</h2>
          <p>{this.state.error.message}</p>
          <p>
            This simulator uses <strong>@threegpu/fiber</strong> (WebGPU + TSL compute
            shaders). Open in Chrome, Edge, or Safari with WebGPU enabled.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const DPR_TIERS: Record<GraphicsQuality, [number, number]> = {
  low: [0.75, 1.0],
  med: [0.9, 1.4],
  high: [1.0, 2.0],
};

/**
 * Monitors rolling frame time inside <Canvas> and smoothly steps DPR within each
 * graphics quality tier's range to hold a smooth ~60 fps. Also verifies viewport
 * dimensions on mount and shapingMode transitions so the swapchain never stalls at 300×150.
 */
function AdaptiveResolution({
  graphicsQuality,
  shapingMode,
}: {
  graphicsQuality: GraphicsQuality;
  shapingMode: boolean;
}) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const setDpr = useThree((s) => s.setDpr);

  const [tierMin, tierMax] = DPR_TIERS[graphicsQuality];
  const deviceMax = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
  const maxDpr = Math.max(tierMin, Math.min(tierMax, deviceMax));
  const minDpr = Math.min(tierMin, maxDpr);

  const currentDprRef = useRef(maxDpr);
  const emaMsRef = useRef(16.67);
  const evalAccumRef = useRef(0);
  const warmupFramesRef = useRef(0);

  // Reset to tier's target ceiling whenever graphicsQuality changes
  useEffect(() => {
    const startDpr = Math.min(maxDpr, Math.max(minDpr, graphicsQuality === "high" ? Math.min(maxDpr, 1.75) : maxDpr));
    currentDprRef.current = startDpr;
    emaMsRef.current = 16.67;
    evalAccumRef.current = 0;
    warmupFramesRef.current = 0;
    setDpr(startDpr);
  }, [graphicsQuality, minDpr, maxDpr, setDpr]);

  // Guard viewport size on cold start and mode toggles so canvas never stays at 300×150
  useEffect(() => {
    const syncSize = () => {
      const parent = gl.domElement?.parentElement;
      const rect = parent?.getBoundingClientRect();
      const w = Math.round(rect && rect.width > 320 ? rect.width : size.width > 320 ? size.width : window.innerWidth);
      const h = Math.round(rect && rect.height > 200 ? rect.height : size.height > 200 ? size.height : window.innerHeight);
      if (w > 0 && h > 0) {
        gl.setSize(w, h);
        if ("aspect" in camera && typeof camera.aspect === "number") {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        }
      }
    };
    syncSize();
    const raf = window.requestAnimationFrame(syncSize);
    return () => window.cancelAnimationFrame(raf);
  }, [gl, camera, size.width, size.height, shapingMode]);

  useFrame((_, delta) => {
    // Skip first few cold-start shader-compile frames before adapting resolution
    if (warmupFramesRef.current < 24) {
      warmupFramesRef.current += 1;
      return;
    }

    const frameMs = Math.min(delta * 1000, 100);
    emaMsRef.current = emaMsRef.current * 0.9 + frameMs * 0.1;
    evalAccumRef.current += Math.min(delta, 0.1);

    if (evalAccumRef.current < 0.85) return;
    evalAccumRef.current = 0;

    const ema = emaMsRef.current;
    const cur = currentDprRef.current;
    let next = cur;

    if (ema > 19.5 && cur > minDpr + 0.01) {
      next = Math.max(minDpr, Math.round((cur - 0.08) * 100) / 100);
    } else if (ema < 14.5 && cur < maxDpr - 0.01) {
      next = Math.min(maxDpr, Math.round((cur + 0.05) * 100) / 100);
    }

    if (Math.abs(next - cur) >= 0.02) {
      currentDprRef.current = next;
      setDpr(next);
    }
  });

  return null;
}

const expDamp = (lambda: number, dt: number) => 1 - Math.exp(-lambda * dt);

function SimulationRig({
  swell,
  bathy,
  board,
  surfer,
  cameraMode,
  catchDifficulty,
  gameMode,
  simPaused = false,
  simTimeRef,
  simStateRef,
  inputRef,
  onHudSync,
}: Omit<SurfSceneProps, "showBathyGrid" | "graphicsQuality" | "compSharkUrgency">) {
  const { camera } = useThree();
  const waveClass = useMemo(() => classifyWave(swell, bathy), [swell, bathy]);
  const hudAccum = useRef(0);
  const desiredPos = useMemo(() => new Vector3(), []);
  const desiredLook = useMemo(() => new Vector3(), []);
  const currentLook = useRef(new Vector3(-102, 1.2, 34));
  const prevPhaseRef = useRef(simStateRef.current.phase);

  // Mouse-drag orbit offset around active camera preset
  const orbitOffset = useRef({ yaw: 0, pitch: 0, dragging: false, lastX: 0, lastY: 0 });

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.tagName !== "CANVAS") return;
      orbitOffset.current.dragging = true;
      orbitOffset.current.lastX = e.clientX;
      orbitOffset.current.lastY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!orbitOffset.current.dragging) return;
      const dx = e.clientX - orbitOffset.current.lastX;
      const dy = e.clientY - orbitOffset.current.lastY;
      orbitOffset.current.lastX = e.clientX;
      orbitOffset.current.lastY = e.clientY;
      orbitOffset.current.yaw = Math.max(-1.6, Math.min(1.6, orbitOffset.current.yaw - dx * 0.005));
      orbitOffset.current.pitch = Math.max(-0.45, Math.min(0.65, orbitOffset.current.pitch + dy * 0.004));
    };
    const onPointerUp = () => {
      orbitOffset.current.dragging = false;
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  useEffect(() => {
    orbitOffset.current.yaw = 0;
    orbitOffset.current.pitch = 0;
  }, [cameraMode]);

  // Priority -1: physics & camera step FIRST every frame before SurfOcean, SurferAndBoard,
  // and Sharks read simTimeRef / simStateRef (eliminates 1-frame surfer/camera jitter!).
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    let s = simStateRef.current;

    if (!simPaused) {
      simTimeRef.current += dt;
      s = stepSurferPhysics(
        simStateRef.current,
        inputRef.current,
        dt,
        simTimeRef.current,
        swell,
        bathy,
        board,
        surfer,
        waveClass,
        catchDifficulty,
        gameMode,
      );

      // Continuous Swell-Period Wave Train:
      //  - Free Surf: NEVER jump wave time or reset position — let the ocean roll seamlessly!
      //  - Comp Mode: cue a clean wave ~28m offshore when returning to lineup between turns.
      const returnedToLineup =
        prevPhaseRef.current !== "waiting" &&
        prevPhaseRef.current !== "paddling" &&
        s.phase === "waiting";

      if (gameMode === "comp" && returnedToLineup) {
        simTimeRef.current = getWaveLaunchTime(bathy, swell, s.z, 28, s.x);
      }
      prevPhaseRef.current = s.phase;
    }

    const { yaw, pitch } = orbitOffset.current;

    if (cameraMode === "left" || cameraMode === "right") {
      // ── LEFT / RIGHT DOWN-THE-LINE VIEWS (In Front of Wave, Surfer Centered!) ──
      // "right" looks down a Right wave (+X); "left" looks down a Left wave (-X).
      // Strictly user-selected — never auto-flips when carving or switching spots!
      const dirSign = cameraMode === "right" ? 1 : -1;
      const baseAzimuth = -dirSign * 1.0 + yaw;
      // Pull back & elevate smoothly on XXL 15–30ft swells so the entire towering wave wall stays framed!
      const bigWaveCam = 1.0 + Math.max(0, swell.height - 3.5) * 0.145;
      const dist = 12.2 * bigWaveCam;
      const height = 3.2 + Math.max(0, swell.height - 3.5) * 0.48;

      const camX = s.x + Math.sin(baseAzimuth) * dist;
      const camZ = s.z - Math.cos(baseAzimuth) * dist;
      const camWaterY = sampleWaveField(
        camX,
        camZ,
        simTimeRef.current,
        swell,
        bathy,
        waveClass,
        catchDifficulty === "advanced",
      ).height;
      desiredPos.set(
        camX,
        Math.max(camWaterY + 1.4, s.y + height + pitch * 9),
        camZ,
      );
      desiredLook.set(
        s.x + dirSign * 1.1,
        s.y + 0.9,
        s.z + 0.5,
      );
    } else if (cameraMode === "pov") {
      // ── SURFER POV (Wide-Angle GoPro View — Full Board & Wave Context!) ──
      const fwdX = Math.sin(s.headingRad);
      const fwdZ = -Math.cos(s.headingRad);
      const eyeHeight = 0.92 + s.standBlend * 1.12;
      const camX = s.x - fwdX * 1.45;
      const camZ = s.z - fwdZ * 1.45;
      const localWaterY = sampleWaveField(
        camX,
        camZ,
        simTimeRef.current,
        swell,
        bathy,
        waveClass,
        catchDifficulty === "advanced",
      ).height;
      const camY = Math.max(localWaterY + 0.85, s.y + eyeHeight);

      desiredPos.set(camX, camY, camZ);

      const heightRatio = Math.max(0, Math.min(1, (s.y + 0.2) / 2.2));
      const slopeRatio = Math.max(0, Math.min(1, s.localFaceSlopeDeg / 26));
      const lookDist = 13.5;
      const lookDownOffset = 2.4 + heightRatio * 2.8 + slopeRatio * 1.15;

      const lookYaw = s.headingRad + yaw;
      desiredLook.set(
        camX + Math.sin(lookYaw) * lookDist,
        camY - lookDownOffset + pitch * 8,
        camZ - Math.cos(lookYaw) * lookDist,
      );
    }

    // Frame-rate-independent exponential damping for FOV & camera follow
    if ("fov" in camera && typeof camera.fov === "number") {
      const targetFov = cameraMode === "pov" ? 78 : 54;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * expDamp(8.0, dt);
        camera.updateProjectionMatrix();
      }
    }

    const posLerp = cameraMode === "pov" ? expDamp(16.0, dt) : expDamp(5.2, dt);
    const lookLerp = cameraMode === "pov" ? expDamp(14.0, dt) : expDamp(7.0, dt);
    camera.position.lerp(desiredPos, posLerp);
    currentLook.current.lerp(desiredLook, lookLerp);
    camera.lookAt(currentLook.current);

    hudAccum.current += dt;
    if (hudAccum.current >= 0.05) {
      hudAccum.current = 0;
      onHudSync({ ...s });
    }
  }, -1);

  return null;
}

const CANVAS_CAMERA = { position: [-84, 4.5, 22] as [number, number, number], fov: 54, near: 0.2, far: 2000 };
const CANVAS_DPR: [number, number] = [1, 2];
const CANVAS_STYLE = { width: "100%", height: "100%", display: "block" } as const;
const HIGH_BLOOM = { strength: 0.22, radius: 0.42, threshold: 1.25 } as const;

// Reactive bridge into R3F's separate reconciler so <Canvas> NEVER re-renders while
// WebGPURenderer.init() is running (eliminates cold-start 300×150 canvas races & 20Hz Canvas commits!)
let latestSceneProps: SurfSceneProps | null = null;
const scenePropListeners = new Set<() => void>();
function notifySceneProps() {
  for (const fn of scenePropListeners) fn();
}
function subscribeSceneProps(fn: () => void) {
  scenePropListeners.add(fn);
  return () => {
    scenePropListeners.delete(fn);
  };
}
function getScenePropsSnapshot(): SurfSceneProps {
  return latestSceneProps!;
}

function SceneBridge() {
  const props = useSyncExternalStore(subscribeSceneProps, getScenePropsSnapshot);
  const palette = OCEAN_PRESETS[props.swell.preset];
  const [skyEnv, setSkyEnv] = useState<Texture | null>(null);

  const sunPos = useMemo<[number, number, number]>(
    () => [palette.sunDir[0] * 120, palette.sunDir[1] * 120, palette.sunDir[2] * 120],
    [palette],
  );

  const skySettings = useMemo(() => {
    switch (props.swell.preset) {
      case "golden":
        return {
          turbidity: 4.8,
          rayleigh: 2.6,
          exposure: 0.34,
          horizonCompress: 0.28,
          cloudCoverage: 0.42,
          cloudDensity: 0.66,
          cloudShadowColor: "#786c82",
          cloudLightColor: "#ffe2b8",
          groundBounceColor: "#062535",
          dirColor: "#ffdca8",
          dirIntensity: 2.6,
          ambIntensity: 0.55,
        };
      case "storm":
        return {
          turbidity: 8.5,
          rayleigh: 0.7,
          exposure: 0.16,
          horizonCompress: 0.34,
          cloudCoverage: 0.84,
          cloudDensity: 0.88,
          cloudShadowColor: "#2d3b49",
          cloudLightColor: "#9fb0bf",
          groundBounceColor: "#041820",
          dirColor: "#dbe7f2",
          dirIntensity: 1.4,
          ambIntensity: 0.72,
        };
      case "glass":
        return {
          turbidity: 1.5,
          rayleigh: 1.25,
          exposure: 0.21,
          horizonCompress: 0.22,
          cloudCoverage: 0.22,
          cloudDensity: 0.46,
          cloudShadowColor: "#7ea0c2",
          cloudLightColor: "#fffdf8",
          groundBounceColor: "#052a3b",
          dirColor: "#fff8ed",
          dirIntensity: 2.8,
          ambIntensity: 0.6,
        };
      default:
        return {
          turbidity: 2.1,
          rayleigh: 1.38,
          exposure: 0.24,
          horizonCompress: 0.24,
          cloudCoverage: 0.35,
          cloudDensity: 0.6,
          cloudShadowColor: "#6f92b5",
          cloudLightColor: "#fffcf4",
          groundBounceColor: "#052c3e",
          dirColor: "#fff7ea",
          dirIntensity: 2.8,
          ambIntensity: 0.65,
        };
    }
  }, [props.swell.preset]);

  const shapingActive = Boolean(props.shapingMode);

  return (
    <>
      <AdaptiveResolution
        graphicsQuality={props.graphicsQuality}
        shapingMode={shapingActive}
      />

      {shapingActive ? (
        <ShapingRoomScene
          board={props.board}
          cameraPreset={props.shapingCameraPreset ?? "studio"}
          cameraResetNonce={props.shapingCameraResetNonce ?? 0}
          flipped={props.shapingBoardFlipped ?? false}
          zoom={props.shapingZoom ?? 1.0}
          onZoomChange={props.onShapingZoomChange ?? (() => {})}
        />
      ) : (
        <>
          {/* Exposure-Calibrated Preetham Sky Dome + Live PMREM Environment IBL */}
          <SkyDome
            sunPosition={sunPos}
            turbidity={skySettings.turbidity}
            rayleigh={skySettings.rayleigh}
            exposure={skySettings.exposure}
            horizonCompress={skySettings.horizonCompress}
            cloudCoverage={skySettings.cloudCoverage}
            cloudDensity={skySettings.cloudDensity}
            cloudShadowColor={skySettings.cloudShadowColor}
            cloudLightColor={skySettings.cloudLightColor}
            groundBounceColor={skySettings.groundBounceColor}
            environment
            onEnvironmentReady={setSkyEnv}
          />

          <ambientLight intensity={skySettings.ambIntensity} />
          <directionalLight
            position={sunPos}
            intensity={skySettings.dirIntensity}
            color={skySettings.dirColor}
          />

          {/* Bathymetry Sandbar Seabed & Golden Beach */}
          <SeabedAndBeach
            bathy={props.bathy}
            swellHeight={props.swell.height}
            showBathyGrid={props.showBathyGrid}
          />

          {/* Unified WebGPU Ocean + Real Sky PMREM IBL + GGX Sun Glitter + Barrel Curtain */}
          <SurfOcean
            swell={props.swell}
            bathy={props.bathy}
            graphicsQuality={props.graphicsQuality}
            proRealism={props.catchDifficulty === "advanced"}
            envTexture={skyEnv}
            simPaused={props.simPaused}
            simTimeRef={props.simTimeRef}
            simStateRef={props.simStateRef}
          />

          {/* 3D Articulated Surfer + Procedurally Sculpted Surfboard + Spray */}
          <SurferAndBoard
            board={props.board}
            simStateRef={props.simStateRef}
            hideSurferBody={props.cameraMode === "pov"}
          />

          {/* Patrol & Hunter Sharks (chase straight-liners & steal your board if 30s expires!) */}
          <Sharks
            swell={props.swell}
            bathy={props.bathy}
            board={props.board}
            proRealism={props.catchDifficulty === "advanced"}
            compUrgency={props.compSharkUrgency ?? 0}
            simPaused={props.simPaused}
            simTimeRef={props.simTimeRef}
            simStateRef={props.simStateRef}
          />

          {/* Special Ocean Wildlife: Wave-Surfing Dolphins, Spy-Hopping Sea Lions & Board-Stealing Sea Otters */}
          <OceanWildlife
            swell={props.swell}
            bathy={props.bathy}
            board={props.board}
            proRealism={props.catchDifficulty === "advanced"}
            simPaused={props.simPaused}
            simTimeRef={props.simTimeRef}
            simStateRef={props.simStateRef}
          />

          {/* Physics Step + Barrel & Down-the-Line Camera Rig (priority -1: runs FIRST every frame) */}
          <SimulationRig
            swell={props.swell}
            bathy={props.bathy}
            board={props.board}
            surfer={props.surfer}
            cameraMode={props.cameraMode}
            catchDifficulty={props.catchDifficulty}
            gameMode={props.gameMode}
            simPaused={props.simPaused}
            simTimeRef={props.simTimeRef}
            simStateRef={props.simStateRef}
            inputRef={props.inputRef}
            onHudSync={props.onHudSync}
          />

          {/* High-Tier Subtle HDR Sun-Glitter & Solar Disc Bloom */}
          {props.graphicsQuality === "high" && <Effects bloom={HIGH_BLOOM} />}
        </>
      )}
    </>
  );
}

const StaticWebGPUCanvas = memo(function StaticWebGPUCanvas() {
  return (
    <Canvas
      camera={CANVAS_CAMERA}
      dpr={CANVAS_DPR}
      style={CANVAS_STYLE}
      onCreated={(state: { gl: { setSize: (w: number, h: number) => void }; camera: { aspect?: number; updateProjectionMatrix?: () => void }; size: { width: number; height: number } }) => {
        const w = state.size.width > 320 ? state.size.width : window.innerWidth;
        const h = state.size.height > 200 ? state.size.height : window.innerHeight;
        state.gl.setSize(w, h);
        if (typeof state.camera.aspect === "number") {
          state.camera.aspect = w / h;
          state.camera.updateProjectionMatrix?.();
        }
      }}
    >
      <SceneBridge />
    </Canvas>
  );
});

export function SurfScene(props: SurfSceneProps) {
  latestSceneProps = props;
  useEffect(() => {
    notifySceneProps();
  });

  return (
    <WebGPUErrorBoundary>
      <StaticWebGPUCanvas />
    </WebGPUErrorBoundary>
  );
}
