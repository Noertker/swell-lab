import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Shape,
} from "three/webgpu";
import type {
  BathymetryConfig,
  BoardConfig,
  SurferSimState,
  SwellConfig,
} from "../sim/types";
import { classifyWave, sampleWaveField } from "../sim/waveField";

export interface OceanWildlifeProps {
  swell: SwellConfig;
  bathy: BathymetryConfig;
  board: BoardConfig;
  proRealism: boolean;
  simPaused?: boolean;
  simTimeRef: React.MutableRefObject<number>;
  simStateRef: React.MutableRefObject<SurferSimState>;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Builds a sleek, anatomically contoured Bottlenose Dolphin fuselage with classic countershading:
 *  - Slender bottlenose rostrum/beak (-Z tip) stepping cleanly up into a rounded melon forehead
 *  - Streamlined curved torso tapering smoothly into a narrow hydrodynamic caudal peduncle (+Z)
 *  - Countershaded vertex colors: slate-blue-gray upper cape (#47657d) -> pale silver-cream belly (#dce6ee)
 */
function buildDolphinBodyGeometry(): BufferGeometry {
  const stations: [number, number, number, number, number][] = [
    // [z, halfWidth, topY, bottomY, bellyLineSin]
    [-1.24, 0.012, -0.042, -0.056, 0.0],   // rostrum tip
    [-1.14, 0.045, -0.025, -0.068, -0.15], // slender beak mid
    [-1.0,  0.068, -0.012, -0.078, -0.15], // beak base / melon crease
    [-0.86, 0.135, 0.125,  -0.105, -0.18], // rounded melon forehead!
    [-0.66, 0.195, 0.195,  -0.145, -0.16], // head / neck blend
    [-0.38, 0.242, 0.248,  -0.192, -0.14], // forward chest (widest)
    [-0.08, 0.238, 0.258,  -0.205, -0.14], // dorsal mid-torso
    [0.24,  0.192, 0.215,  -0.168, -0.16], // aft torso taper
    [0.54,  0.128, 0.145,  -0.118, -0.2],  // upper peduncle
    [0.82,  0.068, 0.088,  -0.078, -0.24], // slender caudal peduncle
    [1.04,  0.036, 0.052,  -0.048, -0.25], // fluke root
    [1.1,   0.012, 0.012,  -0.012, 0.0],   // closed tail cap
  ];

  const ringSegs = 20;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const backCol = new Color("#47657d");
  const flankCol = new Color("#6e8da4");
  const bellyCol = new Color("#dce6ee");

  for (let s = 0; s < stations.length; s++) {
    const [z, hw, topY, botY, bellyLine] = stations[s];
    const midY = (topY + botY) * 0.5;
    const ryTop = Math.max(0.004, topY - midY);
    const ryBot = Math.max(0.004, midY - botY);

    for (let r = 0; r < ringSegs; r++) {
      const theta = (r / ringSegs) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = cosT * hw;
      const y = sinT >= 0 ? midY + Math.pow(sinT, 0.92) * ryTop : midY - Math.pow(-sinT, 0.96) * ryBot;
      positions.push(x, y, z);

      // Smooth countershading from dark dorsal cape -> steel flank -> pale silver-cream belly
      const capeMix = smoothstep(bellyLine - 0.18, bellyLine + 0.45, sinT);
      const bellyMix = 1 - smoothstep(bellyLine - 0.35, bellyLine + 0.12, sinT);
      const col = flankCol
        .clone()
        .lerp(backCol, capeMix)
        .lerp(bellyCol, bellyMix);
      colors.push(col.r, col.g, col.b);
    }
  }

  for (let s = 0; s < stations.length - 1; s++) {
    for (let r = 0; r < ringSegs; r++) {
      const nr = (r + 1) % ringSegs;
      const a = s * ringSegs + r;
      const b = s * ringSegs + nr;
      const c = (s + 1) * ringSegs + r;
      const d = (s + 1) * ringSegs + nr;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new BufferGeometry();
  geom.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Curved falcate (sickle-shaped) Bottlenose Dolphin dorsal fin (NOT a straight shark triangle!).
 */
function buildDolphinDorsalGeometry(): BufferGeometry {
  const shape = new Shape();
  // Shape +X -> board/dolphin +Z (aft), Shape +Y -> +Y (up)
  shape.moveTo(-0.22, -0.02);
  // Swept curved leading edge rising to a hooked aft tip
  shape.bezierCurveTo(-0.08, 0.16, 0.08, 0.32, 0.22, 0.34);
  // Iconic concave falcate (sickle) trailing edge curving forward then back to root
  shape.bezierCurveTo(0.14, 0.24, 0.08, 0.12, 0.17, -0.02);
  shape.closePath();

  const extrude = new ExtrudeGeometry(shape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 14,
  });
  extrude.translate(0, 0, -0.014);
  extrude.rotateY(-Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * Graceful swept curved pectoral flipper (extends outward along +X, swept back toward +Z).
 */
function buildDolphinFlipperGeometry(): BufferGeometry {
  const shape = new Shape();
  // In XY before rotateX(PI/2): +X = outboard span, +Y = aft (+Z)
  shape.moveTo(0, -0.08);
  shape.bezierCurveTo(0.16, -0.06, 0.34, 0.06, 0.42, 0.22);
  shape.bezierCurveTo(0.32, 0.24, 0.16, 0.15, 0, 0.1);
  shape.closePath();

  const extrude = new ExtrudeGeometry(shape, {
    depth: 0.02,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 12,
  });
  extrude.translate(0, 0, -0.01);
  extrude.rotateX(Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * Wide sculpted crescent horizontal tail fluke with iconic center median notch!
 */
function buildDolphinFlukeGeometry(): BufferGeometry {
  const shape = new Shape();
  // In XY before rotateX(PI/2): X = left/right span, +Y = aft (+Z)
  shape.moveTo(0, -0.06);
  // Right blade leading edge swept back to pointed fluke tip
  shape.bezierCurveTo(0.16, -0.02, 0.34, 0.1, 0.44, 0.24);
  // Right blade concave trailing edge into center median notch
  shape.bezierCurveTo(0.3, 0.22, 0.12, 0.13, 0.02, 0.14);
  shape.lineTo(0, 0.09); // crisp center notch
  shape.lineTo(-0.02, 0.14);
  // Left blade symmetrical trailing & leading edges
  shape.bezierCurveTo(-0.12, 0.13, -0.3, 0.22, -0.44, 0.24);
  shape.bezierCurveTo(-0.34, 0.1, -0.16, -0.02, 0, -0.06);
  shape.closePath();

  const extrude = new ExtrudeGeometry(shape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 2,
    curveSegments: 14,
  });
  extrude.translate(0, 0, -0.009);
  extrude.rotateX(Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

interface DolphinGeoms {
  body: BufferGeometry;
  dorsal: BufferGeometry;
  flipper: BufferGeometry;
  fluke: BufferGeometry;
}

/**
 * Stylized 3D Bottlenose Dolphin (nose toward -Z, horizontal crescent fluke at +Z)
 */
function DolphinRig({
  rootRef,
  flukeRef,
  geoms,
  scale = 1,
}: {
  rootRef: React.RefObject<Group | null>;
  flukeRef: React.RefObject<Group | null>;
  geoms: DolphinGeoms;
  scale?: number;
}) {
  return (
    <group ref={rootRef} scale={[scale, scale, scale]} visible={false}>
      {/* Smooth Countershaded Bottlenose Fuselage */}
      <mesh geometry={geoms.body}>
        <meshStandardMaterial vertexColors roughness={0.22} metalness={0.08} />
      </mesh>
      {/* Glossy Dark Eye Accents right behind melon crease */}
      <mesh position={[0.132, 0.022, -0.84]}>
        <sphereGeometry args={[0.024, 8, 8]} />
        <meshStandardMaterial color="#0b0f19" roughness={0.1} />
      </mesh>
      <mesh position={[-0.132, 0.022, -0.84]}>
        <sphereGeometry args={[0.024, 8, 8]} />
        <meshStandardMaterial color="#0b0f19" roughness={0.1} />
      </mesh>
      {/* Curved Falcate (Sickle) Dorsal Fin */}
      <mesh position={[0, 0.22, -0.02]} geometry={geoms.dorsal}>
        <meshStandardMaterial color="#3d5a72" roughness={0.24} metalness={0.08} />
      </mesh>
      {/* Swept Curved Left & Right Pectoral Flippers */}
      <mesh position={[0.18, -0.085, -0.34]} rotation={[0.06, 0, -0.42]} geometry={geoms.flipper}>
        <meshStandardMaterial color="#426078" roughness={0.24} metalness={0.08} />
      </mesh>
      <mesh
        position={[-0.18, -0.085, -0.34]}
        rotation={[0.06, 0, 0.42]}
        scale={[-1, 1, 1]}
        geometry={geoms.flipper}
      >
        <meshStandardMaterial color="#426078" roughness={0.24} metalness={0.08} />
      </mesh>
      {/* Sculpted Crescent Horizontal Tail Fluke (pumps smoothly up & down!) */}
      <group ref={flukeRef} position={[0, 0.0, 1.02]}>
        <mesh geometry={geoms.fluke}>
          <meshStandardMaterial color="#3d5a72" roughness={0.24} metalness={0.08} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Stylized 3D Curious California Sea Lion (vertical spy-hop posture):
 *  - Sleek dark-brown body + vertical neck + articulated tilting head with snout, glossy eyes & whiskers!
 */
function SeaLionRig({
  rootRef,
  headRef,
  scale = 1,
}: {
  rootRef: React.RefObject<Group | null>;
  headRef: React.RefObject<Group | null>;
  scale?: number;
}) {
  return (
    <group ref={rootRef} scale={[scale, scale, scale]} visible={false}>
      <mesh position={[0, -0.35, 0]} scale={[0.3, 0.56, 0.28]}>
        <sphereGeometry args={[1, 12, 10]} />
        <meshStandardMaterial color="#35251a" roughness={0.34} metalness={0.08} />
      </mesh>
      <mesh position={[0, 0.18, -0.02]} rotation={[0.14, 0, 0]}>
        <cylinderGeometry args={[0.16, 0.24, 0.56, 12]} />
        <meshStandardMaterial color="#3e2c1f" roughness={0.32} metalness={0.08} />
      </mesh>
      <mesh position={[0.34, -0.28, 0.04]} rotation={[0.2, 0.2, -1.1]} scale={[0.06, 0.48, 0.18]}>
        <coneGeometry args={[1, 1, 6]} />
        <meshStandardMaterial color="#2a1d14" roughness={0.4} />
      </mesh>
      <mesh position={[-0.34, -0.28, 0.04]} rotation={[0.2, -0.2, 1.1]} scale={[0.06, 0.48, 0.18]}>
        <coneGeometry args={[1, 1, 6]} />
        <meshStandardMaterial color="#2a1d14" roughness={0.4} />
      </mesh>

      <group ref={headRef} position={[0, 0.48, -0.05]}>
        <mesh scale={[0.175, 0.165, 0.2]}>
          <sphereGeometry args={[1, 12, 10]} />
          <meshStandardMaterial color="#463223" roughness={0.3} />
        </mesh>
        <mesh position={[0, -0.03, -0.19]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.11, 0.22, 0.095]}>
          <coneGeometry args={[1, 1.0, 10]} />
          <meshStandardMaterial color="#573f2d" roughness={0.34} />
        </mesh>
        <mesh position={[0, -0.015, -0.3]}>
          <sphereGeometry args={[0.036, 8, 8]} />
          <meshStandardMaterial color="#111827" roughness={0.18} />
        </mesh>
        <mesh position={[0.115, 0.045, -0.12]}>
          <sphereGeometry args={[0.032, 8, 8]} />
          <meshStandardMaterial color="#090d16" roughness={0.1} />
        </mesh>
        <mesh position={[-0.115, 0.045, -0.12]}>
          <sphereGeometry args={[0.032, 8, 8]} />
          <meshStandardMaterial color="#090d16" roughness={0.1} />
        </mesh>
        <mesh position={[0.16, 0.04, 0.02]} rotation={[0, 0, -0.4]} scale={[0.03, 0.07, 0.04]}>
          <sphereGeometry args={[1, 6, 6]} />
          <meshStandardMaterial color="#35251a" roughness={0.4} />
        </mesh>
        <mesh position={[-0.16, 0.04, 0.02]} rotation={[0, 0, 0.4]} scale={[0.03, 0.07, 0.04]}>
          <sphereGeometry args={[1, 6, 6]} />
          <meshStandardMaterial color="#35251a" roughness={0.4} />
        </mesh>
        {[-1, 1].map((side) => (
          <group key={side} position={[side * 0.085, -0.04, -0.23]}>
            <mesh position={[side * 0.09, 0.01, 0]} rotation={[0, 0, side * 0.12]}>
              <boxGeometry args={[0.18, 0.008, 0.008]} />
              <meshStandardMaterial color="#cbd5e1" roughness={0.5} />
            </mesh>
            <mesh position={[side * 0.085, -0.02, 0.01]} rotation={[0, 0, -side * 0.16]}>
              <boxGeometry args={[0.17, 0.008, 0.008]} />
              <meshStandardMaterial color="#cbd5e1" roughness={0.5} />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

/**
 * Stylized 3D Santa Cruz Sea Otter floating on its back + optional stolen surfboard underneath!
 */
function SeaOtterRig({
  rootRef,
  pawsRef,
  feetRef,
  stolenBoardRef,
  boardColor,
  scale = 1,
}: {
  rootRef: React.RefObject<Group | null>;
  pawsRef: React.RefObject<Group | null>;
  feetRef: React.RefObject<Group | null>;
  stolenBoardRef?: React.RefObject<Group | null>;
  boardColor: string;
  scale?: number;
}) {
  return (
    <group ref={rootRef} scale={[scale, scale, scale]} visible={false}>
      {stolenBoardRef && (
        <group ref={stolenBoardRef} position={[0, -0.14, 0.05]} visible={false}>
          <mesh scale={[0.31, 0.055, 1.08]}>
            <sphereGeometry args={[1, 14, 10]} />
            <meshStandardMaterial color={boardColor} roughness={0.2} metalness={0.05} />
          </mesh>
          <mesh position={[0, 0.048, 0.62]} scale={[0.28, 0.018, 0.36]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#18181b" roughness={0.92} />
          </mesh>
          <mesh position={[0, -0.11, 0.74]} rotation={[0.25, 0, 0]} scale={[0.028, 0.15, 0.12]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#0f172a" roughness={0.35} />
          </mesh>
        </group>
      )}

      <mesh position={[0, 0.02, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.24, 0.56, 0.18]}>
        <sphereGeometry args={[1, 12, 10]} />
        <meshStandardMaterial color="#6b442a" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.13, -0.02]} rotation={[Math.PI / 2, 0, 0]} scale={[0.18, 0.4, 0.1]}>
        <sphereGeometry args={[1, 10, 8]} />
        <meshStandardMaterial color="#8a5e3c" roughness={0.88} />
      </mesh>
      <group position={[0, 0.14, -0.52]} rotation={[0.28, 0, 0]}>
        <mesh scale={[0.19, 0.17, 0.18]}>
          <sphereGeometry args={[1, 12, 10]} />
          <meshStandardMaterial color="#caa682" roughness={0.85} />
        </mesh>
        <mesh position={[0, -0.02, -0.12]} scale={[0.13, 0.09, 0.09]}>
          <sphereGeometry args={[1, 10, 8]} />
          <meshStandardMaterial color="#e0c3a2" roughness={0.88} />
        </mesh>
        <mesh position={[0, 0.01, -0.19]}>
          <sphereGeometry args={[0.04, 8, 8]} />
          <meshStandardMaterial color="#18181b" roughness={0.3} />
        </mesh>
        <mesh position={[0.085, 0.05, -0.13]}>
          <sphereGeometry args={[0.028, 8, 8]} />
          <meshStandardMaterial color="#090d16" roughness={0.12} />
        </mesh>
        <mesh position={[-0.085, 0.05, -0.13]}>
          <sphereGeometry args={[0.028, 8, 8]} />
          <meshStandardMaterial color="#090d16" roughness={0.12} />
        </mesh>
        <mesh position={[0.16, 0.09, 0.02]} scale={[0.045, 0.05, 0.035]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#5c3a22" roughness={0.85} />
        </mesh>
        <mesh position={[-0.16, 0.09, 0.02]} scale={[0.045, 0.05, 0.035]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#5c3a22" roughness={0.85} />
        </mesh>
      </group>
      <group ref={pawsRef} position={[0, 0.21, -0.22]}>
        <mesh position={[0.11, 0.03, 0]} rotation={[0.3, 0, -0.35]} scale={[0.06, 0.08, 0.075]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#3b2416" roughness={0.82} />
        </mesh>
        <mesh position={[-0.11, 0.03, 0]} rotation={[0.3, 0, 0.35]} scale={[0.06, 0.08, 0.075]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#3b2416" roughness={0.82} />
        </mesh>
      </group>
      <group ref={feetRef} position={[0, 0.05, 0.52]}>
        <mesh position={[0.14, 0.07, 0.14]} rotation={[0.55, 0.2, 0]} scale={[0.09, 0.04, 0.18]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#3b2416" roughness={0.8} />
        </mesh>
        <mesh position={[-0.14, 0.07, 0.14]} rotation={[0.55, -0.2, 0]} scale={[0.09, 0.04, 0.18]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#3b2416" roughness={0.8} />
        </mesh>
        <mesh position={[0, -0.02, 0.32]} scale={[0.09, 0.05, 0.34]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshStandardMaterial color="#5a3821" roughness={0.86} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * California / Santa Cruz Ocean Wildlife (tuned to feel regular yet genuinely special — never crowded!):
 *  - 2-Dolphin Pod: visits every ~48–75s (first visit ~25–32s in) porpoising & surfing waves!
 *  - Curious Spy-Hopping Sea Lions: pops up on ~50% of wipeouts + rare ambient visits (~65–100s)
 *  - Santa Cruz "Otter 841": steals your board if you sit idle >12.5s, plus peaceful distant float-bys (~75–115s)!
 */
export function OceanWildlife({
  swell,
  bathy,
  board,
  proRealism,
  simPaused = false,
  simTimeRef,
  simStateRef,
}: OceanWildlifeProps) {
  const waveClass = useMemo(() => classifyWave(swell, bathy), [swell, bathy]);

  const dolphinGeoms = useMemo<DolphinGeoms>(
    () => ({
      body: buildDolphinBodyGeometry(),
      dorsal: buildDolphinDorsalGeometry(),
      flipper: buildDolphinFlipperGeometry(),
      fluke: buildDolphinFlukeGeometry(),
    }),
    [],
  );

  useEffect(
    () => () => {
      dolphinGeoms.body.dispose();
      dolphinGeoms.dorsal.dispose();
      dolphinGeoms.flipper.dispose();
      dolphinGeoms.fluke.dispose();
    },
    [dolphinGeoms],
  );

  // ── 1) 3-Dolphin Earnable Escort Pod Refs (Released with [P] every 10k pts!) ──
  const dol0Root = useRef<Group>(null);
  const dol0Fluke = useRef<Group>(null);
  const dol1Root = useRef<Group>(null);
  const dol1Fluke = useRef<Group>(null);
  const dol2Root = useRef<Group>(null);
  const dol2Fluke = useRef<Group>(null);

  const dolphinPodPos = useRef([
    { x: -90, z: 30, yaw: 0, initialized: false },
    { x: -86, z: 32, yaw: 0, initialized: false },
    { x: -94, z: 32, yaw: 0, initialized: false },
  ]);

  // ── 2) Curious Spy-Hopping & Wave-Blocking Sea Lion Refs ──
  const slWipeRoot = useRef<Group>(null);
  const slWipeHead = useRef<Group>(null);
  const slAmbRoot = useRef<Group>(null);
  const slAmbHead = useRef<Group>(null);
  const slWaveRoot = useRef<Group>(null);
  const slWaveHead = useRef<Group>(null);

  const seaLionWipeState = useRef({
    prevPhase: "waiting",
    active: false,
    elapsed: 0,
    duration: 7.2,
    x: -95,
    z: 25,
  });

  const seaLionAmbState = useRef({
    active: false,
    elapsed: 0,
    duration: 6.5,
    nextVisitIn: 45 + Math.random() * 25, // ambient visits every ~65–100s
    x: -90,
    z: 36,
  });

  const seaLionWaveState = useRef({
    active: false,
    elapsed: 0,
    duration: 5.2,
    nextVisitIn: 3.5 + Math.random() * 3.0, // first wave-blocker pops up ~3.5–6.5s into riding, then every ~8–15s
    x: -90,
    z: 20,
    targetFaceDist: 3.2,
  });

  // ── 3) Santa Cruz Otter 841 (Board-Stealer) + Distant Ambient Otter ──
  const otter841Root = useRef<Group>(null);
  const otter841Paws = useRef<Group>(null);
  const otter841Feet = useRef<Group>(null);
  const otterStolenBoardRef = useRef<Group>(null);

  const otterAmbRoot = useRef<Group>(null);
  const otterAmbPaws = useRef<Group>(null);
  const otterAmbFeet = useRef<Group>(null);

  const otter841Pos = useRef({ x: -85, z: 42, yaw: 0, side: 1, active: false });
  const otterAmbState = useRef({
    active: false,
    elapsed: 0,
    duration: 11,
    nextVisitIn: 55 + Math.random() * 25, // distant float-bys every ~75–115s
    x: -80,
    z: 48,
    driftDir: 1,
  });

  useFrame(({ clock }, delta) => {
    if (simPaused) return;
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const simT = simTimeRef.current;
    const s = simStateRef.current;
    const reefSide = bathy.shape === "left-reef" ? -1 : 1;
    const dolphinProtected = s.dolphinShieldTimer > 0;

    // =========================================================================
    // 1) EARNABLE 3-DOLPHIN ESCORT POD (Released via [P] every 10,000 pts!)
    //    - Protects the surfer from sharks, sea lions & board-stealing otters!
    //    - While riding: flanks & leads the surfer dynamically on the wave face
    //    - While paddling/waiting: orbits tightly around the surfer as a guard pod
    // =========================================================================
    const dolRigs = [
      { root: dol0Root.current, fluke: dol0Fluke.current, idx: 0 },
      { root: dol1Root.current, fluke: dol1Fluke.current, idx: 1 },
      { root: dol2Root.current, fluke: dol2Fluke.current, idx: 2 },
    ];

    if (!dolphinProtected) {
      for (const r of dolRigs) {
        if (r.root) r.root.visible = false;
        dolphinPodPos.current[r.idx].initialized = false;
      }
    } else {
      const shieldDur = Math.max(1, s.dolphinShieldDuration || 22);
      const elapsed = Math.max(0, shieldDur - s.dolphinShieldTimer);
      const popIn = clamp(elapsed / 0.85, 0, 1);
      const diveOut = clamp(s.dolphinShieldTimer / 1.35, 0, 1);
      const diveEnv = Math.min(popIn, diveOut);
      const diveDepthOffset = (1 - diveEnv) * -3.6;

      const fwdX = Math.sin(s.headingRad);
      const fwdZ = -Math.cos(s.headingRad);
      const rightX = Math.cos(s.headingRad);
      const rightZ = Math.sin(s.headingRad);

      for (const r of dolRigs) {
        if (!r.root) continue;
        r.root.visible = true;
        const dp = dolphinPodPos.current[r.idx];
        const phaseOff = r.idx * 0.78;

        let targetX = s.x;
        let targetZ = s.z;
        let desiredYaw = 0;
        let leapY = 0;
        let leapPitch = 0;

        if (s.phase === "riding") {
          // Protective V-formation escort right alongside & ahead of the surfer on the wave face!
          const fwdOffsets = [4.4, 0.8, 0.2];
          const sideOffsets = [reefSide * 1.4, -3.1, 3.1];
          const weave = Math.sin(t * 2.1 + phaseOff) * 0.55;
          targetX =
            s.x +
            fwdX * fwdOffsets[r.idx] +
            rightX * (sideOffsets[r.idx] + weave);
          targetZ =
            s.z +
            fwdZ * fwdOffsets[r.idx] +
            rightZ * (sideOffsets[r.idx] + weave);

          const velMag = Math.hypot(s.vx, s.vz);
          const dirX = velMag > 1.2 ? s.vx / velMag : fwdX;
          const dirZ = velMag > 1.2 ? s.vz / velMag : fwdZ;
          desiredYaw = Math.atan2(-dirX, -dirZ);

          const leapCycle = (elapsed * 0.42 + phaseOff * 0.48) % 1;
          if (leapCycle < 0.44) {
            const u = leapCycle / 0.44;
            leapY = Math.sin(u * Math.PI) * 1.22 - 0.1;
            leapPitch = Math.cos(u * Math.PI) * 0.6;
          } else {
            leapY = -0.1 + Math.sin(t * 3.8 + phaseOff) * 0.08;
            leapPitch = -0.08;
          }
        } else {
          // Guard ring orbiting around the surfer in the lineup!
          const ang = t * 1.15 + (r.idx * Math.PI * 2) / 3;
          const radius = 5.0 + Math.sin(t * 1.4 + phaseOff) * 0.65;
          targetX = s.x + Math.cos(ang) * radius;
          targetZ = s.z + Math.sin(ang) * radius;
          // Tangent velocity of CCW orbit
          const tanX = -Math.sin(ang);
          const tanZ = Math.cos(ang);
          desiredYaw = Math.atan2(-tanX, -tanZ);

          const porp = (elapsed * 0.52 + phaseOff * 0.42) % 1;
          if (porp < 0.52) {
            const u = porp / 0.52;
            leapY = Math.sin(u * Math.PI) * 1.1 - 0.16;
            leapPitch = Math.cos(u * Math.PI) * 0.56;
          } else {
            const u = (porp - 0.52) / 0.48;
            leapY = -0.2 - Math.sin(u * Math.PI) * 0.42;
            leapPitch = -Math.cos(u * Math.PI) * 0.2;
          }
        }

        if (!dp.initialized) {
          dp.x = targetX;
          dp.z = targetZ;
          dp.yaw = desiredYaw;
          dp.initialized = true;
        } else {
          const follow = 1 - Math.exp(-dt * 7.5);
          dp.x += (targetX - dp.x) * follow;
          dp.z += (targetZ - dp.z) * follow;
          let dy = desiredYaw - dp.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          dp.yaw += dy * Math.min(1, dt * 8.5);
        }

        const w = sampleWaveField(dp.x, dp.z, simT, swell, bathy, waveClass, proRealism);
        r.root.position.set(dp.x, w.height + leapY + diveDepthOffset, dp.z);
        r.root.rotation.order = "YXZ";
        r.root.rotation.y = dp.yaw;
        r.root.rotation.x = leapPitch;
        r.root.rotation.z = Math.sin(t * 2.4 + phaseOff) * 0.12;

        if (r.fluke) {
          r.fluke.rotation.x = Math.sin(t * 10.2 + phaseOff * 2.0) * 0.44;
        }
      }
    }

    // =========================================================================
    // 2) CURIOUS SPY-HOPPING & WAVE-BLOCKING SEA LIONS
    //    - Wipeout spy-hop (~50% of wipeouts)
    //    - Rare ambient lineup visits (~65–100s)
    //    - Wave-blocker sea lion: pops up ahead on the wave face while riding
    //      and gently drifts into your path — contact causes a wipeout crash!
    // =========================================================================
    const slw = seaLionWipeState.current;
    if (s.phase === "wipeout" && slw.prevPhase !== "wipeout") {
      if (Math.random() < 0.5) {
        slw.active = true;
        slw.elapsed = 0;
        slw.duration = 6.0 + Math.random() * 2.4;
        const side = Math.random() < 0.5 ? 1 : -1;
        const dist = 4.8 + Math.random() * 3.8;
        slw.x = clamp(s.x + side * dist, -230, 230);
        slw.z = clamp(s.z - 2.0 + (Math.random() - 0.5) * 4.5, -88, 155);
      }
    }
    slw.prevPhase = s.phase;

    const updateSeaLion = (
      root: Group | null,
      head: Group | null,
      st: { active: boolean; elapsed: number; duration: number; x: number; z: number },
      seed: number,
      checkCollision: boolean,
    ) => {
      if (!root) return;
      if (!st.active) {
        root.visible = false;
        return;
      }
      st.elapsed += dt;
      if (st.elapsed >= st.duration) {
        st.active = false;
        root.visible = false;
        return;
      }
      root.visible = true;
      const popIn = clamp(st.elapsed / 0.65, 0, 1);
      const duckOut = clamp((st.duration - st.elapsed) / 0.75, 0, 1);
      const rise = Math.min(popIn, duckOut);
      const smoothRise = rise * rise * (3 - 2 * rise);

      const w = sampleWaveField(st.x, st.z, simT, swell, bathy, waveClass, proRealism);
      const bob = Math.sin(t * 2.4 + seed) * 0.08;
      root.position.set(st.x, w.height - 0.95 + smoothRise * 1.16 + bob, st.z);

      const toSurferX = s.x - st.x;
      const toSurferZ = s.z - st.z;
      const faceSurferYaw = Math.atan2(-toSurferX, -toSurferZ);
      root.rotation.order = "YXZ";
      root.rotation.y = faceSurferYaw + Math.sin(t * 1.1 + seed) * 0.16;
      root.rotation.z = Math.sin(t * 1.6 + seed) * 0.07;

      if (head) {
        head.rotation.z = Math.sin(t * 1.7 + seed) * 0.26;
        head.rotation.y = Math.sin(t * 1.2 + seed * 2) * 0.34;
        head.rotation.x = Math.sin(t * 1.4 + seed) * 0.12;
      }

      // Direct contact while riding (unless airborne OR protected by Dolphin Pod!) causes a wipeout crash!
      if (
        checkCollision &&
        !dolphinProtected &&
        s.phase === "riding" &&
        s.rideTimeSec > 0.35 &&
        s.airHeightM < 0.55 &&
        smoothRise > 0.35 &&
        !s.pendingSeaLionCrash
      ) {
        const horizDist = Math.hypot(toSurferX, toSurferZ);
        if (horizDist < 1.48) {
          s.pendingSeaLionCrash = true;
          // Playfully duck back under the surface right after the bump
          st.elapsed = Math.max(st.elapsed, st.duration - 0.65);
        }
      } else if (dolphinProtected && Math.hypot(toSurferX, toSurferZ) < 10.5) {
        // Sea lions respectfully duck away when your Dolphin Pod escorts you!
        st.elapsed = Math.max(st.elapsed, st.duration - 0.65);
      }
    };

    updateSeaLion(slWipeRoot.current, slWipeHead.current, slw, 1.3, true);

    const sla = seaLionAmbState.current;
    if (!sla.active) {
      sla.nextVisitIn -= dt;
      if (sla.nextVisitIn <= 0) {
        sla.active = true;
        sla.elapsed = 0;
        sla.duration = 5.5 + Math.random() * 2.8;
        sla.nextVisitIn = 65 + Math.random() * 35; // 65–100s between ambient sea lions
        const side = Math.random() < 0.5 ? 1 : -1;
        sla.x = clamp(s.x + side * (9.5 + Math.random() * 6.5), -230, 230);
        sla.z = clamp(s.z + (Math.random() - 0.35) * 12, -88, 155);
      }
    }
    updateSeaLion(slAmbRoot.current, slAmbHead.current, sla, 4.7, true);

    // Wave-blocking Sea Lion: pops up directly ahead on the green wave face while riding
    // and gently shifts toward your line so you have to carve around or air over it!
    const slb = seaLionWaveState.current;
    const swellRadSl = (swell.angleDeg * Math.PI) / 180;
    const waveDirXSl = Math.sin(swellRadSl);
    const waveDirZSl = -Math.cos(swellRadSl);
    const alongXSl = Math.cos(swellRadSl);
    const alongZSl = Math.sin(swellRadSl);

    if (!slb.active) {
      if (!dolphinProtected && s.phase === "riding" && s.rideTimeSec > 1.0 && s.speedMs > 2.0) {
        slb.nextVisitIn -= dt;
        if (slb.nextVisitIn <= 0) {
          const surferWave = sampleWaveField(s.x, s.z, simT, swell, bathy, waveClass, proRealism);
          const maxFaceReach = 10.5 + Math.max(0, swell.height - 3.5) * 1.4;
          const maxFaceTarget = 5.4 + Math.max(0, swell.height - 3.5) * 0.65;
          // Only pop up when the surfer is on an actual green wave face
          if (surferWave.signedDistFromCrest > 0.6 && surferWave.signedDistFromCrest < maxFaceReach) {
            const velMag = Math.hypot(s.vx, s.vz);
            const dirX = velMag > 1.2 ? s.vx / velMag : Math.sin(s.headingRad);
            const dirZ = velMag > 1.2 ? s.vz / velMag : -Math.cos(s.headingRad);
            const lookAhead = 13.5 + Math.random() * 5.0; // ~1.6–2.4s sightline ahead on the wall
            let spawnX = s.x + dirX * lookAhead;
            let spawnZ = s.z + dirZ * lookAhead;

            // Snap onto the front green face of the active wave at a natural riding height
            const desiredFaceDist = clamp(
              surferWave.signedDistFromCrest + (Math.random() - 0.5) * 1.8,
              2.0,
              maxFaceTarget,
            );
            const candWave = sampleWaveField(spawnX, spawnZ, simT, swell, bathy, waveClass, proRealism);
            const faceDelta = desiredFaceDist - candWave.signedDistFromCrest;
            spawnX = clamp(spawnX + waveDirXSl * faceDelta, -220, 220);
            spawnZ = clamp(spawnZ + waveDirZSl * faceDelta, -88, 155);

            slb.active = true;
            slb.elapsed = 0;
            slb.duration = 4.8 + Math.random() * 1.6;
            slb.nextVisitIn = 8.5 + Math.random() * 6.5; // regular & fun without spamming
            slb.x = spawnX;
            slb.z = spawnZ;
            slb.targetFaceDist = desiredFaceDist;
          }
        }
      }
    } else {
      // Ride/drift along with the wave face & subtly shift into the surfer's path
      const slWave = sampleWaveField(slb.x, slb.z, simT, swell, bathy, waveClass, proRealism);
      const faceErr = slb.targetFaceDist - slWave.signedDistFromCrest;
      const waveTrackSpeed = clamp(slWave.phaseSpeed * 0.92 + faceErr * 2.4, -3.5, 13.5);
      slb.x += waveDirXSl * waveTrackSpeed * dt;
      slb.z += waveDirZSl * waveTrackSpeed * dt;

      // Gently nudge laterally along the wave face toward the surfer's approaching line
      // while the surfer is still ahead (stops nudging once very close so dodging always feels fair!)
      if (s.phase === "riding") {
        const dxToS = s.x - slb.x;
        const dzToS = s.z - slb.z;
        const distToS = Math.hypot(dxToS, dzToS);
        if (distToS > 2.6 && distToS < 20) {
          // Project surfer's 0.7s lookahead onto the wave-face height axis (waveDir)
          const predX = s.x + s.vx * 0.65;
          const predZ = s.z + s.vz * 0.65;
          const predWave = sampleWaveField(predX, predZ, simT, swell, bathy, waveClass, proRealism);
          const desiredPredFace = clamp(predWave.signedDistFromCrest, 1.8, 5.8);
          slb.targetFaceDist += clamp(desiredPredFace - slb.targetFaceDist, -1.7 * dt, 1.7 * dt);

          // Subtle along-wall wiggle so it feels alive and playful
          const alongProj = (predX - slb.x) * alongXSl + (predZ - slb.z) * alongZSl;
          const alongStep = clamp(alongProj * 0.35, -1.35, 1.35) * dt;
          slb.x += alongXSl * alongStep;
          slb.z += alongZSl * alongStep;
        }
      }

      slb.x = clamp(slb.x, -225, 225);
      slb.z = clamp(slb.z, -92, 155);
    }

    updateSeaLion(slWaveRoot.current, slWaveHead.current, slb, 7.9, true);

    // =========================================================================
    // 3) SANTA CRUZ "OTTER 841" (Board-Stealer) + RARE DISTANT AMBIENT OTTER
    // =========================================================================
    const op = otter841Pos.current;
    const oRoot = otter841Root.current;
    const otterActiveNow = s.otterThreat > 0.02 || s.otterStoleBoard;

    if (oRoot) {
      if (!otterActiveNow) {
        op.active = false;
        oRoot.visible = false;
        if (otterStolenBoardRef.current) otterStolenBoardRef.current.visible = false;
      } else {
        if (!op.active) {
          op.active = true;
          op.side = Math.random() < 0.5 ? 1 : -1;
          op.x = s.x + op.side * 13.5;
          op.z = s.z + 5.5;
        }
        oRoot.visible = true;

        let targetX = s.x;
        let targetZ = s.z;
        let moveSpd = 4.2;
        let deckLift = 0.02;

        if (s.otterStoleBoard) {
          const e = s.otterStealElapsed;
          const driftX = op.side * 3.2;
          const driftZ = 2.6;
          targetX = s.otterStealX + driftX * e;
          targetZ = s.otterStealZ + driftZ * e;
          moveSpd = e < 0.35 ? 16 : 5.5;
          deckLift = 0.19;
        } else {
          const approachDist = 13.5 - s.otterThreat * 12.1;
          const bobSide = Math.sin(t * 1.4) * (1 - s.otterThreat) * 1.5;
          targetX = s.x + op.side * approachDist;
          targetZ = s.z + 4.5 * (1 - s.otterThreat) + bobSide;
          moveSpd = 6.5 + s.otterThreat * 4.5;
        }

        const toX = targetX - op.x;
        const toZ = targetZ - op.z;
        const dist = Math.hypot(toX, toZ);
        if (dist > 0.04) {
          const step = Math.min(dist, moveSpd * dt);
          op.x += (toX / dist) * step;
          op.z += (toZ / dist) * step;
          const desiredYaw = Math.atan2(-toX, -toZ);
          let dy = desiredYaw - op.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          op.yaw += dy * Math.min(1, dt * 5.0);
        }

        const ow = sampleWaveField(op.x, op.z, simT, swell, bathy, waveClass, proRealism);
        const popBlend = s.otterStoleBoard ? 1 : clamp(s.otterThreat * 4.5, 0, 1);
        oRoot.position.set(
          op.x,
          ow.height + deckLift - (1 - popBlend) * 0.75 + Math.sin(t * 3.1) * 0.05,
          op.z,
        );
        oRoot.rotation.order = "YXZ";
        oRoot.rotation.y = op.yaw;
        oRoot.rotation.z = Math.sin(t * 2.4) * 0.1;
        oRoot.rotation.x = Math.sin(t * 1.8) * 0.06;

        if (otter841Paws.current) {
          otter841Paws.current.rotation.x = Math.sin(t * (s.otterStoleBoard ? 5.5 : 4.2)) * 0.28;
        }
        if (otter841Feet.current) {
          otter841Feet.current.rotation.x = Math.sin(t * (s.otterStoleBoard ? 3.5 : 7.5)) * 0.32;
        }
        if (otterStolenBoardRef.current) {
          otterStolenBoardRef.current.visible = s.otterStoleBoard;
        }
      }
    }

    // Distant ambient sea otter every ~75–115s
    const oa = otterAmbState.current;
    if (otterAmbRoot.current) {
      if (!oa.active) {
        oa.nextVisitIn -= dt;
        if (oa.nextVisitIn <= 0 && !otterActiveNow) {
          oa.active = true;
          oa.elapsed = 0;
          oa.duration = 10 + Math.random() * 4;
          oa.nextVisitIn = 75 + Math.random() * 40;
          oa.driftDir = Math.random() < 0.5 ? 1 : -1;
          oa.x = clamp(s.x + oa.driftDir * (18 + Math.random() * 10), -230, 230);
          oa.z = clamp(s.z + 12 + Math.random() * 14, -85, 155);
        }
        otterAmbRoot.current.visible = false;
      } else {
        oa.elapsed += dt;
        if (oa.elapsed >= oa.duration) {
          oa.active = false;
          otterAmbRoot.current.visible = false;
        } else {
          otterAmbRoot.current.visible = true;
          oa.x -= oa.driftDir * 0.45 * dt;
          const rise = Math.min(
            clamp(oa.elapsed / 1.0, 0, 1),
            clamp((oa.duration - oa.elapsed) / 1.0, 0, 1),
          );
          const aw = sampleWaveField(oa.x, oa.z, simT, swell, bathy, waveClass, proRealism);
          otterAmbRoot.current.position.set(
            oa.x,
            aw.height + 0.04 - (1 - rise) * 0.9 + Math.sin(t * 2.2) * 0.05,
            oa.z,
          );
          otterAmbRoot.current.rotation.set(
            Math.sin(t * 1.4) * 0.06,
            oa.driftDir > 0 ? 1.1 : -1.1,
            Math.sin(t * 1.9) * 0.09,
          );
          if (otterAmbPaws.current) {
            otterAmbPaws.current.rotation.x = Math.sin(t * 3.8) * 0.24;
          }
          if (otterAmbFeet.current) {
            otterAmbFeet.current.rotation.x = Math.sin(t * 4.5) * 0.22;
          }
        }
      }
    }
  });

  return (
    <group>
      {/* Earnable 3-Dolphin Protective Escort Pod ([P]) */}
      <DolphinRig rootRef={dol0Root} flukeRef={dol0Fluke} geoms={dolphinGeoms} scale={1.12} />
      <DolphinRig rootRef={dol1Root} flukeRef={dol1Fluke} geoms={dolphinGeoms} scale={1.0} />
      <DolphinRig rootRef={dol2Root} flukeRef={dol2Fluke} geoms={dolphinGeoms} scale={0.96} />

      {/* Curious Spy-Hopping & Wave-Blocking Sea Lions */}
      <SeaLionRig rootRef={slWipeRoot} headRef={slWipeHead} scale={1.08} />
      <SeaLionRig rootRef={slAmbRoot} headRef={slAmbHead} scale={0.95} />
      <SeaLionRig rootRef={slWaveRoot} headRef={slWaveHead} scale={1.16} />

      {/* Santa Cruz Sea Otter 841 (Board-Stealer) + Distant Ambient Otter */}
      <SeaOtterRig
        rootRef={otter841Root}
        pawsRef={otter841Paws}
        feetRef={otter841Feet}
        stolenBoardRef={otterStolenBoardRef}
        boardColor={board.color}
        scale={1.08}
      />
      <SeaOtterRig
        rootRef={otterAmbRoot}
        pawsRef={otterAmbPaws}
        feetRef={otterAmbFeet}
        boardColor={board.color}
        scale={0.95}
      />
    </group>
  );
}
