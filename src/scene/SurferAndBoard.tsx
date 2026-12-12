import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
} from "three/webgpu";
import type { BoardConfig, SurferSimState } from "../sim/types";
import { SurfboardMesh } from "./boardGeometry";

interface SurferAndBoardProps {
  board: BoardConfig;
  simStateRef: React.MutableRefObject<SurferSimState>;
  hideSurferBody?: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface SprayParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

const SPRAY_COUNT = 72;

export function SurferAndBoard({
  board,
  simStateRef,
  hideSurferBody = false,
}: SurferAndBoardProps) {
  const rootRef = useRef<Group>(null);
  const boardGroupRef = useRef<Group>(null);
  const surferRigRef = useRef<Group>(null);
  const pelvisRef = useRef<Group>(null);
  const spineRef = useRef<Group>(null);
  const headRef = useRef<Group>(null);

  // 2-segment arms (shoulder -> elbow -> hand)
  const leftUpperArmRef = useRef<Group>(null);
  const leftForearmRef = useRef<Group>(null);
  const rightUpperArmRef = useRef<Group>(null);
  const rightForearmRef = useRef<Group>(null);

  // 2-segment legs (hip -> knee -> foot)
  const leftThighRef = useRef<Group>(null);
  const leftShinRef = useRef<Group>(null);
  const rightThighRef = useRef<Group>(null);
  const rightShinRef = useRef<Group>(null);

  const sprayRef = useRef<InstancedMesh>(null);

  // Smooth continuous paddle-stroke cycle values for left & right arms
  const leftStrokePhaseRef = useRef(0);
  const rightStrokePhaseRef = useRef(0);

  const boardLengthM = board.lengthFt * 0.3048 * 1.18;

  const particles = useRef<SprayParticle[]>(
    Array.from({ length: SPRAY_COUNT }, () => ({
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 0.6,
      scale: 0.1,
    })),
  );
  const spawnCursor = useRef(0);
  const dummyMat = useMemo(() => new Matrix4(), []);
  const dummyPos = useMemo(() => new Vector3(), []);
  const dummyQuat = useMemo(() => new Quaternion(), []);
  const dummyScale = useMemo(() => new Vector3(), []);

  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05);
    const s = simStateRef.current;

    const isWipeout = s.phase === "wipeout";
    const isHoldDown = isWipeout && s.wipeoutHoldDown;
    const totalWipeDur = Math.max(1.2, s.wipeoutDurationSec || 2.4);
    const wipeElapsed = isWipeout ? Math.max(0, totalWipeDur - s.recoveryTimer) : 0;
    const wipeProg = isWipeout ? Math.min(1, Math.max(0, wipeElapsed / totalWipeDur)) : 0;
    // Standard wipeout settles in final 35%; hold-down tumbles continuously while submerged, then rights in last 0.85s!
    const holdDownFade = isHoldDown
      ? Math.min(1, Math.max(0, s.recoveryTimer / 0.85)) * Math.min(1, wipeElapsed / 0.25)
      : 0;
    const wipeSettle = wipeProg < 0.65 ? wipeProg / 0.65 : Math.max(0, 1 - (wipeProg - 0.65) / 0.35);

    const airBlend = Math.min(1, Math.max(0, s.airHeightM / 0.45)) * (1 - (isWipeout ? 1 : 0));
    const airTweakPitch = airBlend * s.airPitchTweak;
    const airTweakRoll = airBlend * s.airRollTweak;

    if (boardGroupRef.current) {
      boardGroupRef.current.visible = !s.boardStolen;
    }

    // Turtle Roll (>46L boards): smoothly flip board + surfer 180° upside-down so fins point skyward!
    const turtleRollRad =
      !isWipeout && board.volumeL > 46 && s.duckDiveDepth > 0.02
        ? Math.min(1, s.duckDiveDepth / 0.45) * (1 - s.standBlend) * Math.PI
        : 0;

