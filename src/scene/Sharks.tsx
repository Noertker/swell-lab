import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Group } from "three/webgpu";
import type {
  BathymetryConfig,
  BoardConfig,
  SurferSimState,
  SwellConfig,
} from "../sim/types";
import { classifyWave, sampleWaveField } from "../sim/waveField";

interface SharksProps {
  swell: SwellConfig;
  bathy: BathymetryConfig;
  board: BoardConfig;
  proRealism: boolean;
  compUrgency: number; // 0..1 when 30s Comp pop-up clock is under 9s
  simPaused?: boolean;
  simTimeRef: React.MutableRefObject<number>;
  simStateRef: React.MutableRefObject<SurferSimState>;
}

/**
 * Reusable articulated 3D Shark (nose points toward -Z, tail toward +Z):
 *  - Sleek slate-gray back + white belly + pointed snout + dark eyes
 *  - Tall iconic curved dorsal fin that slices visibly above the wave surface
 *  - Swept pectoral fins + animated swishing crescent tail fin
 *  - Optional stolen surfboard clamped horizontally in the shark's jaws!
 */
function SharkRig({
  rootRef,
  tailRef,
  jawRef,
  stolenBoardRef,
  boardColor,
  scale = 1,
}: {
  rootRef: React.RefObject<Group | null>;
  tailRef: React.RefObject<Group | null>;
  jawRef?: React.RefObject<Group | null>;
  stolenBoardRef?: React.RefObject<Group | null>;
  boardColor: string;
  scale?: number;
}) {
  return (
    <group ref={rootRef} scale={[scale, scale, scale]}>
      {/* Main Torpedo Body (slate-blue shark skin) */}
      <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.42, 1.38, 0.38]}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshStandardMaterial color="#4a6073" roughness={0.32} metalness={0.08} />
      </mesh>

      {/* White Underbelly */}
      <mesh position={[0, -0.14, 0.04]} rotation={[Math.PI / 2, 0, 0]} scale={[0.34, 1.12, 0.25]}>
        <sphereGeometry args={[1, 14, 10]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.4} />
      </mesh>

      {/* Pointed Snout */}
      <mesh position={[0, 0.04, -1.35]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.32, 0.56, 0.24]}>
        <coneGeometry args={[1, 1.2, 12]} />
        <meshStandardMaterial color="#4a6073" roughness={0.3} />
      </mesh>

      {/* Animated Lower Jaw (opens wide & chomps on the stolen surfboard!) */}
      <group ref={jawRef} position={[0, -0.14, -0.92]}>
        <mesh position={[0, -0.04, -0.22]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.24, 0.42, 0.14]}>
          <coneGeometry args={[1, 1.0, 10]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.45} />
        </mesh>
        {/* Playful row of bright white teeth */}
        <mesh position={[0, 0.02, -0.28]} scale={[0.26, 0.06, 0.22]}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#ffffff" roughness={0.25} />
        </mesh>
      </group>

      {/* Glossy Black Eyes */}
      <mesh position={[0.24, 0.08, -1.06]}>
        <sphereGeometry args={[0.055, 8, 8]} />
        <meshStandardMaterial color="#0b0f19" roughness={0.1} />
      </mesh>
      <mesh position={[-0.24, 0.08, -1.06]}>
        <sphereGeometry args={[0.055, 8, 8]} />
        <meshStandardMaterial color="#0b0f19" roughness={0.1} />
      </mesh>

      {/* Iconic Tall Curved Dorsal Fin (clearly visible slicing above the ocean surface!) */}
      <mesh position={[0, 0.62, -0.05]} rotation={[-0.32, 0, 0]} scale={[0.08, 0.82, 0.44]}>
        <coneGeometry args={[1, 1.15, 6]} />
        <meshStandardMaterial color="#374b5c" roughness={0.3} />
      </mesh>

      {/* Left & Right Swept Pectoral Fins */}
      <mesh position={[0.56, -0.1, -0.26]} rotation={[0.15, 0.35, -1.18]} scale={[0.07, 0.72, 0.32]}>
        <coneGeometry args={[1, 1.1, 6]} />
        <meshStandardMaterial color="#3f5466" roughness={0.32} />
      </mesh>
      <mesh position={[-0.56, -0.1, -0.26]} rotation={[0.15, -0.35, 1.18]} scale={[0.07, 0.72, 0.32]}>
        <coneGeometry args={[1, 1.1, 6]} />
        <meshStandardMaterial color="#3f5466" roughness={0.32} />
      </mesh>

      {/* Animated Swishing Tail Peduncle + Crescent Tail Fin */}
      <group ref={tailRef} position={[0, 0, 1.12]}>
        <mesh position={[0, 0, 0.42]} rotation={[Math.PI / 2, 0, 0]} scale={[0.2, 0.65, 0.22]}>
          <coneGeometry args={[1, 1.35, 10]} />
          <meshStandardMaterial color="#4a6073" roughness={0.32} />
        </mesh>
        {/* Upper Tail Lobe */}
        <mesh position={[0, 0.36, 1.02]} rotation={[-0.45, 0, 0]} scale={[0.06, 0.78, 0.28]}>
          <coneGeometry args={[1, 1.15, 6]} />
          <meshStandardMaterial color="#374b5c" roughness={0.3} />
        </mesh>
        {/* Lower Tail Lobe */}
        <mesh position={[0, -0.24, 0.94]} rotation={[2.55, 0, 0]} scale={[0.06, 0.52, 0.22]}>
          <coneGeometry args={[1, 1.0, 6]} />
          <meshStandardMaterial color="#4a6073" roughness={0.32} />
        </mesh>
      </group>

      {/* Stolen Surfboard Clamped Horizontally in the Shark's Jaws! (Only visible during board theft!) */}
      {stolenBoardRef && (
        <group ref={stolenBoardRef} position={[0, -0.06, -1.24]} rotation={[0.08, Math.PI / 2, 0.14]} visible={false}>
          <mesh scale={[0.28, 0.055, 0.98]}>
            <sphereGeometry args={[1, 14, 10]} />
            <meshStandardMaterial color={boardColor} roughness={0.22} metalness={0.05} />
          </mesh>
          {/* Tail traction pad + fin so it's unmistakably your surfboard! */}
          <mesh position={[0, 0.045, 0.56]} scale={[0.28, 0.02, 0.34]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.1, 0.68]} rotation={[0.25, 0, 0]} scale={[0.03, 0.14, 0.11]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#1e293b" roughness={0.35} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/**
 * 3D Ocean Sharks:
 *  - 1 Hunter Shark that patrols near the lineup, stalks right up behind your tail if you ride
 *    straight too long without turning (or circles tighter in the final 8s of the 30s Comp timer),
 *    and lunges up to STEAL YOUR SURFBOARD and swim away with it in its jaws!
 *  - 2 Ambient Patrol Sharks gliding smoothly further out in the lineup/channel.
 */
export function Sharks({
  swell,
  bathy,
  board,
  proRealism,
  compUrgency,
  simPaused = false,
  simTimeRef,
  simStateRef,
}: SharksProps) {
  const waveClass = useMemo(() => classifyWave(swell, bathy), [swell, bathy]);

  const hunterRoot = useRef<Group>(null);
  const hunterTail = useRef<Group>(null);
  const hunterJaw = useRef<Group>(null);
  const stolenBoardRef = useRef<Group>(null);

  const patrol1Root = useRef<Group>(null);
  const patrol1Tail = useRef<Group>(null);

  // Smooth hunter world state so transitions between patrol -> stalk -> lunge -> getaway never teleport
  const hunterPos = useRef({ x: -86, z: 58, yaw: 0, initialized: false });

  useFrame(({ clock }, delta) => {
    if (simPaused) return;
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const simT = simTimeRef.current;
    const s = simStateRef.current;

    if (!hunterPos.current.initialized) {
      hunterPos.current.x = s.x + 18;
      hunterPos.current.z = s.z + 22;
      hunterPos.current.initialized = true;
    }

    // ── 1) HUNTER SHARK AI (Patrol -> Stalk Straight-Liner / 30s Timer -> Steal Board!) ──
    const dolphinProtected = s.dolphinShieldTimer > 0;
    const sharkHasBoard = s.boardStolen && !s.otterStoleBoard;
    const activeThreat =
      s.otterStoleBoard || dolphinProtected
        ? 0
        : Math.max(s.sharkThreat, s.phase !== "riding" ? compUrgency : 0);
    let targetX = s.x + Math.cos(t * 0.24) * 34;
    let targetZ = s.z + 28 + Math.sin(t * 0.24) * 18;
    let swimSpeed = 5.5;
    let bodySubmerge = 0.22; // dorsal fin slices cleanly above water!
    let pitchRad = 0;
    let wipeoutTailFreq: number | null = null;
    let wipeoutJawOpen: number | null = null;

    if (dolphinProtected && !sharkHasBoard) {
      // Dolphins chase the shark far offshore — dorsal low & tail pumping away!
      targetX = s.x + Math.cos(t * 0.35 + 1.2) * 52;
      targetZ = Math.min(155, s.z + 48 + Math.sin(t * 0.35) * 14);
      swimSpeed = 15.5;
      bodySubmerge = 0.34;
      wipeoutTailFreq = 9.5;
      wipeoutJawOpen = 0.02;
    } else if (sharkHasBoard) {
      // Lunge up at the steal point, clamp board in jaws, and swim triumphantly away offshore!
      const e = s.sharkStealElapsed;
      const escapeAngle = s.sharkStealHeading + Math.PI * 0.78;
      const escDirX = Math.sin(escapeAngle);
      const escDirZ = Math.max(0.45, Math.cos(escapeAngle));
      const norm = Math.hypot(escDirX, escDirZ);
      const dx = escDirX / norm;
      const dz = escDirZ / norm;

      if (e < 0.28) {
        // Snap onto the board right at the surfer!
        targetX = s.sharkStealX;
        targetZ = s.sharkStealZ;
        swimSpeed = 24;
        bodySubmerge = -0.18; // lunge head & jaws right out of the water!
        pitchRad = 0.28;
      } else {
        // Swim fast away with the stolen surfboard in jaws!
        const dist = (e - 0.28) * 8.5;
        targetX = s.sharkStealX + dx * dist;
        targetZ = s.sharkStealZ + dz * dist;
        swimSpeed = 16;
        bodySubmerge = 0.04; // high in the water so kids clearly see the surfboard in its mouth!
        pitchRad = Math.sin(e * 6) * 0.08;
      }
    } else if (s.phase === "wipeout" && !s.otterStoleBoard) {
      // Suspenseful 3-Tier Random Shark Behavior on crash wipeouts:
      //  - Mode 0 (~30%): Curious Outer Circle (9–12m, calm swish, never steals)
      //  - Mode 1 (~35%): Tense Close Circle / Near-Miss (3.5–5.0m, dorsal high, jaws cracked, peels off!)
      //  - Mode 2 (~35%): Snatch Board! (circles in aggressively & lunges onto surfer until boardStolen flips)
      const mode = s.wipeoutSharkMode ?? 0;
      const totalDur = Math.max(1.4, s.wipeoutDurationSec || 2.4);
      const peelOut = Math.max(0, Math.min(1, 1 - s.recoveryTimer / 0.72));

      if (mode === 0) {
        // Tier 0: Curious Outer Circle — loose calm orbit ~9–12m out
        const radius = 10.5 + Math.sin(t * 0.9) * 1.4;
        const ang = t * 0.72 + 0.6;
        targetX = s.x + Math.cos(ang) * radius;
        targetZ = s.z + Math.sin(ang) * radius;
        const distGap = Math.hypot(targetX - hunterPos.current.x, targetZ - hunterPos.current.z);
        swimSpeed = Math.max(8.5, Math.min(18, distGap * 2.2));
        bodySubmerge = 0.2;
        pitchRad = 0.02;
        wipeoutTailFreq = 6.2;
        wipeoutJawOpen = 0.05;
      } else if (mode === 1) {
        // Tier 1: Tense Close Circle / Near-Miss — charges tight (3.5–5.0m), dorsal high, then peels away!
        const tightRadius = 3.6 + Math.sin(t * 2.1) * 0.65;
        const radius = tightRadius + peelOut * 7.5;
        const ang = t * (1.85 - peelOut * 0.6);
        targetX = s.x + Math.cos(ang) * radius;
        targetZ = s.z + Math.sin(ang) * radius;
        const distGap = Math.hypot(targetX - hunterPos.current.x, targetZ - hunterPos.current.z);
        swimSpeed = Math.max(14, Math.min(28, distGap * 3.4));
        bodySubmerge = 0.06 + peelOut * 0.14;
        pitchRad = 0.08 * (1 - peelOut);
        wipeoutTailFreq = 10.6 - peelOut * 3.4;
        wipeoutJawOpen = 0.28 * (1 - peelOut) + 0.05 * peelOut;
      } else {
        // Tier 2: Snatch Board! — tightens rapidly straight into the fallen surfer to grab the board!
        const elapsed = Math.max(0, totalDur - s.recoveryTimer);
        const spiralT = Math.max(0, Math.min(1, 1 - elapsed / 0.58));
        const spiralR = spiralT * 4.5;
        const ang = t * 3.1;
        targetX = s.x + Math.cos(ang) * spiralR;
        targetZ = s.z + Math.sin(ang) * spiralR;
        const distGap = Math.hypot(targetX - hunterPos.current.x, targetZ - hunterPos.current.z);
        swimSpeed = Math.max(36, distGap * 4.8);
        bodySubmerge = 0.03;
        pitchRad = 0.16;
        wipeoutTailFreq = 12.6;
        wipeoutJawOpen = 0.42;
      }
    } else if (s.phase === "riding" && s.sharkThreat > 0.02) {
      // Stalk straight up behind the surfer's tail as they straight-line without turning!
      const fwdX = Math.sin(s.headingRad);
      const fwdZ = -Math.cos(s.headingRad);
      const chaseDist = 12.5 - s.sharkThreat * 11.1; // closes rapidly from 12.5m -> 1.4m!
      const weave = Math.sin(t * 5.0) * (1 - s.sharkThreat) * 1.2;
      targetX = s.x - fwdX * chaseDist - fwdZ * weave;
      targetZ = s.z - fwdZ * chaseDist + fwdX * weave;
      const distGap = Math.hypot(targetX - hunterPos.current.x, targetZ - hunterPos.current.z);
      swimSpeed = (distGap > 12 ? 25 : 16.5) + s.sharkThreat * 11.5;
      bodySubmerge = 0.14 - s.sharkThreat * 0.1;
    } else if (compUrgency > 0.05 && s.phase !== "riding") {
      // Circle tighter and faster around the surfer during the final 9s of the 30s Comp clock!
      const radius = 17.5 - compUrgency * 14.5; // tightens from 17.5m -> 3.0m!
      const ang = t * (0.95 + compUrgency * 1.35);
      targetX = s.x + Math.cos(ang) * radius;
      targetZ = s.z + Math.sin(ang) * radius;
      swimSpeed = 9.5 + compUrgency * 6.5;
      bodySubmerge = 0.16 - compUrgency * 0.08;
    }

    const hp = hunterPos.current;
    const toX = targetX - hp.x;
    const toZ = targetZ - hp.z;
    const distToTarget = Math.hypot(toX, toZ);
    const step = Math.min(distToTarget, swimSpeed * dt);
    if (distToTarget > 0.05) {
      hp.x += (toX / distToTarget) * step;
      hp.z += (toZ / distToTarget) * step;
      const desiredYaw = Math.atan2(-toX, -toZ); // nose points toward -Z in local frame
      let dy = desiredYaw - hp.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      hp.yaw += dy * Math.min(1, dt * 8.5);
    }

    const hw = sampleWaveField(hp.x, hp.z, simT, swell, bathy, waveClass, proRealism);
    if (hunterRoot.current) {
      hunterRoot.current.position.set(hp.x, hw.height - bodySubmerge, hp.z);
      hunterRoot.current.rotation.order = "YXZ";
      hunterRoot.current.rotation.y = hp.yaw;
      hunterRoot.current.rotation.x = pitchRad;
      hunterRoot.current.rotation.z = Math.sin(t * 3.2) * 0.08;
    }
    if (hunterTail.current) {
      const tailFreq = sharkHasBoard
        ? 13
        : wipeoutTailFreq !== null
          ? wipeoutTailFreq
          : 5.5 + activeThreat * 6.5;
      hunterTail.current.rotation.y = Math.sin(t * tailFreq) * (0.34 + activeThreat * 0.14);
    }
    if (hunterJaw.current) {
      // Open jaw slightly while closing in, clamp onto board while stealing!
      hunterJaw.current.rotation.x = sharkHasBoard
        ? 0.24 + Math.abs(Math.sin(t * 10)) * 0.12
        : wipeoutJawOpen !== null
          ? wipeoutJawOpen
          : activeThreat > 0.55
            ? 0.36
            : 0.05;
    }
    if (stolenBoardRef.current) {
      stolenBoardRef.current.visible = sharkHasBoard;
    }

    // ── 2) Single Distant Outer Reef Patrol Shark (keeps shark sightings special, not crowded!) ──
    const updateAmbient = (
      root: Group | null,
      tail: Group | null,
      angle: number,
      rx: number,
      rz: number,
      cx: number,
      cz: number,
      dir: number,
    ) => {
      if (!root) return;
      const px = cx + Math.cos(angle) * rx;
      const pz = cz + Math.sin(angle) * rz;
      const vx = -Math.sin(angle) * rx * dir;
      const vz = Math.cos(angle) * rz * dir;
      const w = sampleWaveField(px, pz, simT, swell, bathy, waveClass, proRealism);
      root.position.set(px, w.height - 0.24, pz);
      root.rotation.order = "YXZ";
      root.rotation.y = Math.atan2(-vx, -vz);
      root.rotation.z = Math.sin(t * 2.4 + rx) * 0.06;
      if (tail) {
        tail.rotation.y = Math.sin(t * 5.2 + rx) * 0.32;
      }
    };

    updateAmbient(patrol1Root.current, patrol1Tail.current, t * 0.15, 52, 26, s.x - 18, s.z + 48, 1);
  });

  return (
    <group>
      <SharkRig
        rootRef={hunterRoot}
        tailRef={hunterTail}
        jawRef={hunterJaw}
        stolenBoardRef={stolenBoardRef}
        boardColor={board.color}
        scale={1.15}
      />
      <SharkRig
        rootRef={patrol1Root}
        tailRef={patrol1Tail}
        boardColor={board.color}
        scale={0.9}
      />
    </group>
  );
}
