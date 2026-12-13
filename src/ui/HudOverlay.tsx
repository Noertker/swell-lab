import { useMemo, useState } from "react";
import type {
  BathymetryConfig,
  BathymetryShape,
  BoardConfig,
  BoardShapeId,
  CameraMode,
  CatchDifficulty,
  GraphicsQuality,
  OceanPreset,
  SurferSimState,
  SurferStats,
  SwellConfig,
} from "../sim/types";
import { classifyWave } from "../sim/waveField";
import {
  BOARD_PRESETS,
  calculatePaddleMetrics,
  createBoardFromPreset,
  resolveBoardConfig,
} from "../sim/surfPhysics";
import { SURF_BREAK_PRESETS, formatWindLabel } from "../sim/compTour";
import type { SavedCustomBoard } from "../sim/customBoards";
import { LineupRadar } from "./LineupRadar";

interface HudOverlayProps {
  swell: SwellConfig;
  setSwell: React.Dispatch<React.SetStateAction<SwellConfig>>;
  bathy: BathymetryConfig;
  setBathy: React.Dispatch<React.SetStateAction<BathymetryConfig>>;
  board: BoardConfig;
  setBoard: React.Dispatch<React.SetStateAction<BoardConfig>>;
  customBoards: SavedCustomBoard[];
  activeCustomBoardId: string | null;
  onSelectCustomBoard: (saved: SavedCustomBoard) => void;
  onClearActiveCustomBoard: () => void;
  surfer: SurferStats;
  setSurfer: React.Dispatch<React.SetStateAction<SurferStats>>;
  cameraMode: CameraMode;
  setCameraMode: React.Dispatch<React.SetStateAction<CameraMode>>;
  catchDifficulty: CatchDifficulty;
  setCatchDifficulty: React.Dispatch<React.SetStateAction<CatchDifficulty>>;
  graphicsQuality: GraphicsQuality;
  setGraphicsQuality: React.Dispatch<React.SetStateAction<GraphicsQuality>>;
  showBathyGrid: boolean;
  setShowBathyGrid: React.Dispatch<React.SetStateAction<boolean>>;
  hudState: SurferSimState;
  simTimeRef: React.MutableRefObject<number>;
  simStateRef: React.MutableRefObject<SurferSimState>;
  onResetLineup: () => void;
  onReleaseDolphins: () => void;
  onSelectSpotPreset: (presetId: string) => void;
  activeSpotId: string;
  onOpenMenu: () => void;
  onOpenShapingRoom?: () => void;
  panelsOpen: boolean;
  setPanelsOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const BATHY_OPTIONS: { id: BathymetryShape; label: string }[] = [
  { id: "a-frame", label: "A-Frame Bar" },
  { id: "right-point", label: "Right Point" },
  { id: "left-reef", label: "Left Reef" },
  { id: "beachbreak", label: "Beachbreak" },
];

const PRESET_OPTIONS: { id: OceanPreset; label: string }[] = [
  { id: "tropical", label: "Tropical" },
  { id: "golden", label: "Golden Hr" },
  { id: "glass", label: "Glassy" },
  { id: "storm", label: "Stormy" },
];

const BOARD_LIST: BoardShapeId[] = [
  "shortboard",
  "fish",
  "midlength",
  "longboard",
  "gun",
];

function msToKts(ms: number): string {
  return (ms * 1.94384).toFixed(1);
}

export function HudOverlay({
  swell,
  setSwell,
  bathy,
  setBathy,
  board,
  setBoard,
  customBoards,
  activeCustomBoardId,
  onSelectCustomBoard,
  onClearActiveCustomBoard,
  surfer,
  setSurfer,
  cameraMode,
  setCameraMode,
  catchDifficulty,
  setCatchDifficulty,
  graphicsQuality,
  setGraphicsQuality,
  showBathyGrid,
  setShowBathyGrid,
  hudState,
  simTimeRef,
  simStateRef,
  onResetLineup,
  onReleaseDolphins,
  onSelectSpotPreset,
  activeSpotId,
  onOpenMenu,
  onOpenShapingRoom,
  panelsOpen,
  setPanelsOpen,
}: HudOverlayProps) {
  const [leftTab, setLeftTab] = useState<"swell" | "bathy">("swell");
  const [rightTab, setRightTab] = useState<"board" | "surfer">("board");

  const waveClass = useMemo(() => classifyWave(swell, bathy), [swell, bathy]);
  const paddle = useMemo(
    () => calculatePaddleMetrics(board, surfer),
    [board, surfer],
  );

  const selectBoard = (id: BoardShapeId) => {
    onClearActiveCustomBoard();
    setBoard(createBoardFromPreset(id));
  };

  const displayAngleDeg = Math.round((hudState.headingRad * 180) / Math.PI);
  const angleStr =
    displayAngleDeg === 0
      ? "0° Straight"
      : displayAngleDeg > 0
        ? `+${displayAngleDeg}° Right`
        : `${displayAngleDeg}° Left`;

  const maxSpeedRef = Math.max(waveClass.waveSpeedPeakMs, paddle.burstSpeedMs, 5.5);

  const isWarnAlert =
    hudState.phase === "wipeout" ||
    hudState.phase === "missed" ||
    hudState.sharkThreat > 0.12 ||
    (hudState.otterThreat ?? 0) > 0.12;
  const isManeuverAlert = hudState.maneuverTimer > 0 && Boolean(hudState.maneuverBanner);
  const isSpecialAction =
    hudState.phase === "popup_ready" ||
    hudState.inBarrel ||
    hudState.duckDiveTimer > 0 ||
    hudState.stallBlend > 0.25;

  const waveStatusLabel = panelsOpen
    ? "⏸ Paused — Lab Controls"
    : isWarnAlert || isManeuverAlert || isSpecialAction
      ? hudState.banner
      : hudState.phase === "riding"
        ? hudState.pumpBoostMeter > 0.25
          ? "⚡ Pump Drive"
          : "Wave Power"
        : "Wave Lift / Catch";

  const waveStatusTone = isWarnAlert
    ? "gauge-msg-warn"
    : isManeuverAlert
      ? "gauge-msg-score"
      : hudState.phase === "popup_ready" || hudState.inBarrel
        ? "gauge-msg-hot"
        : "";

  const dolphinProgressPts = Math.floor(hudState.totalPointsEarned % 10000);
  const dolphinProgressPct = Math.min(100, (dolphinProgressPts / 10000) * 100);
  const dolphinActive = hudState.dolphinShieldTimer > 0;
  const dolphinShieldPct = dolphinActive
    ? Math.min(100, (hudState.dolphinShieldTimer / Math.max(1, hudState.dolphinShieldDuration || 22)) * 100)
    : 0;
  const dolphinReady = hudState.dolphinCharges > 0;

  return (
    <div className="hud-root">
      {/* ── Top Bar (Clean & Unobstructed — All Alerts & Points Live in Bottom Wave Bar) ── */}
      <div className="hud-top">
        <div className="brand-pill">
          <div className="brand-dot" />
          <div>
            <div className="brand-title">SWELL LAB</div>
            <div className="brand-sub">ThreeGPU WebGPU Surf Simulator</div>
          </div>
        </div>

        <div className="top-actions">
          {panelsOpen && (
            <div className="seg-group" role="group" aria-label="Wave mode">
              <button
                type="button"
                className={`seg-btn ${swell.barrelMode === false ? "active" : ""}`}
                onClick={() => setSwell((s) => ({ ...s, barrelMode: false }))}
              >
                Soft Glassy
              </button>
              <button
                type="button"
                className={`seg-btn ${swell.barrelMode !== false ? "active" : ""}`}
                onClick={() => setSwell((s) => ({ ...s, barrelMode: true }))}
              >
                Barrel
              </button>
            </div>
          )}

          <div className="seg-group" role="group" aria-label="Difficulty mode">
            {(
              [
                { id: "easy", label: "Easy", tip: "Free-for-all: no lip or roof crashes" },
                { id: "intermediate", label: "Mid", tip: "Lip crashes active, long rideable waves" },
                { id: "advanced", label: "Pro", tip: "Realistic soft outer shoulders — tight pocket timing!" },
              ] as { id: CatchDifficulty; label: string; tip: string }[]
            ).map((lvl) => (
              <button
                key={lvl.id}
                type="button"
                title={lvl.tip}
                className={`seg-btn ${catchDifficulty === lvl.id ? "active" : ""}`}
                onClick={() => setCatchDifficulty(lvl.id)}
              >
                {lvl.label}
              </button>
            ))}
          </div>

          <div className="seg-group seg-group-lean" role="group" aria-label="Graphics quality">
            <span className="seg-label">GFX</span>
            {(
              [
                { id: "low", label: "Low" },
                { id: "high", label: "High" },
              ] as { id: GraphicsQuality; label: string }[]
            ).map((q) => (
              <button
                key={q.id}
                type="button"
                title={`Graphics: ${q.label}`}
                className={`seg-btn ${graphicsQuality === q.id ? "active" : ""}`}
                onClick={() => setGraphicsQuality(q.id)}
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="seg-group seg-group-lean" role="group" aria-label="Camera mode">
            {(["left", "right", "pov"] as CameraMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`seg-btn ${cameraMode === mode ? "active" : ""}`}
                onClick={() => setCameraMode(mode)}
              >
                {mode === "left" ? "Left" : mode === "right" ? "Right" : "POV"}
              </button>
            ))}
            <span className="seg-note" title="Press C to cycle camera views">
              Toggle: C
            </span>
          </div>

          <button type="button" className="icon-btn" onClick={onOpenMenu}>
            🏆 Menu
          </button>
          <button
            type="button"
            className={`icon-btn ${panelsOpen ? "active" : ""}`}
            style={
              panelsOpen
                ? {
                    borderColor: "#38bdf8",
                    background: "rgba(14, 165, 233, 0.34)",
                    color: "#e0f2fe",
                  }
                : undefined
            }
            onClick={() => setPanelsOpen((o) => !o)}
          >
            {panelsOpen ? "▶ Resume" : "Lab Controls"}
          </button>
        </div>
      </div>

      {/* ── Left Panel: Swell & Bathymetry Lab ───────────────────────── */}
      {panelsOpen && (
        <aside className="glass-panel panel-left">
          <div className="panel-tabs">
            <button
              type="button"
              className={`tab-btn ${leftTab === "swell" ? "active" : ""}`}
              onClick={() => setLeftTab("swell")}
            >
              Swell &amp; Ocean
            </button>
            <button
              type="button"
              className={`tab-btn ${leftTab === "bathy" ? "active" : ""}`}
              onClick={() => setLeftTab("bathy")}
            >
              Sandbar Bathy
            </button>
          </div>

          {/* Live Breaker Classification */}
          <div className="breaker-card">
            <div className="breaker-top">
              <span className={`breaker-badge breaker-${waveClass.type}`}>
                {waveClass.label}
              </span>
              <span className="iribarren-tag">ξ = {waveClass.iribarren.toFixed(2)}</span>
            </div>
            <p className="breaker-desc">{waveClass.description}</p>
            <div className="mini-stats-3">
              <div>
                <span>Face Ht</span>
                <strong>{waveClass.breakHeightM.toFixed(1)} m</strong>
              </div>
              <div>
                <span>Wave Spd</span>
                <strong>{waveClass.waveSpeedPeakMs.toFixed(1)} m/s</strong>
              </div>
              <div>
                <span>Peel Ang</span>
                <strong>{waveClass.peelAngleDeg.toFixed(0)}°</strong>
              </div>
            </div>
          </div>

          {leftTab === "swell" ? (
            <div className="panel-body">
              <div className="section-label">Wave Shape Mode</div>
              <div className="seg-group" role="group" aria-label="Wave shape mode">
                <button
                  type="button"
                  className={`seg-btn ${swell.barrelMode === false ? "active" : ""}`}
                  onClick={() => setSwell((s) => ({ ...s, barrelMode: false }))}
                >
                  Clean Soft Glassy
                </button>
                <button
                  type="button"
                  className={`seg-btn ${swell.barrelMode !== false ? "active" : ""}`}
                  onClick={() => setSwell((s) => ({ ...s, barrelMode: true }))}
                >
                  Hollow Barrel
                </button>
              </div>

              <div className="section-label">Surf Break Presets</div>
              <div className="chip-grid-2">
                {SURF_BREAK_PRESETS.slice(0, 8).map((spot) => (
                  <button
                    key={spot.id}
                    type="button"
                    className={`chip-btn chip-spot-btn ${activeSpotId === spot.id ? "active" : ""}`}
                    onClick={() => onSelectSpotPreset(spot.id)}
                    title={`${spot.location} — ${spot.waveScience}`}
                  >
                    <span>{spot.icon} {spot.name}</span>
                    <small>{spot.subtitle}</small>
                  </button>
                ))}
              </div>

              <div className="control-row">
                <label>
                  <span>Swell Height (up to 30 ft XXL)</span>
                  <strong>
                    {swell.height.toFixed(1)} m ({Math.round(swell.height * 3.28084)} ft)
                  </strong>
                </label>
                <input
                  type="range"
                  min={0.8}
                  max={9.2}
                  step={0.1}
                  value={swell.height}
                  onChange={(e) =>
                    setSwell((s) => ({ ...s, height: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Swell Period (L₀ {waveClass.wavelengthDeepM.toFixed(0)}m)</span>
                  <strong>{swell.period} s</strong>
                </label>
                <input
                  type="range"
                  min={6}
                  max={20}
                  step={1}
                  value={swell.period}
                  onChange={(e) =>
                    setSwell((s) => ({ ...s, period: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Swell Angle</span>
                  <strong>
                    {swell.angleDeg === 0
                      ? "0° Onshore"
                      : swell.angleDeg > 0
                        ? `+${swell.angleDeg}° NW`
                        : `${swell.angleDeg}° SW`}
                  </strong>
                </label>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={swell.angleDeg}
                  onChange={(e) =>
                    setSwell((s) => ({ ...s, angleDeg: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Wind / Surface Texture</span>
                  <strong>
                    {formatWindLabel(swell.wind ?? 80)} ({Math.round(swell.wind ?? 80)}%)
                  </strong>
                </label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={swell.wind ?? 80}
                  onChange={(e) =>
                    setSwell((s) => ({ ...s, wind: parseFloat(e.target.value) }))
                  }
                />
                <div className="seg-group" style={{ marginTop: 4 }}>
                  {(
                    [
                      { label: "Glassy", val: 5 },
                      { label: "Clean", val: 45 },
                      { label: "Textured", val: 85 },
                    ] as const
                  ).map((w) => (
                    <button
                      key={w.label}
                      type="button"
                      className={`seg-btn ${Math.abs((swell.wind ?? 80) - w.val) <= 18 ? "active" : ""}`}
                      onClick={() => setSwell((s) => ({ ...s, wind: w.val }))}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="section-label">ThreeGPU Ocean &amp; Sky</div>
              <div className="chip-grid-2">
                {PRESET_OPTIONS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`chip-btn ${swell.preset === p.id ? "active" : ""}`}
                    onClick={() => setSwell((s) => ({ ...s, preset: p.id }))}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="panel-body">
              <div className="section-label">Sandbar Shape</div>
              <div className="chip-grid-2">
                {BATHY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`chip-btn ${bathy.shape === opt.id ? "active" : ""}`}
                    onClick={() => setBathy((b) => ({ ...b, shape: opt.id }))}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="control-row">
                <label>
                  <span>Sandbar Slope (tan β)</span>
                  <strong>{bathy.slope.toFixed(3)}</strong>
                </label>
                <input
                  type="range"
                  min={0.025}
                  max={0.14}
                  step={0.005}
                  value={bathy.slope}
                  onChange={(e) =>
                    setBathy((b) => ({ ...b, slope: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Sandbar Crest Depth</span>
                  <strong>{bathy.barDepth.toFixed(2)} m</strong>
                </label>
                <input
                  type="range"
                  min={0.7}
                  max={2.4}
                  step={0.05}
                  value={bathy.barDepth}
                  onChange={(e) =>
                    setBathy((b) => ({ ...b, barDepth: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Bar Focus / Wedge</span>
                  <strong>{Math.round(bathy.barFocus * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0.3}
                  max={1.0}
                  step={0.05}
                  value={bathy.barFocus}
                  onChange={(e) =>
                    setBathy((b) => ({ ...b, barFocus: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={showBathyGrid}
                  onChange={(e) => setShowBathyGrid(e.target.checked)}
                />
                <span>Show 3D Bathymetry X-Ray Mesh</span>
              </label>
            </div>
          )}

          <button
            type="button"
            className="icon-btn"
            style={{ width: "100%", marginTop: 8, textAlign: "center" }}
            onClick={onResetLineup}
          >
            ↺ Reset to Peak [R]
          </button>
        </aside>
      )}

      {/* ── Right Panel: Board Shaper + Paddle Speed Calculator ──────── */}
      {panelsOpen && (
        <aside className="glass-panel panel-right">
          <div className="panel-tabs">
            <button
              type="button"
              className={`tab-btn ${rightTab === "board" ? "active" : ""}`}
              onClick={() => setRightTab("board")}
            >
              Surfboard
            </button>
            <button
              type="button"
              className={`tab-btn ${rightTab === "surfer" ? "active" : ""}`}
              onClick={() => setRightTab("surfer")}
            >
              Surfer &amp; Calc
            </button>
          </div>

          {rightTab === "board" ? (
            <div className="panel-body">
              <div className="board-list">
                {BOARD_LIST.map((id) => {
                  const spec = BOARD_PRESETS[id];
                  const dolphinProgressPts = Math.floor(hudState.totalPointsEarned % 10000);
  const dolphinProgressPct = Math.min(100, (dolphinProgressPts / 10000) * 100);
  const dolphinActive = hudState.dolphinShieldTimer > 0;
  const dolphinShieldPct = dolphinActive
    ? Math.min(100, (hudState.dolphinShieldTimer / Math.max(1, hudState.dolphinShieldDuration || 22)) * 100)
    : 0;
  const dolphinReady = hudState.dolphinCharges > 0;

  return (
                    <button
                      key={id}
                      type="button"
                      className={`board-chip ${!activeCustomBoardId && board.shape === id ? "active" : ""}`}
                      onClick={() => selectBoard(id)}
                    >
                      <span
                        className="board-swatch"
                        style={{ background: spec.defaultColor }}
                      />
                      <span className="board-chip-text">
                        <strong>{spec.name}</strong>
                        <small>
                          {spec.defaultLengthFt.toFixed(1)}&apos; · {spec.defaultVolumeL}L · Lift{" "}
                          {spec.baseLiftCoeff.toFixed(2)}x
                        </small>
                      </span>
                    </button>
                  );
                })}
                {customBoards.length > 0 && (
                  <>
                    <div className="section-label" style={{ marginTop: 4 }}>
                      My Custom Boards ({customBoards.length})
                      {customBoards.length > 4 ? " · scroll" : ""}
                    </div>
                    <div className="hud-custom-board-list">
                      {customBoards.map((cb) => (
                        <button
                          key={cb.id}
                          type="button"
                          className={`board-chip ${activeCustomBoardId === cb.id ? "active" : ""}`}
                          onClick={() => onSelectCustomBoard(cb)}
                        >
                          <span
                            className="board-swatch"
                            style={{ background: cb.board.color }}
                          />
                          <span className="board-chip-text">
                            <strong>🛠️ {cb.name}</strong>
                            <small>
                              {cb.board.lengthFt.toFixed(1)}&apos; · {Math.round(cb.board.volumeL)}L ·{" "}
                              {cb.board.tailStyle ?? "squash"} · {cb.board.fins ?? "thruster"}
                            </small>
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="control-row">
                <label>
                  <span>Volume (High vs Low Vol)</span>
                  <strong>{board.volumeL.toFixed(0)} L</strong>
                </label>
                <input
                  type="range"
                  min={22}
                  max={86}
                  step={1}
                  value={board.volumeL}
                  onChange={(e) =>
                    setBoard((b) => ({ ...b, volumeL: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Length (Hull Speed)</span>
                  <strong>{board.lengthFt.toFixed(1)} ft</strong>
                </label>
                <input
                  type="range"
                  min={5.4}
                  max={9.6}
                  step={0.1}
                  value={board.lengthFt}
                  onChange={(e) =>
                    setBoard((b) => ({ ...b, lengthFt: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Rocker (Lift ↔ Steep Drop)</span>
                  <strong>{Math.round(board.rocker * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0.15}
                  max={0.95}
                  step={0.05}
                  value={board.rocker}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setBoard((b) => {
                      const cur = resolveBoardConfig(b);
                      const delta = val - cur.rocker;
                      return {
                        ...cur,
                        rocker: val,
                        noseRocker: Math.max(0.1, Math.min(1.0, cur.noseRocker + delta)),
                        tailRocker: Math.max(0.1, Math.min(1.0, cur.tailRocker + delta)),
                      };
                    });
                  }}
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Speed Boost (Pocket ↔ Jet Surf)</span>
                  <strong>{Math.round((surfer.speedBoost ?? 0.4) * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={surfer.speedBoost ?? 0.4}
                  onChange={(e) =>
                    setSurfer((s) => ({ ...s, speedBoost: parseFloat(e.target.value) }))
                  }
                />
                <div className="seg-group" style={{ marginTop: 4 }}>
                  {(
                    [
                      { label: "Pocket", val: 0 },
                      { label: "Default", val: 0.4 },
                      { label: "Jet Surf", val: 1.0 },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.label}
                      type="button"
                      className={`seg-btn ${Math.abs((surfer.speedBoost ?? 0.4) - t.val) <= 0.12 ? "active" : ""}`}
                      onClick={() => setSurfer((s) => ({ ...s, speedBoost: t.val }))}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {onOpenShapingRoom && (
                <button
                  type="button"
                  className="hud-shaping-link-btn"
                  onClick={onOpenShapingRoom}
                >
                  🛠️ Open 3D Shaping Room (Fins, Tail, Concave, Rails…)
                </button>
              )}
            </div>
          ) : (
            <div className="panel-body">
              <div className="section-label">Wave Catch Difficulty</div>
              <div className="seg-group" role="group" aria-label="Wave catch difficulty">
                {(
                  [
                    { id: "easy", label: "Easy (Instant)" },
                    { id: "intermediate", label: "Intermediate" },
                    { id: "advanced", label: "Advanced" },
                  ] as { id: CatchDifficulty; label: string }[]
                ).map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    className={`seg-btn ${catchDifficulty === lvl.id ? "active" : ""}`}
                    onClick={() => setCatchDifficulty(lvl.id)}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
              <p className="tradeoff-note" style={{ marginTop: 4 }}>
                {catchDifficulty === "easy"
                  ? "Instant Catch: Waves scoop you up effortlessly with minimal paddling — great for cruising and practicing turns."
                  : catchDifficulty === "intermediate"
                    ? "Paddle Required: Sitting still lets the wave roll under you. Build speed with ↑ / SPACE strokes or a short Burst."
                    : "Pro Timing & Stamina: Zero free catches. Match the wave's peak speed by conserving stamina and timing a late SPACE Burst right as the steep pocket arrives, then tap SPACE/↑ to pop up."}
              </p>

              <div className="control-row">
                <label>
                  <span>Surfer Strength</span>
                  <strong>{surfer.strength} / 100</strong>
                </label>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={1}
                  value={surfer.strength}
                  onChange={(e) =>
                    setSurfer((s) => ({ ...s, strength: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Surfer Stamina (Burst Pool)</span>
                  <strong>{surfer.stamina} / 100</strong>
                </label>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={1}
                  value={surfer.stamina}
                  onChange={(e) =>
                    setSurfer((s) => ({ ...s, stamina: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Surfer Weight</span>
                  <strong>{surfer.weightKg} kg</strong>
                </label>
                <input
                  type="range"
                  min={50}
                  max={105}
                  step={1}
                  value={surfer.weightKg}
                  onChange={(e) =>
                    setSurfer((s) => ({ ...s, weightKg: parseFloat(e.target.value) }))
                  }
                />
              </div>
            </div>
          )}

          {/* Always-Visible Live Paddle Speed Calculator Summary */}
          <div className="calc-card">
            <div className="calc-title">PADDLE SPEED CALCULATOR</div>
            <div className="speed-bars">
              <div className="speed-bar-row">
                <span>Cruise</span>
                <div className="bar-track">
                  <div
                    className="bar-fill bar-cyan"
                    style={{ width: `${Math.min(100, (paddle.cruiseSpeedMs / maxSpeedRef) * 100)}%` }}
                  />
                </div>
                <strong>
                  {paddle.cruiseSpeedMs.toFixed(1)} <small>({msToKts(paddle.cruiseSpeedMs)}kt)</small>
                </strong>
              </div>
              <div className="speed-bar-row">
                <span>Burst</span>
                <div className="bar-track">
                  <div
                    className="bar-fill bar-amber"
                    style={{ width: `${Math.min(100, (paddle.burstSpeedMs / maxSpeedRef) * 100)}%` }}
                  />
                </div>
                <strong>
                  {paddle.burstSpeedMs.toFixed(1)} <small>({msToKts(paddle.burstSpeedMs)}kt)</small>
                </strong>
              </div>
              <div className="speed-bar-row">
                <span>Wave Spd</span>
                <div className="bar-track">
                  <div
                    className="bar-fill bar-violet"
                    style={{
                      width: `${Math.min(
                        100,
                        ((hudState.localWaveSpeedMs || waveClass.waveSpeedPeakMs) / maxSpeedRef) * 100,
                      )}%`,
                    }}
                  />
                </div>
                <strong>
                  {(hudState.localWaveSpeedMs || waveClass.waveSpeedPeakMs).toFixed(1)}{" "}
                  <small>m/s</small>
                </strong>
              </div>
            </div>

            <div className="mini-stats-3">
              <div>
                <span>Burst Time</span>
                <strong>{paddle.burstDurationSec.toFixed(1)} s</strong>
              </div>
              <div>
                <span>Board Lift</span>
                <strong>{paddle.liftThrustRating.toFixed(2)}x</strong>
              </div>
              <div>
                <span>Pearl Lim</span>
                <strong>{paddle.pearlToleranceDeg.toFixed(0)}°</strong>
              </div>
            </div>

            <p className="tradeoff-note">{paddle.volumeTradeoffNote}</p>
          </div>
        </aside>
      )}

      {/* ── Bottom Cockpit + Live Sandbar Radar ──────────────────────── */}
      <div className="hud-bottom">
        <div className="cockpit-bar">
          <div className="gauges-row">
            <div className="gauge-block">
              <div className="gauge-label">
                <span>
                  {hudState.isBursting ? "⚡ BURST POWER ACTIVE" : "STAMINA / BURST"}
                </span>
                <strong>{Math.round(hudState.stamina)}%</strong>
              </div>
              <div className="gauge-track">
                <div
                  className={`gauge-fill ${
                    hudState.isBursting
                      ? "fill-burst"
                      : hudState.stamina < 20
                        ? "fill-low"
                        : "fill-stamina"
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, hudState.stamina))}%` }}
                />
              </div>
            </div>

            <div className={`gauge-block gauge-block-wave ${isWarnAlert ? "gauge-alert-warn" : isManeuverAlert ? "gauge-alert-score" : ""}`}>
              <div className="gauge-label">
                <span className={`gauge-status-msg ${waveStatusTone}`}>{waveStatusLabel}</span>
                <strong className={isManeuverAlert || hudState.pumpPulse > 0.35 ? "gauge-pts-pop" : ""}>
                  {hudState.phase === "riding"
                    ? `${Math.round(hudState.rideScore).toLocaleString()} pts · ${hudState.wavePowerPct}%`
                    : hudState.rideScore > 0 && hudState.phase === "wipeout"
                      ? `${Math.round(hudState.rideScore).toLocaleString()} pts`
                      : `${Math.round(hudState.catchProgress * 100)}%`}
                </strong>
              </div>
              <div className="gauge-track">
                <div
                  className={`gauge-fill ${
                    isWarnAlert
                      ? "fill-low"
                      : isManeuverAlert
                        ? "fill-burst"
                        : hudState.phase === "riding"
                          ? hudState.pumpBoostMeter > 0.25
                            ? "fill-burst"
                            : "fill-riding"
                          : hudState.phase === "popup_ready"
                            ? "fill-ready"
                            : "fill-catch"
                  }`}
                  style={{
                    width: `${
                      isWarnAlert
                        ? 100
                        : hudState.phase === "riding"
                          ? Math.max(4, Math.min(100, hudState.wavePowerPct))
                          : Math.round(hudState.catchProgress * 100)
                    }%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div
            className={`dolphin-strip ${
              dolphinActive ? "dolphin-strip-active" : dolphinReady ? "dolphin-strip-ready" : ""
            }`}
          >
            <div className="dolphin-strip-top">
              <span className="dolphin-strip-label">
                {dolphinActive
                  ? "🐬 DOLPHIN ESCORT · INVINCIBLE TO SHARKS & WILDLIFE"
                  : dolphinReady
                    ? `🐬 DOLPHIN POD READY ×${hudState.dolphinCharges}`
                    : "🐬 DOLPHIN POD"}
              </span>
              {dolphinActive ? (
                <span className="dolphin-strip-right">
                  <strong>{hudState.dolphinShieldTimer.toFixed(1)}s</strong>
                  {dolphinReady && (
                    <button
                      type="button"
                      className="dolphin-release-btn"
                      onClick={onReleaseDolphins}
                      title="Extend Dolphin Escort (P)"
                    >
                      ×{hudState.dolphinCharges} [P]
                    </button>
                  )}
                </span>
              ) : dolphinReady ? (
                <button
                  type="button"
                  className="dolphin-release-btn"
                  onClick={onReleaseDolphins}
                  title="Release Dolphins — Invincible to Sharks & Wildlife (P)"
                >
                  Release [P]
                </button>
              ) : (
                <strong className="dolphin-pts-text">
                  {dolphinProgressPts.toLocaleString()} / 10,000 pts
                </strong>
              )}
            </div>
            <div className="dolphin-track">
              <div
                className={`dolphin-fill ${
                  dolphinActive
                    ? "dolphin-fill-shield"
                    : dolphinReady
                      ? "dolphin-fill-ready"
                      : "dolphin-fill-charge"
                }`}
                style={{
                  width: `${
                    dolphinActive
                      ? dolphinShieldPct
                      : dolphinReady
                        ? 100
                        : Math.max(2, dolphinProgressPct)
                  }%`,
                }}
              />
            </div>
          </div>

          {panelsOpen && hudState.feedbackNote && (
            <div className="cockpit-feedback-line">{hudState.feedbackNote}</div>
          )}

          {panelsOpen && (
            <>
              <div className="telemetry-strip">
                <div className="tel-item">
                  <span>{hudState.phase === "riding" ? "SPEED" : "SPD / REQ"}</span>
                  <strong>
                    {hudState.phase === "riding"
                      ? `${hudState.speedMs.toFixed(1)} m/s`
                      : `${hudState.speedMs.toFixed(1)} / ${hudState.requiredCatchSpeedMs.toFixed(1)} m/s`}
                  </strong>
                </div>
                <div className="tel-item">
                  <span>{hudState.phase === "riding" ? "CARVE" : "HEADING"}</span>
                  <strong>{angleStr}</strong>
                </div>
                <div className="tel-item">
                  <span>BOARD LIFT</span>
                  <strong>+{hudState.currentLiftThrust.toFixed(1)} m/s²</strong>
                </div>
                <div className="tel-item">
                  <span>FACE SLOPE</span>
                  <strong>{hudState.localFaceSlopeDeg.toFixed(0)}°</strong>
                </div>
                <div className="tel-item">
                  <span>
                    {hudState.phase === "riding"
                      ? "RIDE DIST"
                      : hudState.isSetWave
                        ? "⚡ BIG SET"
                        : "NEXT WAVE"}
                  </span>
                  <strong>
                    {hudState.phase === "riding"
                      ? `${hudState.rideDistanceM.toFixed(0)}m · ${hudState.rideTimeSec.toFixed(1)}s`
                      : `${hudState.nextWaveEtaSec.toFixed(1)}s · ${hudState.nextWaveDistM.toFixed(0)}m`}
                  </strong>
                </div>
                <div className="tel-item">
                  <span>BEST / CAUGHT</span>
                  <strong>
                    {hudState.bestScore} · {hudState.wavesCaught}
                  </strong>
                </div>
              </div>

              <div className="controls-legend">
                <span>
                  <kbd>←</kbd>
                  <kbd>→</kbd> Steer, Carve &amp; Pump
                </span>
                <span>
                  <kbd>↑</kbd> Cruise Paddle / Trim
                </span>
                <span>
                  <kbd>Hold SPACE</kbd> Burst Paddle
                </span>
                <span>
                  <kbd>S</kbd> / <kbd>↓</kbd> Barrel Stall
                </span>
                <span>
                  <kbd>A</kbd> Lip Air
                </span>
                <span>
                  <kbd>SPACE</kbd> / <kbd>↑</kbd> Pop Up
                </span>
                <span>
                  <kbd>D</kbd> Duck Dive
                </span>
                <span>
                  <kbd>P</kbd> Dolphins (10k pts)
                </span>
                <span>
                  <kbd>R</kbd> Reset to Peak
                </span>
              </div>
            </>
          )}
        </div>

        <LineupRadar
          swell={swell}
          bathy={bathy}
          proRealism={catchDifficulty === "advanced"}
          stateRef={simStateRef}
          simTimeRef={simTimeRef}
        />
      </div>
    </div>
  );
}