    if (rootRef.current) {
      rootRef.current.position.set(s.x, s.y, s.z);
      rootRef.current.rotation.order = "YXZ";
      if (isHoldDown) {
        // Multi-axis washing-machine board tumble underwater, smoothly righting as you surface!
        rootRef.current.rotation.y =
          -s.headingRad + Math.sin(wipeElapsed * 2.9) * 1.35 * holdDownFade;
        rootRef.current.rotation.x =
          s.pitchRad + Math.sin(wipeElapsed * 4.8) * 1.95 * holdDownFade;
        rootRef.current.rotation.z =
          -s.rollRad + Math.cos(wipeElapsed * 5.6) * 2.85 * holdDownFade;
      } else {
        rootRef.current.rotation.y = -s.headingRad + s.airSpinRad + s.revertSpinRad;
        rootRef.current.rotation.x = s.pitchRad + airTweakPitch + wipeSettle * 1.45;
        rootRef.current.rotation.z = -s.rollRad - airTweakRoll + wipeSettle * 3.1 + turtleRollRad;
      }
    }

    // ── Natural 2-Segment Articulated Surfer Animation ─────────────────────
    // sb = 0: Prone paddling lying flat along board stringer (nose = -Z, tail = +Z)
    // sb = 1: Athletic regular-stance surf crouch (feet planted on deck, knees bent!)
    const sb = s.standBlend;
    const smoothSb = sb * sb * (3 - 2 * sb);
    const snapArc = smoothSb > 0.35 && s.snapPulse > 0.01 ? Math.sin(s.snapPulse * Math.PI) : 0;
    const bt = smoothSb > 0.35 ? s.bottomTurnDepth : 0; // 0..1 deep bottom-turn compression!
    const stall = smoothSb > 0.35 ? s.stallBlend : 0; // 0..1 barrel hand-drag stall!
    const inBarrelTuck = smoothSb > 0.35 && (s.inBarrel || stall > 0.25) ? 0.5 : 0;
    const railDir = s.railLean >= 0 ? 1 : -1;
    const pumpSquat =
      smoothSb > 0.35 && (s.pumpPulse > 0.01 || snapArc > 0.01 || inBarrelTuck > 0 || airBlend > 0.05)
        ? Math.min(1, Math.sin(s.pumpPulse * Math.PI) + snapArc * 0.45 + inBarrelTuck + airBlend * 0.85)
        : 0;
    const carveLean = s.rollRad * smoothSb;

    // Smoothly drive alternating left/right paddle strokes when paddling or bursting
    const leftActive = s.strokeSide === -1 && s.strokePulse > 0.05;
    const rightActive = s.strokeSide === 1 && s.strokePulse > 0.05;
    leftStrokePhaseRef.current = lerp(
      leftStrokePhaseRef.current,
      leftActive ? s.strokePulse : 0,
      Math.min(1, dt * 14),
    );
    rightStrokePhaseRef.current = lerp(
      rightStrokePhaseRef.current,
      rightActive ? s.strokePulse : 0,
      Math.min(1, dt * 14),
    );
    const lStroke = s.duckDiveDepth > 0.1 ? 0 : leftStrokePhaseRef.current;
    const rStroke = s.duckDiveDepth > 0.1 ? 0 : rightStrokePhaseRef.current;
    const dd = Math.min(1, s.duckDiveDepth / 1.1) * (1 - smoothSb);

