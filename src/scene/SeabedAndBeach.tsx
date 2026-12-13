import { useEffect, useMemo } from "react";
import { BufferGeometry, Float32BufferAttribute, PlaneGeometry } from "three/webgpu";
import type { BathymetryConfig } from "../sim/types";
import { getBathymetryDepth } from "../sim/waveField";

interface SeabedAndBeachProps {
  bathy: BathymetryConfig;
  swellHeight?: number;
  showBathyGrid: boolean;
}

/**
 * Renders the sculpted sandy seabed matching getBathymetryDepth(x, z) +
 * dry golden beach shoreline at z < -66 + optional Bathymetry X-Ray contour wireframe!
 */
export function SeabedAndBeach({
  bathy,
  swellHeight = 2.4,
  showBathyGrid,
}: SeabedAndBeachProps) {
  // Lower submerged reef slightly on 15–30ft XXL swells so deep wave troughs never expose dry sandbar patches
  const bigTroughDrop = Math.max(0, swellHeight - 3.0) * 0.45;
  const { seabedGeom, wireGeom } = useMemo(() => {
    const geom = new PlaneGeometry(460, 320, 128, 108);
    geom.rotateX(-Math.PI / 2);

    const pos = geom.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i) - 16;
      pos.setZ(i, z);

      let y: number;
      if (z < -110) {
        // Dry sandy beach & headland rising gently above sea level toward backshore
        const beachDist = -110 - z;
        const dune = Math.sin(x * 0.045) * 0.45 + Math.cos(x * 0.02) * 0.55;
        y = 0.08 + beachDist * 0.085 + Math.max(0, beachDist - 12) * 0.04 + dune * Math.min(1, beachDist / 25);
      } else {
        const d = getBathymetryDepth(x, z, bathy);
        const dropFade = Math.max(0, Math.min(1, (z + 110) / 14));
        y = -d - bigTroughDrop * dropFade;
      }
      pos.setY(i, y);

      // Vertex colors: warm dry sand -> wet dark sand -> bright shallow bar -> deep seabed
      if (y > 0.25) {
        colors[i * 3] = 0.89;
        colors[i * 3 + 1] = 0.79;
        colors[i * 3 + 2] = 0.58;
      } else if (y > -0.3) {
        colors[i * 3] = 0.68;
        colors[i * 3 + 1] = 0.58;
        colors[i * 3 + 2] = 0.41;
      } else if (y > -2.5) {
        // Shallow sandbar shelf highlight
        colors[i * 3] = 0.54;
        colors[i * 3 + 1] = 0.66;
        colors[i * 3 + 2] = 0.54;
      } else {
        colors[i * 3] = 0.14;
        colors[i * 3 + 1] = 0.24;
        colors[i * 3 + 2] = 0.28;
      }
    }

    geom.setAttribute("color", new Float32BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    // Wireframe grid raised slightly above seabed when Bathymetry X-Ray is enabled
    const wGeom: BufferGeometry = geom.clone();
    const wPos = wGeom.attributes.position;
    for (let i = 0; i < wPos.count; i++) {
      wPos.setY(i, wPos.getY(i) + 0.12);
    }

    return { seabedGeom: geom, wireGeom: wGeom };
  }, [bathy, bigTroughDrop]);

  useEffect(() => {
    return () => {
      seabedGeom.dispose();
      wireGeom.dispose();
    };
  }, [seabedGeom, wireGeom]);

  return (
    <group>
      <mesh key={seabedGeom.uuid} geometry={seabedGeom} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.92} metalness={0.02} />
      </mesh>
      {showBathyGrid && (
        <mesh key={wireGeom.uuid} geometry={wireGeom}>
          <meshBasicMaterial color="#38f8d8" wireframe transparent opacity={0.35} />
        </mesh>
      )}
    </group>
  );
}
