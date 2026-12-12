import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Group, Vector3 } from "three/webgpu";
import type { BoardConfig } from "../sim/types";
import { SurfboardMesh } from "./boardGeometry";

export type ShapingCameraPreset = "studio" | "outline" | "rocker" | "bottom" | "tail";

interface ShapingRoomSceneProps {
  board: BoardConfig;
  cameraPreset: ShapingCameraPreset;
  cameraResetNonce?: number;
  flipped: boolean;
  zoom: number;
  onZoomChange: (nextZoom: number) => void;
}

/**
 * Fixed real-world base camera distances (meters) per camera preset at 1.0x zoom.
 * Never auto-scaled to board length so switching between 5'7" Fish and 9'2" Log
 * preserves true parametric 1:1 physical scale comparison!
 */
export const SHAPING_BASE_DIST_M: Record<ShapingCameraPreset, number> = {
  studio: 3.85,
  outline: 4.2,
  rocker: 3.8,
  bottom: 3.6,
  tail: 2.1,
};

export const SHAPING_ZOOM_MIN = 0.55;
export const SHAPING_ZOOM_MAX = 2.6;

/**
 * Interactive 3D Surfboard Shaping Bay rendered directly inside the main WebGPU Canvas:
 * - Authentic dark slate-blue shaping room walls & side-mounted fluorescent light bars
 *   that reveal rocker curves, rail foil, and bottom concave relief!
 * - Dynamic padded shaping racks (sawhorses) spaced automatically to board length
 * - Smooth animated deck/bottom flip + 5 fixed-scale shaper camera views + orbit & Zoom slider!
 */