    // Surfer root orientation on board deck:
    // Prone: aligned straight down the stringer (yaw = 0, centered over buoyancy sweet spot z = 0.06)
    // Standing: regular-stance surf crouch (yaw = -1.18 rad), shifted aft so the back foot (right bootie,
    //   +0.27m aft of pelvis) sits DEAD-CENTER on the tail traction pad (z = boardLengthM * 0.32)!
    const standRigZ = boardLengthM * 0.32 - 0.27;
    if (surferRigRef.current) {
      surferRigRef.current.visible = !hideSurferBody;
      if (isHoldDown) {
        // Tumbling underwater tethered near the board by the leash, then climbing smoothly back onto deck!
        surferRigRef.current.position.set(
          Math.sin(wipeElapsed * 3.8) * 1.15 * holdDownFade,
          0.04 + Math.cos(wipeElapsed * 4.6) * 0.42 * holdDownFade - 0.22 * holdDownFade,
          lerp(0.06, standRigZ, smoothSb) + Math.cos(wipeElapsed * 3.1) * 0.85 * holdDownFade,
        );
        surferRigRef.current.rotation.set(
          Math.sin(wipeElapsed * 5.8) * 2.9 * holdDownFade,
          lerp(0, -1.18, smoothSb) + Math.cos(wipeElapsed * 4.2) * 2.4 * holdDownFade,
          Math.sin(wipeElapsed * 6.4) * 2.7 * holdDownFade,
        );
      } else if (isWipeout) {
        // Knocked off the board into the whitewater, then smoothly bobs back onto the deck!
        surferRigRef.current.position.set(
          wipeSettle * 1.05,
          0.04 + Math.sin(wipeSettle * Math.PI) * 0.45 - wipeSettle * 0.38,
          lerp(0.06, standRigZ, smoothSb) - wipeSettle * 0.55,
        );
        surferRigRef.current.rotation.set(
          wipeSettle * 2.8,
          lerp(0, -1.18, smoothSb) + wipeSettle * 1.8,
          wipeSettle * 2.3,
        );
      } else {
        surferRigRef.current.position.set(0, 0.04, lerp(0.06, standRigZ, smoothSb));
        surferRigRef.current.rotation.set(0, lerp(0, -1.18, smoothSb), 0);
      }
    }

    // Pelvis height & inward wave lean:
    // During a deep bottom turn, hips drop LOW into a coiled spring and weight shifts INWARD over the buried rail!
    // In regular stance (-1.18 rad), board right rail (+X_b) maps to surfer -Z_s (frontside toes),
    // and board left rail (-X_b) maps to surfer +Z_s (backside heels).
    const frontsideBT = bt * (railDir > 0 ? 1 : 0);
    const backsideBT = bt * (railDir < 0 ? 1 : 0);

    if (pelvisRef.current) {
      const standPelvisY = 0.70 - pumpSquat * 0.12 - bt * 0.21;
      const inwardShiftZ = -bt * railDir * 0.1 - carveLean * 0.05; // shifts weight onto the buried rail (keeps booties on deck)
      const inwardShiftX = bt * railDir * 0.03;
      pelvisRef.current.position.set(
        lerp(0, inwardShiftX, smoothSb),
        lerp(0.13, standPelvisY, smoothSb),
        lerp(0.12, 0.02 + inwardShiftZ, smoothSb),
      );
      pelvisRef.current.rotation.set(
        // Negative X tilts +Y toward -Z_s (+X_b right rail); Positive X tilts toward +Z_s (-X_b left rail)
        lerp(0, -carveLean * 0.18 - frontsideBT * 0.24 + backsideBT * 0.16, smoothSb),
        lerp(0, -bt * railDir * 0.14 - snapArc * s.snapDir * 0.16, smoothSb),
        lerp(0, -bt * 0.08, smoothSb),
      );
    }

    // Upper body / Spine:
    // Deep bottom turn: low coiled torso hinged deeply into the carve, shoulders rotating smoothly
    // toward the wave wall to project power straight up toward the lip!
    if (spineRef.current) {
      const breathe = Math.sin(clock.elapsedTime * 2.2) * 0.03;
      // Tuck chest tight & flat to the deck during Duck Dive!
      const proneArch = -1.34 + (s.isBursting ? 0.08 : 0) - dd * 0.22 + breathe;
      // Frontside BT: deep forward chest-over-toes hinge (-0.68 rad) leaning into wave!
      // Backside BT: athletic forward crouch (-0.42 rad) while hips lean heelside & shoulders open into wave!
      const standHinge = -0.22 - pumpSquat * 0.18 - frontsideBT * 0.46 - backsideBT * 0.22;
      spineRef.current.rotation.order = "YXZ";
      spineRef.current.rotation.x = lerp(proneArch, standHinge, smoothSb);
      spineRef.current.rotation.y = lerp(
        (rStroke - lStroke) * 0.14,
        0.42 - s.railLean * (0.26 + bt * 0.38) - snapArc * s.snapDir * 0.34,
        smoothSb,
      );
      // Subtle forward compression down the line into the bottom-turn arc
      spineRef.current.rotation.z = lerp(0, 0.08 * frontsideBT - 0.14 * backsideBT, smoothSb);
    }

