import { useEffect, useRef } from "react";
import type { BathymetryConfig, SurferSimState, SwellConfig } from "../sim/types";
import { classifyWave, getBathymetryDepth, sampleWaveField } from "../sim/waveField";

interface LineupRadarProps {
  swell: SwellConfig;
  bathy: BathymetryConfig;
  proRealism?: boolean;
  stateRef: React.MutableRefObject<SurferSimState>;
  simTimeRef: React.MutableRefObject<number>;
}

const W = 216;
const H = 152;
const WORLD_X_MIN = -210;
const WORLD_X_MAX = 210;
const WORLD_Z_MIN = -112; // Beach (bottom of radar)
const WORLD_Z_MAX = 122; // Deep Offshore Ocean (top of radar)

/**
 * Real-time 2D Bathymetry & Wave Refraction Radar:
 * Shows shallow sandbar depth contours, incoming refracted crests, breaking
 * pocket foam, and the surfer's live position + takeoff angle vector.
 */
export function LineupRadar({
  swell,
  bathy,
  proRealism = false,
  stateRef,
  simTimeRef,
}: LineupRadarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgImageRef = useRef<ImageData | null>(null);

  // Pre-bake bathymetry contour background whenever sandbar config changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = ctx.createImageData(W, H);
    const data = img.data;

    for (let py = 0; py < H; py++) {
      // Top of radar (py=0) is DEEP SWELL (+56m); bottom (py=H) is BEACH (-66m)
      // Matches the ocean-facing Wave Face camera 1-to-1!
      const z = WORLD_Z_MAX - (py / H) * (WORLD_Z_MAX - WORLD_Z_MIN);
      for (let px = 0; px < W; px++) {
        // Screen left = +X, screen right = -X when looking out toward +Z
        const x = WORLD_X_MAX - (px / W) * (WORLD_X_MAX - WORLD_X_MIN);
        const idx = (py * W + px) * 4;

        if (z < -108) {
          // Beach sand strip at bottom
          data[idx] = 212;
          data[idx + 1] = 184;
          data[idx + 2] = 128;
          data[idx + 3] = 240;
          continue;
        }

        const d = getBathymetryDepth(x, z, bathy, proRealism);
        // Depth color gradient: glowing turquoise shallow sandbar -> deep navy channel
        const shallow = Math.max(0, Math.min(1, 1 - (d - 0.5) / 5.5));
        const contour = Math.abs((d * 1.4) % 1 - 0.5) < 0.055 ? 24 : 0;

        data[idx] = Math.min(255, Math.round(8 + shallow * 46 + contour));
        data[idx + 1] = Math.min(255, Math.round(30 + shallow * 145 + contour));
        data[idx + 2] = Math.min(255, Math.round(58 + shallow * 112 + contour));
        data[idx + 3] = 235;
      }
    }
    bgImageRef.current = img;
  }, [bathy, proRealism]);

  // Animate wave crests & surfer marker at ~15 fps
  useEffect(() => {
    let raf = 0;
    let lastDraw = 0;
    const wc = classifyWave(swell, bathy);

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - lastDraw < 65) return;
      lastDraw = now;

      const canvas = canvasRef.current;
      const bg = bgImageRef.current;
      if (!canvas || !bg) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.putImageData(bg, 0, 0);

      const t = simTimeRef.current;
      const stepX = 6;
      const stepY = 5;

      // Overlay live incoming crests & breaking whitewater foam
      for (let py = 0; py < H - 8; py += stepY) {
        const z = WORLD_Z_MAX - (py / H) * (WORLD_Z_MAX - WORLD_Z_MIN);
        for (let px = 0; px < W; px += stepX) {
          const x = WORLD_X_MAX - (px / W) * (WORLD_X_MAX - WORLD_X_MIN);
          const w = sampleWaveField(x, z, t, swell, bathy, wc, proRealism);
          if (w.foam > 0.25) {
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, w.foam * 0.9)})`;
            ctx.fillRect(px, py, stepX, stepY);
          } else if (w.crestFactor > 0.55) {
            const a = (w.crestFactor - 0.55) * 0.95;
            ctx.fillStyle = `rgba(125, 245, 255, ${Math.min(0.55, a)})`;
            ctx.fillRect(px, py, stepX, stepY - 1);
          }
        }
      }

      // Labels
      ctx.font = "600 9px system-ui, sans-serif";
      ctx.fillStyle = "rgba(186, 230, 253, 0.85)";
      ctx.fillText("DEEP SWELL ↓", 6, 11);
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.fillText("BEACH", 6, H - 4);

      // Surfer dot & takeoff heading arrow (pointing downward toward beach/camera!)
      const s = stateRef.current;
      const sx = ((WORLD_X_MAX - s.x) / (WORLD_X_MAX - WORLD_X_MIN)) * W;
      const sy = ((WORLD_Z_MAX - s.z) / (WORLD_Z_MAX - WORLD_Z_MIN)) * H;

      const fx = -Math.sin(s.headingRad);
      const fy = Math.cos(s.headingRad); // toward bottom (beach)

      ctx.strokeStyle =
        s.phase === "riding"
          ? "#34d399"
          : s.phase === "popup_ready"
            ? "#4ade80"
            : s.isBursting
              ? "#fbbf24"
              : "#f8fafc";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + fx * 15, sy + fy * 15);
      ctx.stroke();

      ctx.fillStyle = s.phase === "riding" ? "#34d399" : "#f97316";
      ctx.beginPath();
      ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [swell, bathy, proRealism, stateRef, simTimeRef]);

  return (
    <div className="radar-card">
      <div className="radar-header">
        <span>SANDBAR RADAR</span>
        <span className="radar-sub">Depth + Crests</span>
      </div>
      <canvas ref={canvasRef} width={W} height={H} className="radar-canvas" />
    </div>
  );
}