export function ShapingRoomScene({
  board,
  cameraPreset,
  cameraResetNonce = 0,
  flipped,
  zoom,
  onZoomChange,
}: ShapingRoomSceneProps) {
  const { camera, gl, size } = useThree();
  // Fixed real-world sawhorse spacing & rubber floor mat so changing board length NEVER shifts/scales the room!
  const rackOffsetZ = 0.82;
  const snappedInitRef = useRef(false);

  // Guarantee full-viewport canvas sizing even on cold-start Shaping Room entry right after page load
  useEffect(() => {
    const syncViewport = () => {
      const w = size.width > 320 ? size.width : window.innerWidth;
      const h = size.height > 200 ? size.height : window.innerHeight;
      if (w > 0 && h > 0) {
        gl.setSize(w, h);
        if ("aspect" in camera && typeof camera.aspect === "number") {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        }
      }
    };
    syncViewport();
    const raf = window.requestAnimationFrame(syncViewport);
    return () => window.cancelAnimationFrame(raf);
  }, [gl, camera, size.width, size.height]);

  const boardHolderRef = useRef<Group>(null);
  const flipAngleRef = useRef(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  // Spherical orbit offsets added on top of active preset
  const orbitRef = useRef({
    yaw: 0,
    pitch: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const desiredPos = useMemo(() => new Vector3(), []);
  const desiredLook = useMemo(() => new Vector3(0, 1.02, 0), []);
  const currentLook = useRef(new Vector3(0, 1.02, 0));

  // Reset manual orbit angles smoothly whenever user clicks ANY camera preset (even the already-active one!)
  useEffect(() => {
    orbitRef.current.yaw = 0;
    orbitRef.current.pitch = 0;
  }, [cameraPreset, cameraResetNonce]);

  // Pointer drag-orbit + wheel zoom on canvas
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.tagName !== "CANVAS") return;
      orbitRef.current.dragging = true;
      orbitRef.current.lastX = e.clientX;
      orbitRef.current.lastY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!orbitRef.current.dragging) return;
      const dx = e.clientX - orbitRef.current.lastX;
      const dy = e.clientY - orbitRef.current.lastY;
      orbitRef.current.lastX = e.clientX;
      orbitRef.current.lastY = e.clientY;
      orbitRef.current.yaw -= dx * 0.0075;
      orbitRef.current.pitch = Math.max(
        -0.95,
        Math.min(1.1, orbitRef.current.pitch + dy * 0.006),
      );
    };
    const onPointerUp = () => {
      orbitRef.current.dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement)?.tagName !== "CANVAS") return;
      const next = Math.max(
        SHAPING_ZOOM_MIN,
        Math.min(SHAPING_ZOOM_MAX, Number((zoomRef.current - e.deltaY * 0.0012).toFixed(3))),
      );
      onZoomChangeRef.current(next);
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("wheel", onWheel);
    };
  }, []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    // Smoothly flip board between Deck-Up (0) and Bottom-Up (PI)
    const targetFlip = flipped || cameraPreset === "bottom" ? Math.PI : 0;
    flipAngleRef.current += (targetFlip - flipAngleRef.current) * Math.min(1, dt * 8.5);
    if (boardHolderRef.current) {
      boardHolderRef.current.rotation.z = flipAngleRef.current;
      // Lift slightly higher when flipped so deep single/thruster fins clear the cradle bar visually
      const finClearY = Math.sin(flipAngleRef.current * 0.5) * 0.06;
      boardHolderRef.current.position.y = 1.03 + finClearY;
    }

    // Fixed real-world studio camera distance (NO board-length auto-scaling!) so switching
    // between 5'7" Fish, 5'9" Shortboard, 7'6" Gun, and 9'2" Log compares true 1:1 physical sizes!
    const baseDist = SHAPING_BASE_DIST_M[cameraPreset];
    let baseYaw = 0.72;
    let basePitch = 0.34;
    let lookZ = 0;
    let lookY = 1.04;

    if (cameraPreset === "outline") {
      baseYaw = 0.0;
      basePitch = 1.46;
    } else if (cameraPreset === "rocker") {
      baseYaw = Math.PI * 0.5;
      basePitch = 0.02;
      lookY = 1.06;
    } else if (cameraPreset === "bottom") {
      baseYaw = 0.85;
      basePitch = 0.42;
      lookZ = 0;
    } else if (cameraPreset === "tail") {
      baseYaw = 0.52;
      basePitch = 0.16;
      lookZ = 0.85;
      lookY = 1.02;
    }

    const totalYaw = baseYaw + orbitRef.current.yaw;
    const totalPitch = Math.max(-0.55, Math.min(1.5, basePitch + orbitRef.current.pitch));
    const safeZoom = Math.max(SHAPING_ZOOM_MIN, Math.min(SHAPING_ZOOM_MAX, zoomRef.current));
    const dist = baseDist / safeZoom;

    const horiz = Math.cos(totalPitch) * dist;
    desiredPos.set(
      Math.sin(totalYaw) * horiz,
      Math.max(0.28, lookY + Math.sin(totalPitch) * dist),
      lookZ + Math.cos(totalYaw) * horiz,
    );
    desiredLook.set(0, lookY, lookZ);

    if ("fov" in camera && typeof camera.fov === "number") {
      const targetFov = 42;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
        camera.updateProjectionMatrix();
      }
    }

    if (!snappedInitRef.current) {
      snappedInitRef.current = true;
      camera.position.copy(desiredPos);
      currentLook.current.copy(desiredLook);
      // Ensure WebGPU canvas isn't stuck at HTML default 300x150 on cold-start entry
      const dom = gl.domElement;
      if (dom && (dom.clientWidth <= 320 || dom.clientHeight <= 200)) {
        const w = window.innerWidth;
        const h = window.innerHeight;
        gl.setSize(w, h);
        if ("aspect" in camera && typeof camera.aspect === "number") {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        }
      }
    } else {
      camera.position.lerp(desiredPos, Math.min(1, dt * 7.5));
      currentLook.current.lerp(desiredLook, Math.min(1, dt * 9));
    }
    camera.lookAt(currentLook.current);
  });

  return (
    <group>
      {/* Shaping Bay Background & Subtle Studio Depth */}
      <color attach="background" args={["#0b1522"]} />
      <fog attach="fog" args={["#0b1522", 8.5, 22]} />

      {/* Classic Surfboard Shaping Bay Lighting: Overhead Warm Fill + Cool Raking Side Tubes */}
      <ambientLight intensity={0.48} color="#cbd5e1" />
      <directionalLight
        position={[3.4, 5.2, 2.8]}
        intensity={1.75}
        color="#fff9f0"
      />
      <directionalLight
        position={[-4.0, 2.2, -1.6]}
        intensity={1.15}
        color="#bae6fd"
      />
      <pointLight position={[2.6, 1.35, 0]} intensity={3.2} distance={8} color="#e0f2fe" />
      <pointLight position={[-2.6, 1.35, 0]} intensity={3.2} distance={8} color="#e0f2fe" />
      <pointLight position={[0, 3.6, 0.2]} intensity={2.2} distance={9} color="#fef3c7" />

      {/* Workshop Concrete/Epoxy Floor */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[18, 18]} />
        <meshStandardMaterial color="#132030" roughness={0.78} metalness={0.08} />
      </mesh>
      {/* Subtle Shaper's Rubber Floor Mat Under Racks (fixed 4.0m length for true scale comparison!) */}
      <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.1, 4.0]} />
        <meshStandardMaterial color="#0d1724" roughness={0.92} />
      </mesh>

      {/* Dark Matte Blue-Slate Shaping Room Walls (classic contrast backdrop for rail/rocker inspection) */}
      <mesh position={[0, 2.6, -4.6]}>
        <planeGeometry args={[14, 5.4]} />
        <meshStandardMaterial color="#0e1b2c" roughness={0.92} />
      </mesh>
      <mesh position={[-4.2, 2.6, 0]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[12, 5.4]} />
        <meshStandardMaterial color="#101f33" roughness={0.92} />
      </mesh>
      <mesh position={[4.2, 2.6, 0]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[12, 5.4]} />
        <meshStandardMaterial color="#101f33" roughness={0.92} />
      </mesh>

      {/* Glowing Side-Wall Fluorescent Shaping Light Bars (Left & Right) */}
      {[-3.95, 3.95].map((xPos) => (
        <group key={xPos} position={[xPos, 1.48, 0]}>
          {/* Metal fixture backing */}
          <mesh position={[xPos > 0 ? 0.06 : -0.06, 0, 0]}>
            <boxGeometry args={[0.08, 0.14, 4.4]} />
            <meshStandardMaterial color="#1e293b" roughness={0.5} metalness={0.4} />
          </mesh>
          {/* Twin glowing fluorescent light tubes */}
          <mesh position={[0, 0.032, 0]}>
            <boxGeometry args={[0.03, 0.024, 4.2]} />
            <meshStandardMaterial
              color="#f0f9ff"
              emissive="#7dd3fc"
              emissiveIntensity={2.2}
              roughness={0.15}
            />
          </mesh>
          <mesh position={[0, -0.032, 0]}>
            <boxGeometry args={[0.03, 0.024, 4.2]} />
            <meshStandardMaterial
              color="#f0f9ff"
              emissive="#bae6fd"
              emissiveIntensity={2.0}
              roughness={0.15}
            />
          </mesh>
        </group>
      ))}

      {/* Classic Padded Wooden/Steel Shaping Racks (Sawhorses) */}
      {[-rackOffsetZ, rackOffsetZ].map((zPos) => (
        <group key={zPos} position={[0, 0, zPos]}>
          {/* Center vertical stanchion */}
          <mesh position={[0, 0.48, 0]}>
            <boxGeometry args={[0.07, 0.94, 0.07]} />
            <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.35} />
          </mesh>
          {/* Floor tripod base crossbar */}
          <mesh position={[0, 0.04, 0]}>
            <boxGeometry args={[0.78, 0.055, 0.09]} />
            <meshStandardMaterial color="#1e293b" roughness={0.6} metalness={0.35} />
          </mesh>
          {/* Diagonal wood/steel leg braces */}
          <mesh position={[-0.22, 0.24, 0]} rotation={[0, 0, -0.62]}>
            <boxGeometry args={[0.045, 0.48, 0.055]} />
            <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.35} />
          </mesh>
          <mesh position={[0.22, 0.24, 0]} rotation={[0, 0, 0.62]}>
            <boxGeometry args={[0.045, 0.48, 0.055]} />
            <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.35} />
          </mesh>
          {/* Horizontal foam-padded surfboard cradle arm */}
          <mesh position={[0, 0.955, 0]}>
            <boxGeometry args={[0.74, 0.05, 0.085]} />
            <meshStandardMaterial color="#475569" roughness={0.85} />
          </mesh>
          {/* Soft black foam rail-bumper posts at rack tips */}
          <mesh position={[-0.36, 1.03, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.14, 10]} />
            <meshStandardMaterial color="#0f172a" roughness={0.92} />
          </mesh>
          <mesh position={[0.36, 1.03, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.14, 10]} />
            <meshStandardMaterial color="#0f172a" roughness={0.92} />
          </mesh>
        </group>
      ))}

      {/* Subtle Workshop Bench & Wood Rail Accent on Back Wall */}
      <group position={[0, 0, -4.15]}>
        <mesh position={[0, 0.82, 0]}>
          <boxGeometry args={[3.8, 0.07, 0.72]} />
          <meshStandardMaterial color="#5c3d24" roughness={0.72} />
        </mesh>
        <mesh position={[-1.72, 0.41, 0]}>
          <boxGeometry args={[0.09, 0.82, 0.64]} />
          <meshStandardMaterial color="#1e293b" roughness={0.65} />
        </mesh>
        <mesh position={[1.72, 0.41, 0]}>
          <boxGeometry args={[0.09, 0.82, 0.64]} />
          <meshStandardMaterial color="#1e293b" roughness={0.65} />
        </mesh>
      </group>

      {/* THE CUSTOM-SHAPED 3D SURFBOARD (High-Detail Live Loft!) */}
      <group ref={boardHolderRef} position={[0, 1.03, 0]}>
        <SurfboardMesh board={board} highDetail showTractionPad />
      </group>
    </group>
  );
}