    // Head:
    // During deep bottom turn, lifts chin & locks eyes UP toward the lip target for the upcoming top turn!
    if (headRef.current) {
      headRef.current.rotation.order = "YXZ";
      headRef.current.rotation.x = lerp(1.12, 0.16 + pumpSquat * 0.12 + frontsideBT * 0.42 + backsideBT * 0.24, smoothSb);
      headRef.current.rotation.y = lerp(0, 0.72 + bt * railDir * 0.22 - snapArc * s.snapDir * 0.18, smoothSb);
    }

    // ── 2-Segment Legs (Wide Athletic Surf Stance — Back Foot Planted on Tail Traction Pad!) ────
    const kickAmp = s.isBursting ? 0.24 : s.phase === "paddling" ? 0.1 : 0.025;
    const kick = Math.sin(clock.elapsedTime * (s.isBursting ? 15 : 6)) * kickAmp;

    if (leftThighRef.current && leftShinRef.current) {
      // Front leg (leading toward nose): strong athletic bend absorbing bottom-turn G-force
      leftThighRef.current.rotation.order = "ZXY";
      leftThighRef.current.rotation.x = lerp(
        -1.5 + kick * 0.4,
        0.56 + pumpSquat * 0.26 + bt * 0.5,
        smoothSb,
      );
      leftThighRef.current.rotation.z = lerp(-0.06, -0.42 - pumpSquat * 0.04 - bt * 0.08, smoothSb);
      leftThighRef.current.rotation.y = lerp(0, -0.1 - bt * 0.08, smoothSb);

      leftShinRef.current.rotation.x = lerp(
        0.24 + Math.max(0, kick),
        -0.96 - pumpSquat * 0.48 - bt * 0.92,
        smoothSb,
      );
      leftShinRef.current.rotation.z = lerp(0, 0.26 + bt * 0.06, smoothSb);
    }

    if (rightThighRef.current && rightShinRef.current) {
      // Back leg (planted dead-center on tail traction pad): drop-knee compression drives rail & fins!
      rightThighRef.current.rotation.order = "ZXY";
      // Back knee drives onto the tail pad during Duck Dive to sink the board under the lip!
      rightThighRef.current.rotation.x = lerp(
        -1.5 - kick * 0.4 + dd * 0.65,
        0.52 + pumpSquat * 0.28 + bt * 0.56,
        smoothSb,
      );
      rightThighRef.current.rotation.z = lerp(0.06, 0.42 + pumpSquat * 0.04 + bt * 0.04, smoothSb);
      rightThighRef.current.rotation.y = lerp(0, 0.14 + frontsideBT * 0.28 + backsideBT * 0.12, smoothSb);

      rightShinRef.current.rotation.x = lerp(
        0.24 + Math.max(0, -kick) - dd * 0.95,
        -0.92 - pumpSquat * 0.5 - bt * 0.98,
        smoothSb,
      );
      rightShinRef.current.rotation.z = lerp(0, -0.26 - bt * 0.04, smoothSb);
    }

    // ── 2-Segment Arms (Inside Hand Drops Low to Graze Wave Face; Lead Arm Points to Lip!) ──
    if (leftUpperArmRef.current && leftForearmRef.current) {
      // During Duck Dive, both arms brace firmly down onto the rails to sink the nose!
      const proneShoulderX = 0.65 + lStroke * 1.65 + dd * 0.55;
      const proneShoulderZ = -0.34 - lStroke * 0.32 + dd * 0.16;
      const proneElbowX = 0.72 + lStroke * 0.38 - dd * 0.45;

      // Frontside BT: leading left arm reaches forward & UP pointing toward the lip section!
      // Backside BT: leading left arm drops low toward the inside left rail / wave wall!
      const standShoulderX = 0.36 + pumpSquat * 0.42 + frontsideBT * 0.42 + backsideBT * 0.56;
      const standShoulderZ = -0.68 - pumpSquat * 0.14 - frontsideBT * 0.52 + backsideBT * 0.32;
      const standElbowX = 0.72 + pumpSquat * 0.28 - frontsideBT * 0.32 - backsideBT * 0.44;

      leftUpperArmRef.current.rotation.order = "ZXY";
      leftUpperArmRef.current.rotation.x = lerp(proneShoulderX, standShoulderX, smoothSb);
      leftUpperArmRef.current.rotation.z = lerp(proneShoulderZ, standShoulderZ, smoothSb);
      leftForearmRef.current.rotation.x = lerp(proneElbowX, standElbowX, smoothSb);
    }

