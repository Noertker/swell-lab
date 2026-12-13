import { useEffect, useMemo } from "react";
import {
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Shape,
} from "three/webgpu";
import type { BoardConfig } from "../sim/types";
import { resolveBoardConfig, type ResolvedBoardConfig } from "../sim/surfPhysics";

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Evaluates smooth C1/C2 surfboard half-width at normalized position t in [0 (tail) .. 1 (nose)].
 * Uses continuous superellipse curves from the wide point to the nose & tail — ZERO kinks or pinched tips!
 */
function evalBoardHalfWidth(t: number, cfg: ResolvedBoardConfig, maxHalfWidth: number): number {
  // Real big-wave guns carry their wide point forward of center (~54.5%) for paddle foam
  // under the chest and a long, continuous sweeping tail rail — zero midpoint hip/kink!
  const tWide = cfg.shape === "gun" ? 0.545 : cfg.tailStyle === "pin" ? 0.525 : 0.505;

  if (t >= tWide) {
    // Smooth C² superellipse nose (p >= 1.95 guarantees zero tangent/curvature kink at wide point!)
    const u = clamp((t - tWide) / (1 - tWide), 0, 1);
    const noseFull = clamp((cfg.noseWidth - 0.3) / 0.68, 0, 1);
    const pNose = 1.95 + noseFull * 1.15; // 1.95 (sleek curved gun beak) -> 3.10 (broad noserider)
    const qNose = 0.96 - noseFull * 0.58; // 0.96 (pulled-in gun/shortboard) -> 0.38 (full noserider)
    const profile = Math.pow(Math.max(0, 1 - Math.pow(u, pNose)), qNose);
    return maxHalfWidth * profile;
  }

  // Tail half: v = 0 at wide point -> v = 1 at tail end
  const v = clamp((tWide - t) / tWide, 0, 1);
  const tailFull = clamp((cfg.tailWidth - 0.28) / 0.62, 0, 1);

  if (cfg.tailStyle === "pin") {
    // Smooth continuous teardrop big-wave gun pin tail (p >= 1.92 eliminates midpoint hip!)
    const pTail = 1.92 + tailFull * 0.48;
    const qTail = 1.18 - tailFull * 0.36;
    const profile = Math.pow(Math.max(0, 1 - Math.pow(v, pTail)), qTail);
    return maxHalfWidth * profile;
  }

  if (cfg.tailStyle === "round") {
    // Smooth continuous semi-elliptical rounded tail arc
    const pTail = 2.05 + tailFull * 0.9;
    const qTail = 0.52 - tailFull * 0.1;
    const profile = Math.pow(Math.max(0, 1 - Math.pow(v, pTail)), qTail);
    return maxHalfWidth * profile;
  }

  if (cfg.tailStyle === "squash") {
    // Wide boxy squash tail block with clean flat rear transom & slightly rounded outer corners
    const tailBlockFrac = 0.36 + tailFull * 0.42;
    const exp = 1.55 + tailFull * 1.1;
    const baseCurve = 1 - (1 - tailBlockFrac) * Math.pow(v, exp);
    const cornerT = clamp((v - 0.94) / 0.06, 0, 1);
    const cornerRound = 1 - cornerT * cornerT * 0.12;
    return maxHalfWidth * baseCurve * cornerRound;
  }

  // Swallow tail: holds wide sleek rails out to twin pointed tips flanking the deep V-notch
  const swallowTipFrac = 0.44 + tailFull * 0.4;
  const exp = 1.55 + tailFull * 1.1;
  const baseCurve = 1 - (1 - swallowTipFrac) * Math.pow(v, exp);
  return maxHalfWidth * baseCurve;
}

function evalRockerY(t: number, cfg: ResolvedBoardConfig): number {
  const noseLift =
    Math.pow(Math.max(0, (t - 0.44) / 0.56), 2.25) * (0.032 + cfg.noseRocker * 0.195);
  const tailLift =
    Math.pow(Math.max(0, (0.38 - t) / 0.38), 2.05) * (0.012 + cfg.tailRocker * 0.095);
  return noseLift + tailLift;
}

