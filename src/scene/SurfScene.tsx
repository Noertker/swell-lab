import { Component, type ReactNode, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Canvas, Sky } from "@threegpu/fiber";
import { Vector3 } from "three/webgpu";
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
import { getLineupSpawn, getWaveLaunchTime, stepSurferPhysics } from "../sim/surfPhysics";
import { OCEAN_PRESETS, SurfOcean } from "./SurfOcean";
import { SeabedAndBeach } from "./SeabedAndBeach";
import { Sharks } from "./Sharks";
import { SurferAndBoard } from "./SurferAndBoard";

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

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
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

    // Fixed camera side based ONLY on the reef bathymetry (NEVER flips when the surfer carves!)
    const reefSide = bathy.shape === "left-reef" ? -1 : 1;

    const { yaw, pitch } = orbitOffset.current;

    if (cameraMode === "barrel") {
      // ── BARREL VIEW (Steady Shoulder Water-Housing — In Front of Wave) ──
      // Rock-solid angle on the open-shoulder shoreward side looking back into the
      // curling barrel & surfer. Never switches sides when you carve or snap!
      const baseAngle = reefSide * 1.15 + yaw;
      const dist = 16.5;
      const height = 3.2;

      desiredPos.set(
        s.x + Math.sin(baseAngle) * dist,
        Math.max(1.5, s.y + height + pitch * 10),
        s.z - Math.cos(baseAngle) * dist * 0.65 - 3.2,
      );
      desiredLook.set(
        s.x - reefSide * 1.8,
        s.y + 1.1,
        s.z + 2.4,
      );
    } else if (cameraMode === "downline") {
      // ── DOWN THE LINE (In front of the wave, surfer centered, looking down the wall!) ──
      // Positioned on the open shoreward/trailing side looking straight THROUGH the surfer
      // down the peeling wave wall so the surfer stays centered and the wave never blocks view!
      const baseAzimuth = reefSide * -1.0 + yaw; // trailing shoreward diagonal looking down the line
      const dist = 12.2;
      const height = 3.2;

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
      // Aim right through the surfer so they stay centered while the open wall stretches down the line!
      desiredLook.set(
        s.x + reefSide * 1.1,
        s.y + 0.9,
        s.z + 0.5,
      );
    } else if (cameraMode === "pov") {
      // ── SURFER POV (Wide-Angle GoPro View — Pulled Slightly Back for Full Board & Wave Context!) ──
      // Wide 78° FOV and slightly zoomed-out tail-mount/over-shoulder perspective so you clearly see
      // your whole surfboard, rails, curling barrel ceiling, and the steep wave wall down the line!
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

      // Look smoothly over the board nose & down the steep face, pitching downward higher on the crest!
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

    // Smoothly widen FOV to 78° in Surfer POV (GoPro wide-angle!) and return to 54° in external views
    if ("fov" in camera && typeof camera.fov === "number") {
      const targetFov = cameraMode === "pov" ? 78 : 54;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
        camera.updateProjectionMatrix();
      }
    }

    const posLerp = cameraMode === "pov" ? Math.min(1, dt * 16) : Math.min(1, dt * 5.2);
    const lookLerp = cameraMode === "pov" ? Math.min(1, dt * 14) : Math.min(1, dt * 7.0);
    camera.position.lerp(desiredPos, posLerp);
    currentLook.current.lerp(desiredLook, lookLerp);
    camera.lookAt(currentLook.current);

    hudAccum.current += dt;
    if (hudAccum.current >= 0.05) {
      hudAccum.current = 0;
      onHudSync({ ...s });
    }
  });

  return null;
}

export function SurfScene(props: SurfSceneProps) {
  const palette = OCEAN_PRESETS[props.swell.preset];
  const sunPos = useMemo<[number, number, number]>(
    () => [palette.sunDir[0] * 120, palette.sunDir[1] * 120, palette.sunDir[2] * 120],
    [palette],
  );

  const skySettings = useMemo(() => {
    switch (props.swell.preset) {
      case "golden":
        return { turbidity: 5.5, rayleigh: 2.8, cloudCoverage: 0.35, cloudDensity: 0.45, dirIntensity: 2.6, ambIntensity: 0.55 };
      case "storm":
        return { turbidity: 9.0, rayleigh: 0.6, cloudCoverage: 0.82, cloudDensity: 0.78, dirIntensity: 1.4, ambIntensity: 0.75 };
      case "glass":
        return { turbidity: 1.4, rayleigh: 1.2, cloudCoverage: 0.16, cloudDensity: 0.3, dirIntensity: 2.8, ambIntensity: 0.6 };
      default:
        return { turbidity: 2.2, rayleigh: 1.35, cloudCoverage: 0.32, cloudDensity: 0.4, dirIntensity: 2.8, ambIntensity: 0.65 };
    }
  }, [props.swell.preset]);

  const dprSetting: number | [number, number] =
    props.graphicsQuality === "low" ? 1 : props.graphicsQuality === "med" ? [1, 1.5] : [1, 2];

  return (
    <WebGPUErrorBoundary>
      <Canvas
        camera={{ position: [-84, 4.5, 22], fov: 54, near: 0.2, far: 2000 }}
        dpr={dprSetting}
        style={{ width: "100%", height: "100%", display: "block" }}
      >
        {/* ThreeGPU Atmospheric Sky + Live PMREM Environment IBL */}
        <Sky
          sunPosition={sunPos}
          turbidity={skySettings.turbidity}
          rayleigh={skySettings.rayleigh}
          cloudCoverage={skySettings.cloudCoverage}
          cloudDensity={skySettings.cloudDensity}
          environment
        />

        <ambientLight intensity={skySettings.ambIntensity} />
        <directionalLight position={sunPos} intensity={skySettings.dirIntensity} color="#fff7ea" />

        {/* Bathymetry Sandbar Seabed & Golden Beach */}
        <SeabedAndBeach bathy={props.bathy} showBathyGrid={props.showBathyGrid} />

        {/* Simplified Calm ThreeGPU Ocean + Ultra-Dense Single Hero Wave & Barrel Spray */}
        <SurfOcean
          swell={props.swell}
          bathy={props.bathy}
          graphicsQuality={props.graphicsQuality}
          proRealism={props.catchDifficulty === "advanced"}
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
          simTimeRef={props.simTimeRef}
          simStateRef={props.simStateRef}
        />

        {/* Physics Step + Barrel & Down-the-Line Camera Rig */}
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
      </Canvas>
    </WebGPUErrorBoundary>
  );
}