    if (rightUpperArmRef.current && rightForearmRef.current) {
      const proneShoulderX = 0.65 + rStroke * 1.65 + dd * 0.55;
      const proneShoulderZ = 0.34 + rStroke * 0.32 - dd * 0.16;
      const proneElbowX = 0.72 + rStroke * 0.38 - dd * 0.45;

      // Frontside BT: trailing/inside right hand drops LOW & extends forward to skim/graze the glassy wave face!
      // Barrel Stall (Hold S / ↓) or Mid-Air Rail Grab: trailing hand reaches down to grab rail / wave face!
      const standShoulderX =
        -0.14 + pumpSquat * 0.38 + frontsideBT * 0.96 + backsideBT * 0.44 + stall * 0.88 + airBlend * 0.95;
      const standShoulderZ =
        0.74 + pumpSquat * 0.16 - frontsideBT * 0.48 + backsideBT * 0.46 - stall * 0.32 - airBlend * 0.42;
      const standElbowX =
        0.66 + pumpSquat * 0.26 - frontsideBT * 0.46 - backsideBT * 0.16 - stall * 0.45 - airBlend * 0.32;

      rightUpperArmRef.current.rotation.order = "ZXY";
      rightUpperArmRef.current.rotation.x = lerp(proneShoulderX, standShoulderX, smoothSb);
      rightUpperArmRef.current.rotation.z = lerp(proneShoulderZ, standShoulderZ, smoothSb);
      rightForearmRef.current.rotation.x = lerp(proneElbowX, standElbowX, smoothSb);
    }