function evalThickness(t: number, cfg: ResolvedBoardConfig, maxThick: number): number {
  const endFoilPow =
    cfg.railProfile === "pinched" ? 0.56 : cfg.railProfile === "soft" ? 0.38 : 0.46;
  const sinVal = Math.sin(clamp(t, 0.002, 0.998) * Math.PI);
  const naturalFoil = Math.pow(sinVal, endFoilPow);
  // Give squash & swallow tails realistic solid tail-block thickness (~24% maxThick) so the flat
  // transom and V-notch edges read crisply in 3D lighting!
  if (t < 0.2 && (cfg.tailStyle === "squash" || cfg.tailStyle === "swallow")) {
    const tailBlend = 1 - t / 0.2;
    const tailEdgeFloor = 0.24 * tailBlend + naturalFoil * (1 - tailBlend);
    return maxThick * Math.max(naturalFoil, tailEdgeFloor);
  }
  return maxThick * Math.max(0.05, naturalFoil);
}

/**
 * Builds a high-detail lofted 3D surfboard BufferGeometry driven by every parameter
 * in BoardConfig (length, width, thickness, nose/tail fullness, tail style,
 * independent nose & tail rocker, bottom contour, rail foil profile, and resin colors).
 *
 * Board local orientation: Nose points toward -Z, Tail toward +Z, Deck toward +Y.
 */
