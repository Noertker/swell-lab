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

  // ── 1) 2-Dolphin Pod Refs ──
  const dol0Root = useRef<Group>(null);
  const dol0Fluke = useRef<Group>(null);
  const dol1Root = useRef<Group>(null);
  const dol1Fluke = useRef<Group>(null);

  const dolphinState = useRef({
    active: false,
    mode: "surf" as "surf" | "porpoise",
    elapsed: 0,
    duration: 13,
    nextVisitIn: 25 + Math.random() * 7, // first special visit ~25–32s in, then every ~48–75s
    sideSign: 1,
    anchorX: -90,
    anchorZ: 30,
  });

  // ── 2) Curious Spy-Hopping Sea Lion Refs ──
  const slWipeRoot = useRef<Group>(null);
  const slWipeHead = useRef<Group>(null);
  const slAmbRoot = useRef<Group>(null);
  const slAmbHead = useRef<Group>(null);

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

    // =========================================================================
    // 1) 2-DOLPHIN POD (Special Wave-Surfing & Porpoising Visits Every ~48–75s)
    // =========================================================================
    const ds = dolphinState.current;
    const dolRigs = [
      { root: dol0Root.current, fluke: dol0Fluke.current, idx: 0 },
      { root: dol1Root.current, fluke: dol1Fluke.current, idx: 1 },
    ];

    if (!ds.active) {
      ds.nextVisitIn -= dt;
      if (ds.nextVisitIn <= 0) {
        ds.active = true;
        ds.elapsed = 0;
        ds.duration = 11 + Math.random() * 4;
        ds.mode = ds.mode === "surf" ? "porpoise" : "surf";
        ds.sideSign = Math.random() < 0.5 ? reefSide : -reefSide;
        ds.anchorX = s.x + ds.sideSign * (10 + Math.random() * 6);
        ds.anchorZ = s.z + (ds.mode === "surf" ? 18 : 15);
      } else {
        for (const r of dolRigs) {
          if (r.root) r.root.visible = false;
        }
      }
    }

    if (ds.active) {
      ds.elapsed += dt;
      const prog = ds.elapsed / ds.duration;
      if (prog >= 1) {
        ds.active = false;
        ds.nextVisitIn = 48 + Math.random() * 27; // 48–75s between special pod visits
        for (const r of dolRigs) {
          if (r.root) r.root.visible = false;
        }
      } else {
        const diveEnv =
          prog < 0.1 ? prog / 0.1 : prog > 0.88 ? (1 - prog) / 0.12 : 1;
        const diveDepthOffset = (1 - diveEnv) * -3.5;

        const swellRad = (swell.angleDeg * Math.PI) / 180;
        const waveDirX = Math.sin(swellRad);
        const waveDirZ = -Math.cos(swellRad);
        const alongX = reefSide * Math.cos(swellRad);
        const alongZ = reefSide * Math.sin(swellRad);

        for (const r of dolRigs) {
          if (!r.root) continue;
          r.root.visible = true;
          const phaseOff = r.idx * 0.65;
          const latSpread = (r.idx - 0.5) * 2.8;
          const zSpread = r.idx === 0 ? -0.9 : 0.9;

          let dx = 0;
          let dz = 0;
          let yaw = 0;
          let leapY = 0;
          let leapPitch = 0;

          if (ds.mode === "surf") {
            const travelAlong = (ds.elapsed - ds.duration * 0.35) * 4.8;
            const waveZ = s.heroWaveZ + 1.6 + zSpread;
            dx = s.x + reefSide * (9.0 + r.idx * 2.6) + alongX * travelAlong * 0.55;
            dz = waveZ + alongZ * travelAlong * 0.35 + latSpread * 0.35;
            const fwdX = waveDirX * 0.72 + alongX * 0.68;
            const fwdZ = waveDirZ * 0.72 + alongZ * 0.68;
            yaw = Math.atan2(-fwdX, -fwdZ);

            const leapCycle = (ds.elapsed * 0.34 + phaseOff * 0.45) % 1;
            if (leapCycle < 0.42) {
              const u = leapCycle / 0.42;
              leapY = Math.sin(u * Math.PI) * 1.15 - 0.12;
              leapPitch = Math.cos(u * Math.PI) * 0.58;
            } else {
              leapY = -0.14 + Math.sin(t * 3.5 + phaseOff) * 0.08;
              leapPitch = -0.1;
            }
          } else {
            const cruiseX = ds.anchorX + ds.sideSign * -1 * (ds.elapsed - ds.duration * 0.45) * 4.4;
            const cruiseZ = ds.anchorZ + Math.sin(ds.elapsed * 0.35) * 5.0 + latSpread;
            dx = cruiseX + zSpread;
            dz = cruiseZ;
            const vx = ds.sideSign * -4.4;
            const vz = Math.cos(ds.elapsed * 0.35) * 1.75;
            yaw = Math.atan2(-vx, -vz);

            const porp = (ds.elapsed * 0.48 + phaseOff * 0.35) % 1;
            if (porp < 0.55) {
              const u = porp / 0.55;
              leapY = Math.sin(u * Math.PI) * 1.25 - 0.22;
              leapPitch = Math.cos(u * Math.PI) * 0.68;
            } else {
              const u = (porp - 0.55) / 0.45;
              leapY = -0.25 - Math.sin(u * Math.PI) * 0.55;
              leapPitch = -Math.cos(u * Math.PI) * 0.22;
            }
          }

          const w = sampleWaveField(dx, dz, simT, swell, bathy, waveClass, proRealism);
          r.root.position.set(dx, w.height + leapY + diveDepthOffset, dz);
          r.root.rotation.order = "YXZ";
          r.root.rotation.y = yaw;
          r.root.rotation.x = leapPitch;
          r.root.rotation.z = Math.sin(t * 2.2 + phaseOff) * 0.1;

          if (r.fluke) {
            r.fluke.rotation.x = Math.sin(t * 9.5 + phaseOff * 2.0) * 0.44;
          }
        }
      }
    }

    // =========================================================================
    // 2) CURIOUS SPY-HOPPING SEA LIONS (~50% of Wipeouts + Rare Ambient Visits)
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
      const popIn = clamp(st.elapsed / 0.75, 0, 1);
      const duckOut = clamp((st.duration - st.elapsed) / 0.85, 0, 1);
      const rise = Math.min(popIn, duckOut);
      const smoothRise = rise * rise * (3 - 2 * rise);

      const w = sampleWaveField(st.x, st.z, simT, swell, bathy, waveClass, proRealism);
      const bob = Math.sin(t * 2.4 + seed) * 0.08;
      root.position.set(st.x, w.height - 0.95 + smoothRise * 1.12 + bob, st.z);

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
    };

    updateSeaLion(slWipeRoot.current, slWipeHead.current, slw, 1.3);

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
    updateSeaLion(slAmbRoot.current, slAmbHead.current, sla, 4.7);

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
      {/* Sleek 2-Dolphin Bottlenose Pod */}
      <DolphinRig rootRef={dol0Root} flukeRef={dol0Fluke} geoms={dolphinGeoms} scale={1.12} />
      <DolphinRig rootRef={dol1Root} flukeRef={dol1Fluke} geoms={dolphinGeoms} scale={0.98} />

      {/* Curious Spy-Hopping Sea Lions */}
      <SeaLionRig rootRef={slWipeRoot} headRef={slWipeHead} scale={1.08} />
      <SeaLionRig rootRef={slAmbRoot} headRef={slAmbHead} scale={0.95} />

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