    // Emit & step water spray particles
    if (sprayRef.current) {
      const emitCount =
        s.sprayIntensity > 0.12 ? Math.ceil(s.sprayIntensity * (s.phase === "riding" ? 3 : 2)) : 0;

      const fwdX = Math.sin(s.headingRad);
      const fwdZ = -Math.cos(s.headingRad);
      const rightX = Math.cos(s.headingRad);
      const rightZ = Math.sin(s.headingRad);

      for (let e = 0; e < emitCount; e++) {
        const p = particles.current[spawnCursor.current];
        spawnCursor.current = (spawnCursor.current + 1) % SPRAY_COUNT;

        if (s.phase === "riding") {
          const sideSign = s.rollRad >= 0 ? -1 : 1;
          p.x = s.x - fwdX * (boardLengthM * 0.45) + rightX * sideSign * 0.35;
          p.y = s.y + 0.08;
          p.z = s.z - fwdZ * (boardLengthM * 0.45) + rightZ * sideSign * 0.35;
          p.vx = -fwdX * (1.2 + Math.random() * 1.8) + rightX * sideSign * (1.4 + Math.random() * 1.8);
          p.vy = 1.6 + Math.random() * 2.1 * s.sprayIntensity;
          p.vz = -fwdZ * (1.2 + Math.random() * 1.8) + rightZ * sideSign * (1.4 + Math.random() * 1.8);
          p.maxLife = 0.42 + Math.random() * 0.25;
          p.scale = 0.12 + Math.random() * 0.16;
        } else if (s.phase === "wipeout") {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.5 + Math.random() * 3.0;
          p.x = s.x + Math.cos(ang) * 0.5;
          p.y = s.y + 0.25;
          p.z = s.z + Math.sin(ang) * 0.5;
          p.vx = Math.cos(ang) * spd;
          p.vy = 2.6 + Math.random() * 2.8;
          p.vz = Math.sin(ang) * spd;
          p.maxLife = 0.55 + Math.random() * 0.3;
          p.scale = 0.18 + Math.random() * 0.22;
        } else {
          const sideSign = s.strokeSide;
          p.x = s.x + rightX * sideSign * 0.55 + (Math.random() - 0.5) * 0.3;
          p.y = s.y + 0.05;
          p.z = s.z + rightZ * sideSign * 0.55 + (Math.random() - 0.5) * 0.3;
          p.vx = -fwdX * (1.0 + Math.random() * 1.4) + rightX * sideSign * (0.7 + Math.random() * 1.1);
          p.vy = 1.1 + Math.random() * 1.5 * s.sprayIntensity;
          p.vz = -fwdZ * (1.0 + Math.random() * 1.4) + rightZ * sideSign * (0.7 + Math.random() * 1.1);
          p.maxLife = 0.34 + Math.random() * 0.2;
          p.scale = 0.09 + Math.random() * 0.12;
        }
        p.life = p.maxLife;
      }

      for (let i = 0; i < SPRAY_COUNT; i++) {
        const p = particles.current[i];
        if (p.life > 0) {
          p.life -= dt;
          p.vy -= 8.8 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const frac = Math.max(0, p.life / p.maxLife);
          const sc = p.scale * (0.45 + 0.75 * frac);
          dummyPos.set(p.x, p.y, p.z);
          dummyScale.set(sc, sc, sc);
        } else {
          dummyPos.set(0, -30, 0);
          dummyScale.set(0.001, 0.001, 0.001);
        }
        dummyMat.compose(dummyPos, dummyQuat, dummyScale);
        sprayRef.current.setMatrixAt(i, dummyMat);
      }
      sprayRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <>
      {/* Surfer + Surfboard Root */}
      <group ref={rootRef}>
        {/* Surfboard + Traction Pad + Fins (hidden when a shark steals your board!) */}
        <group ref={boardGroupRef}>
          <SurfboardMesh board={board} />
        </group>

        {/* Articulated 2-Segment 3D Surfer (hidden in First-Person POV so head never clips lens!) */}
        <group ref={surferRigRef} visible={!hideSurferBody}>
          <group ref={pelvisRef}>
            {/* Hips / Boardshorts Pelvis */}
            <mesh position={[0, 0.02, 0]} castShadow>
              <capsuleGeometry args={[0.125, 0.06, 8, 12]} />
              <meshStandardMaterial color="#0f172a" roughness={0.62} />
            </mesh>

            {/* ── Upper Body (Spine -> Shoulders/Arms + Head) ── */}
            <group ref={spineRef} position={[0, 0.06, 0]}>
              {/* Lower Torso / Waist */}
              <mesh position={[0, 0.14, 0]} castShadow>
                <cylinderGeometry args={[0.145, 0.122, 0.24, 12]} />
                <meshStandardMaterial color="#111827" roughness={0.55} />
              </mesh>
              {/* Athletic Chest / Shoulders */}
              <mesh position={[0, 0.34, 0]} castShadow>
                <capsuleGeometry args={[0.15, 0.14, 8, 12]} />
                <meshStandardMaterial color="#0e7490" roughness={0.48} />
              </mesh>
              {/* Shoulder Cap Bar */}
              <mesh position={[0, 0.42, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
                <capsuleGeometry args={[0.075, 0.28, 6, 10]} />
                <meshStandardMaterial color="#111827" roughness={0.55} />
              </mesh>

              {/* Neck + Head */}
              <group ref={headRef} position={[0, 0.51, 0]}>
                <mesh position={[0, 0.04, 0]}>
                  <cylinderGeometry args={[0.048, 0.056, 0.09, 10]} />
                  <meshStandardMaterial color="#d8a27c" roughness={0.62} />
                </mesh>
                <mesh position={[0, 0.15, 0.01]} castShadow>
                  <sphereGeometry args={[0.115, 14, 14]} />
                  <meshStandardMaterial color="#d8a27c" roughness={0.62} />
                </mesh>
                {/* Hair */}
                <mesh position={[0, 0.185, -0.01]}>
                  <sphereGeometry args={[0.118, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.56]} />
                  <meshStandardMaterial color="#2b1e16" roughness={0.85} />
                </mesh>
              </group>

              {/* Left Arm (Shoulder -> Elbow -> Forearm & Hand) */}
              <group ref={leftUpperArmRef} position={[-0.21, 0.42, 0]}>
                <mesh position={[0, -0.14, 0]} castShadow>
                  <capsuleGeometry args={[0.052, 0.2, 6, 10]} />
                  <meshStandardMaterial color="#1f2937" roughness={0.55} />
                </mesh>
                <group ref={leftForearmRef} position={[0, -0.28, 0]}>
                  <mesh position={[0, -0.13, 0]} castShadow>
                    <capsuleGeometry args={[0.044, 0.19, 6, 10]} />
                    <meshStandardMaterial color="#1f2937" roughness={0.55} />
                  </mesh>
                  <mesh position={[0, -0.27, 0]}>
                    <sphereGeometry args={[0.045, 8, 8]} />
                    <meshStandardMaterial color="#d8a27c" roughness={0.65} />
                  </mesh>
                </group>
              </group>

              {/* Right Arm (Shoulder -> Elbow -> Forearm & Hand) */}
              <group ref={rightUpperArmRef} position={[0.21, 0.42, 0]}>
                <mesh position={[0, -0.14, 0]} castShadow>
                  <capsuleGeometry args={[0.052, 0.2, 6, 10]} />
                  <meshStandardMaterial color="#1f2937" roughness={0.55} />
                </mesh>
                <group ref={rightForearmRef} position={[0, -0.28, 0]}>
                  <mesh position={[0, -0.13, 0]} castShadow>
                    <capsuleGeometry args={[0.044, 0.19, 6, 10]} />
                    <meshStandardMaterial color="#1f2937" roughness={0.55} />
                  </mesh>
                  <mesh position={[0, -0.27, 0]}>
                    <sphereGeometry args={[0.045, 8, 8]} />
                    <meshStandardMaterial color="#d8a27c" roughness={0.65} />
                  </mesh>
                </group>
              </group>
            </group>

            {/* ── Lower Body (Separate from Spine so Feet Stay Planted on Deck!) ── */}
            {/* Left Leg (Hip -> Knee -> Shin & Bootie Foot) */}
            <group ref={leftThighRef} position={[-0.095, -0.02, 0]}>
              <mesh position={[0, -0.18, 0]} castShadow>
                <capsuleGeometry args={[0.068, 0.26, 6, 10]} />
                <meshStandardMaterial color="#0f172a" roughness={0.58} />
              </mesh>
              <group ref={leftShinRef} position={[0, -0.36, 0]}>
                <mesh position={[0, -0.17, 0]} castShadow>
                  <capsuleGeometry args={[0.054, 0.26, 6, 10]} />
                  <meshStandardMaterial color="#111827" roughness={0.58} />
                </mesh>
                <mesh position={[0, -0.34, -0.04]}>
                  <boxGeometry args={[0.09, 0.055, 0.18]} />
                  <meshStandardMaterial color="#090d16" roughness={0.75} />
                </mesh>
              </group>
            </group>

            {/* Right Leg (Hip -> Knee -> Shin & Bootie Foot) */}
            <group ref={rightThighRef} position={[0.095, -0.02, 0]}>
              <mesh position={[0, -0.18, 0]} castShadow>
                <capsuleGeometry args={[0.068, 0.26, 6, 10]} />
                <meshStandardMaterial color="#0f172a" roughness={0.58} />
              </mesh>
              <group ref={rightShinRef} position={[0, -0.36, 0]}>
                <mesh position={[0, -0.17, 0]} castShadow>
                  <capsuleGeometry args={[0.054, 0.26, 6, 10]} />
                  <meshStandardMaterial color="#111827" roughness={0.58} />
                </mesh>
                <mesh position={[0, -0.34, -0.04]}>
                  <boxGeometry args={[0.09, 0.055, 0.18]} />
                  <meshStandardMaterial color="#090d16" roughness={0.75} />
                </mesh>
              </group>
            </group>
          </group>
        </group>
      </group>

      {/* Dynamic Water Spray & Foam Particles */}
      <instancedMesh ref={sprayRef} args={[undefined, undefined, SPRAY_COUNT]} frustumCulled={false}>
        <sphereGeometry args={[1, 6, 6]} />
        <meshBasicMaterial color="#f8fdff" transparent opacity={0.85} />
      </instancedMesh>
    </>
  );
}