export function buildSurfboardGeometry(board: BoardConfig, detailScale = 1): BufferGeometry {
  const cfg = resolveBoardConfig(board);
  const lengthM = cfg.lengthFt * 0.3048 * 1.18;
  const maxHalfWidth = cfg.widthIn * 0.0254 * 0.5 * 1.16;
  const maxThick = cfg.thicknessIn * 0.0254 * 1.05;

  const segZ = detailScale > 1 ? 56 : 36;
  const segX = detailScale > 1 ? 24 : 16;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const baseColor = new Color(cfg.color);
  const railColor = cfg.railColor
    ? new Color(cfg.railColor)
    : baseColor.clone().multiplyScalar(0.84);
  const bottomColor = baseColor.clone().lerp(new Color("#f8fafc"), 0.14);

  // Rail foil shaping exponents
  const deckExp =
    cfg.railProfile === "soft" ? 0.56 : cfg.railProfile === "pinched" ? 0.92 : 0.72;
  const bottomEdgeExp =
    cfg.railProfile === "soft" ? 0.66 : cfg.railProfile === "pinched" ? 1.06 : 0.85;

  const ringVerts = segX * 2;
  const zTValues: number[] = [];
  for (let iz = 0; iz <= segZ; iz++) {
    // Cosine-spaced longitudinal stations pack high resolution smoothly into the nose & tail curves!
    const u = iz / segZ;
    zTValues.push(0.5 - 0.5 * Math.cos(u * Math.PI));
  }

  for (let iz = 0; iz <= segZ; iz++) {
    const t = zTValues[iz]; // 0 = tail (+Z), 1 = nose (-Z)
    const zBase = (0.5 - t) * lengthM;
    const hw = Math.max(0.0025, evalBoardHalfWidth(t, cfg, maxHalfWidth));
    const rockerY = evalRockerY(t, cfg);
    const thickAtZ = evalThickness(t, cfg, maxThick);

    const midEnvelope = Math.sin(clamp((t - 0.05) / 0.85, 0, 1) * Math.PI);
    const aftEnvelope = Math.sin(clamp((t - 0.02) / 0.58, 0, 1) * Math.PI);

    for (let ir = 0; ir < ringVerts; ir++) {
      const theta = (ir / ringVerts) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const absX = Math.abs(cosT);

      const x = cosT * hw;
      let zLocal = zBase;

      // Deep crisp retro swallow V-notch (~8.8–12.4% of board length) carving cleanly between twin tips!
      if (cfg.tailStyle === "swallow" && t < 0.26) {
        const notchFalloff = Math.pow(1 - t / 0.26, 1.55);
        const vShape = Math.pow(1 - absX, 0.85);
        const swallowDepthFrac = 0.088 + clamp((cfg.tailWidth - 0.28) / 0.62, 0, 1) * 0.036;
        const notchDepth = notchFalloff * vShape * lengthM * swallowDepthFrac;
        zLocal -= notchDepth;
      }

      const isTop = sinT >= 0;
      let yOffset: number;
      if (isTop) {
        yOffset = Math.pow(sinT, deckExp) * thickAtZ * 0.66;
      } else {
        yOffset = -Math.pow(-sinT, bottomEdgeExp) * thickAtZ * 0.36;
        const bottomWeight = Math.pow(-sinT, 1.2);
        if (cfg.bottomContour === "single") {
          const singleDepth = (1 - absX * absX) * midEnvelope * maxThick * 0.24;
          yOffset += singleDepth * bottomWeight;
        } else if (cfg.bottomContour === "double") {
          const channel = Math.sin(Math.min(1, absX) * Math.PI);
          const doubleDepth = channel * channel * aftEnvelope * maxThick * 0.25;
          const midSingle = (1 - absX * absX) * midEnvelope * maxThick * 0.1;
          yOffset += (doubleDepth + midSingle) * bottomWeight;
        } else if (cfg.bottomContour === "vee") {
          const veeDrop = (1 - absX) * aftEnvelope * maxThick * 0.22;
          yOffset -= veeDrop * bottomWeight;
        }
      }

      positions.push(x, rockerY + yOffset, zLocal);

      // Smooth fiberglass rail-to-deck color transition (no blurry vertex-tinted stringer shadow!)
      const railBlend = clamp(1 - Math.abs(sinT) / 0.36, 0, 1);
      const surfCol = isTop ? baseColor : bottomColor;
      const colR = surfCol.r + (railColor.r - surfCol.r) * railBlend * railBlend;
      const colG = surfCol.g + (railColor.g - surfCol.g) * railBlend * railBlend;
      const colB = surfCol.b + (railColor.b - surfCol.b) * railBlend * railBlend;
      colors.push(colR, colG, colB);
    }
  }

  for (let iz = 0; iz < segZ; iz++) {
    for (let ir = 0; ir < ringVerts; ir++) {
      const nextIr = (ir + 1) % ringVerts;
      const a = iz * ringVerts + ir;
      const b = iz * ringVerts + nextIr;
      const c = (iz + 1) * ringVerts + ir;
      const d = (iz + 1) * ringVerts + nextIr;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Close the tail transom cleanly for squash & swallow tails (pair top & bottom ring vertices across iz = 0!)
  if (cfg.tailStyle === "squash" || cfg.tailStyle === "swallow") {
    for (let ir = 0; ir < segX; ir++) {
      const topA = ir;
      const topB = ir + 1;
      const botA = (ringVerts - ir) % ringVerts;
      const botB = (ringVerts - (ir + 1)) % ringVerts;
      if (topA !== botA && topB !== botB) {
        indices.push(topA, topB, botA);
        indices.push(topB, botB, botA);
      } else if (topA === botA) {
        indices.push(topA, topB, botB);
      } else {
        indices.push(topA, topB, botA);
      }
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
 * Builds a razor-clean, thin cedar wood center stringer strip that follows the exact
 * deck & bottom rocker + thickness curve without causing any shading crease on the hull!
 */
function buildStringerGeometry(board: BoardConfig): BufferGeometry {
  const cfg = resolveBoardConfig(board);
  const lengthM = cfg.lengthFt * 0.3048 * 1.18;
  const maxThick = cfg.thicknessIn * 0.0254 * 1.05;
  const halfW = 0.0042; // ~8mm classic cedar wood stringer
  const segZ = 44;

  const positions: number[] = [];
  const indices: number[] = [];

  const tStart = cfg.tailStyle === "swallow" ? 0.115 : 0.015;
  const tEnd = 0.985;
  const swallowDepthFrac = 0.088 + clamp((cfg.tailWidth - 0.28) / 0.62, 0, 1) * 0.036;

  for (let i = 0; i <= segZ; i++) {
    const t = tStart + (i / segZ) * (tEnd - tStart);
    let z = (0.5 - t) * lengthM;
    if (cfg.tailStyle === "swallow" && t < 0.26) {
      const notchFalloff = Math.pow(1 - t / 0.26, 1.55);
      z -= notchFalloff * lengthM * swallowDepthFrac;
    }
    const rockerY = evalRockerY(t, cfg);
    const thickAtZ = evalThickness(t, cfg, maxThick);
    const yTop = rockerY + thickAtZ * 0.66 + 0.0018;
    const midEnvelope = Math.sin(clamp((t - 0.05) / 0.85, 0, 1) * Math.PI);
    const aftEnvelope = Math.sin(clamp((t - 0.02) / 0.58, 0, 1) * Math.PI);
    let botContourOff = 0;
    if (cfg.bottomContour === "single") botContourOff = midEnvelope * maxThick * 0.24;
    else if (cfg.bottomContour === "double") botContourOff = midEnvelope * maxThick * 0.1;
    else if (cfg.bottomContour === "vee") botContourOff = -aftEnvelope * maxThick * 0.22;
    const yBot = rockerY - thickAtZ * 0.36 + botContourOff - 0.0018;

    // 4 verts per slice: top-left, top-right, bot-right, bot-left
    positions.push(
      -halfW, yTop, z,
      halfW, yTop, z,
      halfW, yBot, z,
      -halfW, yBot, z,
    );
  }

  for (let i = 0; i < segZ; i++) {
    const o = i * 4;
    const n = (i + 1) * 4;
    // Top face (normal +Y)
    indices.push(o + 0, n + 0, o + 1, o + 1, n + 0, n + 1);
    // Bottom face (normal -Y)
    indices.push(o + 3, o + 2, n + 3, o + 2, n + 2, n + 3);
  }

  const geom = new BufferGeometry();
  geom.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a sleek tapered surfboard traction pad matching the tail outline width,
 * with a subtle kick-tail wedge at the rear!
 */
function buildTractionPadGeometry(board: BoardConfig): BufferGeometry {
  const cfg = resolveBoardConfig(board);
  const lengthM = cfg.lengthFt * 0.3048 * 1.18;
  const maxHalfWidth = cfg.widthIn * 0.0254 * 0.5 * 1.16;

  const padLen = Math.min(0.35, lengthM * 0.165);
  const tRear = cfg.tailStyle === "swallow" ? 0.135 : cfg.tailStyle === "pin" ? 0.135 : 0.075;
  const tFront = Math.min(0.42, tRear + padLen / lengthM);

  const wRear = Math.max(0.032, evalBoardHalfWidth(tRear, cfg, maxHalfWidth) * 0.7);
  const wFront = Math.max(0.06, evalBoardHalfWidth(tFront, cfg, maxHalfWidth) * 0.74);

  const shape = new Shape();
  // Shape X = board X, Shape Y = board -Z (so front is +padLen/2, rear is -padLen/2 after rotateX(-PI/2))
  const hl = padLen * 0.5;
  shape.moveTo(-wRear, -hl);
  shape.lineTo(wRear, -hl);
  shape.lineTo(wFront, hl - 0.035);
  shape.quadraticCurveTo(wFront, hl, wFront * 0.76, hl);
  shape.lineTo(-wFront * 0.76, hl);
  shape.quadraticCurveTo(-wFront, hl, -wFront, hl - 0.035);
  shape.closePath();

  const extrude = new ExtrudeGeometry(shape, {
    depth: 0.008,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  // Rotate so shape X -> board X, shape +Y -> board -Z (noseward), extrude +Z -> board +Y (up)
  extrude.rotateX(-Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * Builds a sleek, swept-back curved dolphin / keel / single surfboard fin using Shape + ExtrudeGeometry.
 * Oriented in board local space: base along Z (front at -Z, trailing rake toward +Z), blade pointing down (-Y).
 */
export function buildSurfFinGeometry(
  baseLen: number,
  depth: number,
  thickness: number,
  style: "dolphin" | "keel" | "single",
): BufferGeometry {
  const shape = new Shape();
  const frontX = -baseLen * 0.5;
  const backX = baseLen * 0.5;
  const tipX =
    style === "keel"
      ? backX + baseLen * 0.24
      : style === "single"
        ? backX + baseLen * 0.36
        : backX + baseLen * 0.3;
  const tipY = -depth;

  shape.moveTo(frontX, 0.015);
  shape.bezierCurveTo(
    frontX + baseLen * (style === "keel" ? 0.36 : 0.28),
    -depth * (style === "keel" ? 0.62 : 0.44),
    tipX - baseLen * (style === "keel" ? 0.26 : 0.34),
    tipY * 0.94,
    tipX,
    tipY,
  );
  shape.bezierCurveTo(
    tipX - baseLen * (style === "keel" ? 0.02 : 0.14),
    tipY * 0.54,
    backX - baseLen * (style === "keel" ? 0.04 : 0.18),
    -depth * 0.28,
    backX,
    0.015,
  );
  shape.closePath();

  const extrude = new ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.45,
    bevelSize: Math.min(0.008, thickness * 0.7),
    bevelSegments: 2,
    curveSegments: 14,
  });
  extrude.translate(0, 0, -thickness * 0.5);
  extrude.rotateY(-Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

interface SurfboardMeshProps {
  board: BoardConfig;
  highDetail?: boolean;
  showTractionPad?: boolean;
}

/**
 * Reusable 3D surfboard mesh (hull + cedar stringer + tapered traction pad + fins)
 * shared by both the live ocean SurferAndBoard rig and the 3D Shaping Bay!
 */
export function SurfboardMesh({
  board,
  highDetail = false,
  showTractionPad = true,
}: SurfboardMeshProps) {
  const cfg = useMemo(() => resolveBoardConfig(board), [board]);
  const boardLengthM = cfg.lengthFt * 0.3048 * 1.18;
  const maxHalfWidth = cfg.widthIn * 0.0254 * 0.5 * 1.16;
  const maxThick = cfg.thicknessIn * 0.0254 * 1.05;

  const boardGeom = useMemo(
    () => buildSurfboardGeometry(cfg, highDetail ? 2 : 1),
    [
      cfg.shape,
      cfg.lengthFt,
      cfg.widthIn,
      cfg.thicknessIn,
      cfg.volumeL,
      cfg.noseWidth,
      cfg.tailWidth,
      cfg.tailStyle,
      cfg.noseRocker,
      cfg.tailRocker,
      cfg.bottomContour,
      cfg.railProfile,
      cfg.color,
      cfg.railColor,
      highDetail,
    ],
  );
  const stringerGeom = useMemo(
    () => buildStringerGeometry(cfg),
    [
      cfg.shape,
      cfg.lengthFt,
      cfg.thicknessIn,
      cfg.tailWidth,
      cfg.tailStyle,
      cfg.noseRocker,
      cfg.tailRocker,
      cfg.bottomContour,
      cfg.railProfile,
    ],
  );
  const tractionPadGeom = useMemo(
    () => buildTractionPadGeometry(cfg),
    [cfg.shape, cfg.lengthFt, cfg.widthIn, cfg.tailWidth, cfg.tailStyle],
  );

  const thrusterCenterGeom = useMemo(() => buildSurfFinGeometry(0.16, 0.175, 0.014, "dolphin"), []);
  const thrusterSideGeom = useMemo(() => buildSurfFinGeometry(0.155, 0.165, 0.013, "dolphin"), []);
  const quadRearGeom = useMemo(() => buildSurfFinGeometry(0.135, 0.14, 0.012, "dolphin"), []);
  const keelFinGeom = useMemo(() => buildSurfFinGeometry(0.24, 0.165, 0.015, "keel"), []);
  const singleFinGeom = useMemo(() => buildSurfFinGeometry(0.21, 0.26, 0.018, "single"), []);

  useEffect(() => () => boardGeom.dispose(), [boardGeom]);
  useEffect(() => () => stringerGeom.dispose(), [stringerGeom]);
  useEffect(() => () => tractionPadGeom.dispose(), [tractionPadGeom]);
  useEffect(
    () => () => {
      thrusterCenterGeom.dispose();
      thrusterSideGeom.dispose();
      quadRearGeom.dispose();
      keelFinGeom.dispose();
      singleFinGeom.dispose();
    },
    [thrusterCenterGeom, thrusterSideGeom, quadRearGeom, keelFinGeom, singleFinGeom],
  );

  // Position traction pad cleanly on top of the local tail deck rocker & foil
  const padLen = Math.min(0.35, boardLengthM * 0.165);
  const tRear = cfg.tailStyle === "swallow" ? 0.135 : cfg.tailStyle === "pin" ? 0.105 : 0.075;
  const tPadMid = tRear + (padLen * 0.5) / boardLengthM;
  const padZ = (0.5 - tPadMid) * boardLengthM;
  const padY =
    evalRockerY(tPadMid, cfg) + evalThickness(tPadMid, cfg, maxThick) * 0.66 + 0.002;
  const padSlopePitch = Math.atan2(
    evalRockerY(tRear, cfg) - evalRockerY(tRear + padLen / boardLengthM, cfg),
    padLen,
  );

  // Position fins cleanly along the local tail width & rocker curve
  const sideFinT = 0.19;
  const sideFinX = clamp(evalBoardHalfWidth(sideFinT, cfg, maxHalfWidth) * 0.68, 0.075, 0.195);
  const quadRearX = clamp(evalBoardHalfWidth(0.11, cfg, maxHalfWidth) * 0.52, 0.055, 0.14);
  const sideFinY = evalRockerY(sideFinT, cfg) - evalThickness(sideFinT, cfg, maxThick) * 0.25;
  const rearFinY = evalRockerY(0.1, cfg) - evalThickness(0.1, cfg, maxThick) * 0.22;
  const hidePad = !showTractionPad || (cfg.shape === "longboard" && cfg.fins === "single");

  return (
    <group>
      {/* Procedurally Sculpted 3D Surfboard Hull (keyed by uuid: Three.js WebGPU requires a new mesh for new BufferGeometry!) */}
      <mesh key={boardGeom.uuid} geometry={boardGeom} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.18} metalness={0.06} />
      </mesh>

      {/* Crisp Cedar Wood Stringer */}
      <mesh key={stringerGeom.uuid} geometry={stringerGeom}>
        <meshStandardMaterial color="#6b4423" roughness={0.55} metalness={0.02} />
      </mesh>

      {/* Sleek Tapered Tail Traction Pad */}
      {!hidePad && (
        <mesh
          key={tractionPadGeom.uuid}
          geometry={tractionPadGeom}
          position={[0, padY, padZ]}
          rotation={[padSlopePitch, 0, 0]}
        >
          <meshStandardMaterial color="#18181b" roughness={0.94} />
        </mesh>
      )}

      {/* Sculpted Swept Surfboard Fins */}
      {cfg.fins === "single" && (
        <mesh position={[0, rearFinY, boardLengthM * 0.36]} geometry={singleFinGeom}>
          <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.12} />
        </mesh>
      )}

      {cfg.fins === "twin" && (
        <>
          <mesh
            position={[-sideFinX, sideFinY, boardLengthM * 0.32]}
            rotation={[0, 0.07, 0.12]}
            geometry={keelFinGeom}
          >
            <meshStandardMaterial color="#1e293b" roughness={0.25} metalness={0.12} />
          </mesh>
          <mesh
            position={[sideFinX, sideFinY, boardLengthM * 0.32]}
            rotation={[0, -0.07, -0.12]}
            geometry={keelFinGeom}
          >
            <meshStandardMaterial color="#1e293b" roughness={0.25} metalness={0.12} />
          </mesh>
        </>
      )}

      {cfg.fins === "thruster" && (
        <>
          <mesh position={[0, rearFinY, boardLengthM * 0.4]} geometry={thrusterCenterGeom}>
            <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.12} />
          </mesh>
          <mesh
            position={[-sideFinX, sideFinY, boardLengthM * 0.31]}
            rotation={[0, 0.08, 0.13]}
            geometry={thrusterSideGeom}
          >
            <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.12} />
          </mesh>
          <mesh
            position={[sideFinX, sideFinY, boardLengthM * 0.31]}
            rotation={[0, -0.08, -0.13]}
            geometry={thrusterSideGeom}
          >
            <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.12} />
          </mesh>
        </>
      )}

      {cfg.fins === "quad" && (
        <>
          {/* Front Quad Fins */}
          <mesh
            position={[-sideFinX, sideFinY, boardLengthM * 0.29]}
            rotation={[0, 0.08, 0.13]}
            geometry={thrusterSideGeom}
          >
            <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.12} />
          </mesh>
          <mesh
            position={[sideFinX, sideFinY, boardLengthM * 0.29]}
            rotation={[0, -0.08, -0.13]}
            geometry={thrusterSideGeom}
          >
            <meshStandardMaterial color="#0f172a" roughness={0.25} metalness={0.12} />
          </mesh>
          {/* Rear Quad Trailers */}
          <mesh
            position={[-quadRearX, rearFinY, boardLengthM * 0.39]}
            rotation={[0, 0.05, 0.09]}
            geometry={quadRearGeom}
          >
            <meshStandardMaterial color="#1e293b" roughness={0.25} metalness={0.12} />
          </mesh>
          <mesh
            position={[quadRearX, rearFinY, boardLengthM * 0.39]}
            rotation={[0, -0.05, -0.09]}
            geometry={quadRearGeom}
          >
            <meshStandardMaterial color="#1e293b" roughness={0.25} metalness={0.12} />
          </mesh>
        </>
      )}
    </group>
  );
}
