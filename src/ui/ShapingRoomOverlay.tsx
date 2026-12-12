import { useMemo, useState } from "react";
import type {
  BoardBottomContour,
  BoardConfig,
  BoardFinSetup,
  BoardRailProfile,
  BoardShapeId,
  BoardTailStyle,
  SurferStats,
} from "../sim/types";
import {
  BOARD_PRESETS,
  calculateBoardPerformance,
  calculatePaddleMetrics,
  createBoardFromPreset,
  estimateVolumeFromDims,
  resolveBoardConfig,
} from "../sim/surfPhysics";
import type { SavedCustomBoard } from "../sim/customBoards";
import {
  SHAPING_BASE_DIST_M,
  SHAPING_ZOOM_MAX,
  SHAPING_ZOOM_MIN,
  type ShapingCameraPreset,
} from "../scene/ShapingRoomScene";

interface ShapingRoomOverlayProps {
  board: BoardConfig;
  setBoard: React.Dispatch<React.SetStateAction<BoardConfig>>;
  customBoards: SavedCustomBoard[];
  activeCustomBoardId: string | null;
  onSaveCustomBoard: (name: string, board: BoardConfig) => void;
  onSelectCustomBoard: (saved: SavedCustomBoard) => void;
  onDeleteCustomBoard: (id: string) => void;
  onClearActiveCustomBoard: () => void;
  surfer: SurferStats;
  cameraPreset: ShapingCameraPreset;
  setCameraPreset: (p: ShapingCameraPreset) => void;
  flipped: boolean;
  setFlipped: React.Dispatch<React.SetStateAction<boolean>>;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  onBackToMenu: () => void;
  onSurfThisBoard: () => void;
}

const SHAPE_TEMPLATES: BoardShapeId[] = [
  "shortboard",
  "fish",
  "midlength",
  "longboard",
  "gun",
];

const DECK_SWATCHES = [
  { name: "PU White", hex: "#f8fafc", rail: "#cbd5e1" },
  { name: "Malibu Gold", hex: "#fbbf24", rail: "#d97706" },
  { name: "Baja Cyan", hex: "#38bdf8", rail: "#0284c7" },
  { name: "Sunset Coral", hex: "#f43f5e", rail: "#be123c" },
  { name: "Seafoam Glass", hex: "#6ee7b7", rail: "#059669" },
  { name: "Tangerine", hex: "#fb923c", rail: "#c2410c" },
  { name: "Violet Tint", hex: "#a78bfa", rail: "#6d28d9" },
  { name: "Carbon Stealth", hex: "#334155", rail: "#0f172a" },
];

const RAIL_SWATCHES = [
  "#cbd5e1",
  "#0f172a",
  "#0284c7",
  "#d97706",
  "#be123c",
  "#059669",
  "#6d28d9",
  "#f8fafc",
];

function formatFeetInches(lengthFt: number): string {
  const totalIn = Math.round(lengthFt * 12);
  const ft = Math.floor(totalIn / 12);
  const inches = totalIn % 12;
  return `${ft}'${inches}"`;
}

export function ShapingRoomOverlay({
  board,
  setBoard,
  customBoards,
  activeCustomBoardId,
  onSaveCustomBoard,
  onSelectCustomBoard,
  onDeleteCustomBoard,
  onClearActiveCustomBoard,
  surfer,
  cameraPreset,
  setCameraPreset,
  flipped,
  setFlipped,
  zoom,
  setZoom,
  onBackToMenu,
  onSurfThisBoard,
}: ShapingRoomOverlayProps) {
  const [activeTab, setActiveTab] = useState<"dims" | "rocker" | "fins">("dims");
  const [autoVolume, setAutoVolume] = useState<boolean>(true);
  const [saveName, setSaveName] = useState<string>("");
  const [justSaved, setJustSaved] = useState<boolean>(false);

  const cfg = useMemo(() => resolveBoardConfig(board), [board]);
  const perf = useMemo(() => calculateBoardPerformance(board, surfer), [board, surfer]);
  const paddle = useMemo(() => calculatePaddleMetrics(board, surfer), [board, surfer]);

  const updateBoard = (patch: Partial<BoardConfig>, recalcVol = false) => {
    setBoard((prev) => {
      const merged = resolveBoardConfig({ ...prev, ...patch });
      const nextNose = patch.noseRocker ?? merged.noseRocker;
      const nextTail = patch.tailRocker ?? merged.tailRocker;
      const nextRocker = (nextNose + nextTail) * 0.5;
      const nextVol =
        recalcVol && autoVolume
          ? estimateVolumeFromDims(
              merged.lengthFt,
              merged.widthIn,
              merged.thicknessIn,
              merged.noseWidth,
              merged.tailWidth,
              merged.railProfile,
            )
          : merged.volumeL;

      return {
        ...merged,
        noseRocker: nextNose,
        tailRocker: nextTail,
        rocker: nextRocker,
        volumeL: nextVol,
      };
    });
  };

  const applyTemplate = (id: BoardShapeId) => {
    onClearActiveCustomBoard();
    setBoard(createBoardFromPreset(id));
  };

  const handleSaveClick = () => {
    const defaultLabel = `${formatFeetInches(cfg.lengthFt)} ${cfg.tailStyle[0].toUpperCase()}${cfg.tailStyle.slice(1)} ${cfg.fins[0].toUpperCase()}${cfg.fins.slice(1)}`;
    const nameToUse = saveName.trim() || defaultLabel;
    onSaveCustomBoard(nameToUse, cfg);
    setSaveName(nameToUse);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1600);
  };

  const camViews: { id: ShapingCameraPreset; label: string }[] = [
    { id: "studio", label: "3/4 Studio" },
    { id: "outline", label: "Outline" },
    { id: "rocker", label: "Rocker" },
    { id: "bottom", label: "Bottom & Fins" },
    { id: "tail", label: "Tail & Rail" },
  ];

  const ratingBars = [
    { label: "Paddle & Glide", val: perf.paddleGlideScore, cls: "bar-cyan" },
    { label: "Planing & Accel", val: perf.planingAccelScore, cls: "bar-emerald" },
    { label: "Top Speed", val: perf.topSpeedScore, cls: "bar-amber" },
    { label: "Turn Agility", val: perf.turnAgilityScore, cls: "bar-sky" },
    { label: "Steep / Tube Hold", val: perf.steepHoldScore, cls: "bar-violet" },
    { label: "Air Pop & Spin", val: perf.airPopScore, cls: "bar-rose" },
  ];

  return (
    <div className="shaping-root">
      {/* Top Studio Header Bar */}
      <div className="shaping-top">
        <div className="shaping-brand">
          <span className="brand-dot" />
          <div>
            <div className="brand-title">SHAPING BAY</div>
            <div className="shaping-dims-line">
              <strong>{formatFeetInches(cfg.lengthFt)}</strong> ×{" "}
              <strong>{cfg.widthIn.toFixed(1)}&quot;</strong> ×{" "}
              <strong>{cfg.thicknessIn.toFixed(2)}&quot;</strong> ·{" "}
              <strong>{cfg.volumeL.toFixed(1)} L</strong> ·{" "}
              <span className="shaping-fin-tag">{cfg.fins.toUpperCase()}</span>
            </div>
          </div>
        </div>

        <div className="shaping-cam-bar">
          {camViews.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`shaping-cam-btn ${cameraPreset === v.id ? "active" : ""}`}
              onClick={() => {
                setCameraPreset(v.id);
                if (v.id === "bottom") setFlipped(true);
                else if (v.id === "outline") setFlipped(false);
              }}
            >
              {v.label}
            </button>
          ))}
          <button
            type="button"
            className={`shaping-cam-btn shaping-flip-btn ${flipped ? "active" : ""}`}
            onClick={() => {
              if (cameraPreset === "bottom") setCameraPreset("studio");
              setFlipped((f) => !f);
            }}
          >
            {flipped || cameraPreset === "bottom" ? "Flip to Deck" : "Flip to Bottom"}
          </button>
        </div>

        <div className="shaping-top-actions">
          <button type="button" className="shaping-back-btn" onClick={onBackToMenu}>
            ← Menu
          </button>
          <button type="button" className="shaping-surf-btn" onClick={onSurfThisBoard}>
            🌊 Surf This Board
          </button>
        </div>
      </div>

      {/* Main Workspace: Left Controls + Open Center Viewport + Right Hydrodynamics Telemetry */}
      <div className="shaping-body">
        {/* LEFT PANEL: Shaper Controls */}
        <aside className="shaping-panel shaping-panel-left">
          <div className="shaping-section-label">BASE TEMPLATE BLANK</div>
          <div className="shaping-template-row">
            {SHAPE_TEMPLATES.map((id) => {
              const spec = BOARD_PRESETS[id];
              return (
                <button
                  key={id}
                  type="button"
                  className={`shaping-template-chip ${!activeCustomBoardId && cfg.shape === id ? "active" : ""}`}
                  onClick={() => applyTemplate(id)}
                >
                  <span className="board-swatch" style={{ background: spec.defaultColor }} />
                  <span>{id === "shortboard" ? "Short" : id === "midlength" ? "Mid" : id === "longboard" ? "Log" : id === "fish" ? "Fish" : "Gun"}</span>
                </button>
              );
            })}
          </div>

          <div className="shaping-save-box">
            <div className="shaping-save-row">
              <input
                type="text"
                className="shaping-save-input"
                maxLength={24}
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveClick();
                }}
                placeholder={`Name board (e.g. ${formatFeetInches(cfg.lengthFt)} Custom)`}
              />
              <button
                type="button"
                className={`shaping-save-btn ${justSaved ? "saved" : ""}`}
                onClick={handleSaveClick}
              >
                {justSaved ? "✓ Saved!" : "💾 Save"}
              </button>
            </div>
            {customBoards.length > 0 && (
              <>
                {customBoards.length > 4 && (
                  <div className="shaping-saved-meta">
                    Saved Quiver ({customBoards.length} · scroll)
                  </div>
                )}
                <div className="shaping-saved-list">
                {customBoards.map((cb) => {
                  const isSel = activeCustomBoardId === cb.id;
                  return (
                    <div
                      key={cb.id}
                      className={`shaping-saved-chip ${isSel ? "active" : ""}`}
                    >
                      <button
                        type="button"
                        className="shaping-saved-select"
                        onClick={() => {
                          onSelectCustomBoard(cb);
                          setSaveName(cb.name);
                        }}
                        title={`${formatFeetInches(cb.board.lengthFt)} · ${cb.board.volumeL.toFixed(0)}L · ${cb.board.fins ?? "thruster"}`}
                      >
                        <span
                          className="shaping-saved-dot"
                          style={{ background: cb.board.color }}
                        />
                        <span className="shaping-saved-name">{cb.name}</span>
                        <small>{formatFeetInches(cb.board.lengthFt)}</small>
                      </button>
                      <button
                        type="button"
                        className="shaping-saved-del"
                        onClick={() => onDeleteCustomBoard(cb.id)}
                        title="Delete saved board"
                        aria-label={`Delete ${cb.name}`}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
                </div>
              </>
            )}
          </div>

          <div className="panel-tabs shaping-tabs">
            <button
              type="button"
              className={`tab-btn ${activeTab === "dims" ? "active" : ""}`}
              onClick={() => {
                setActiveTab("dims");
                setCameraPreset("outline");
                setFlipped(false);
              }}
            >
              Dims &amp; Outline
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === "rocker" ? "active" : ""}`}
              onClick={() => {
                setActiveTab("rocker");
                setCameraPreset("rocker");
                setFlipped(false);
              }}
            >
              Rocker &amp; Foil
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === "fins" ? "active" : ""}`}
              onClick={() => {
                setActiveTab("fins");
                setCameraPreset("bottom");
                setFlipped(true);
              }}
            >
              Fins &amp; Finish
            </button>
          </div>

          {activeTab === "dims" && (
            <div className="shaping-controls-scroll">
              <div className="control-row">
                <label>
                  <span>Length (Glide ↔ Swing Weight)</span>
                  <strong>
                    {formatFeetInches(cfg.lengthFt)} ({cfg.lengthFt.toFixed(1)} ft)
                  </strong>
                </label>
                <input
                  type="range"
                  min={5.0}
                  max={9.8}
                  step={0.1}
                  value={cfg.lengthFt}
                  onChange={(e) => updateBoard({ lengthFt: parseFloat(e.target.value) }, true)}
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Width (Planing Area ↔ Speed)</span>
                  <strong>{cfg.widthIn.toFixed(1)}&quot;</strong>
                </label>
                <input
                  type="range"
                  min={17.5}
                  max={23.5}
                  step={0.1}
                  value={cfg.widthIn}
                  onChange={(e) => updateBoard({ widthIn: parseFloat(e.target.value) }, true)}
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Thickness (Float ↔ Rail Bite)</span>
                  <strong>{cfg.thicknessIn.toFixed(2)}&quot;</strong>
                </label>
                <input
                  type="range"
                  min={2.0}
                  max={3.4}
                  step={0.05}
                  value={cfg.thicknessIn}
                  onChange={(e) => updateBoard({ thicknessIn: parseFloat(e.target.value) }, true)}
                />
              </div>

              <div className="control-row">
                <label>
                  <span>
                    Volume{" "}
                    <button
                      type="button"
                      className={`shaping-auto-pill ${autoVolume ? "active" : ""}`}
                      onClick={() => setAutoVolume((a) => !a)}
                      title="Automatically calculate volume from length, width, thickness, outline, and rail profile"
                    >
                      {autoVolume ? "Auto" : "Manual"}
                    </button>
                  </span>
                  <strong>{cfg.volumeL.toFixed(1)} L</strong>
                </label>
                <input
                  type="range"
                  min={20}
                  max={92}
                  step={0.5}
                  value={cfg.volumeL}
                  onChange={(e) => {
                    setAutoVolume(false);
                    updateBoard({ volumeL: parseFloat(e.target.value) }, false);
                  }}
                />
              </div>

              <div className="shaping-divider" />

              <div className="control-row">
                <label>
                  <span>Nose Outline Fullness</span>
                  <strong>{Math.round(cfg.noseWidth * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0.3}
                  max={0.98}
                  step={0.02}
                  value={cfg.noseWidth}
                  onChange={(e) => updateBoard({ noseWidth: parseFloat(e.target.value) }, true)}
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Tail Width (Lift ↔ Steep Hold)</span>
                  <strong>{Math.round(cfg.tailWidth * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0.28}
                  max={0.9}
                  step={0.02}
                  value={cfg.tailWidth}
                  onChange={(e) => updateBoard({ tailWidth: parseFloat(e.target.value) }, true)}
                />
              </div>

              <div className="shaping-field-group">
                <div
                  className="shaping-field-label"
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setCameraPreset("tail");
                    setFlipped(false);
                  }}
                  title="Jump to Tail & Rail view"
                >
                  TAIL SHAPE
                </div>
                <div className="shaping-seg-4">
                  {(
                    [
                      { id: "squash", label: "Squash" },
                      { id: "swallow", label: "Swallow" },
                      { id: "round", label: "Round" },
                      { id: "pin", label: "Pin" },
                    ] as { id: BoardTailStyle; label: string }[]
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`seg-btn ${cfg.tailStyle === t.id ? "active" : ""}`}
                      onClick={() => updateBoard({ tailStyle: t.id })}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <p className="shaping-hint">
                  {cfg.tailStyle === "squash"
                    ? "Squash: crisp lip release, lively air pop, all-around pocket versatility."
                    : cfg.tailStyle === "swallow"
                      ? "Swallow: dual corner bite with wide planing area — fast & playful in small to mid surf."
                      : cfg.tailStyle === "round"
                        ? "Round: smooth, continuous rail line for drawn-out flowing arcs."
                        : "Pin: maximum high-speed hold on steep hollow walls & deep barrels."}
                </p>
              </div>
            </div>
          )}

          {activeTab === "rocker" && (
            <div className="shaping-controls-scroll">
              <div className="control-row">
                <label>
                  <span>Nose Rocker (Glide ↔ Steep Drop)</span>
                  <strong>{Math.round(cfg.noseRocker * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.02}
                  value={cfg.noseRocker}
                  onChange={(e) => updateBoard({ noseRocker: parseFloat(e.target.value) })}
                />
              </div>

              <div className="control-row">
                <label>
                  <span>Tail Rocker (Speed ↔ Tight Pivot)</span>
                  <strong>{Math.round(cfg.tailRocker * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.02}
                  value={cfg.tailRocker}
                  onChange={(e) => updateBoard({ tailRocker: parseFloat(e.target.value) })}
                />
              </div>

              <div className="shaping-field-group">
                <div
                  className="shaping-field-label"
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setCameraPreset("bottom");
                    setFlipped(true);
                  }}
                  title="Jump to Bottom & Fins view"
                >
                  BOTTOM CONTOUR
                </div>
                <div className="shaping-seg-4">
                  {(
                    [
                      { id: "flat", label: "Flat" },
                      { id: "single", label: "Single" },
                      { id: "double", label: "Double" },
                      { id: "vee", label: "Vee" },
                    ] as { id: BoardBottomContour; label: string }[]
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`seg-btn ${cfg.bottomContour === c.id ? "active" : ""}`}
                      onClick={() => updateBoard({ bottomContour: c.id })}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <p className="shaping-hint">
                  {cfg.bottomContour === "flat"
                    ? "Flat Bottom: earliest planing lift and effortless trim in weak waves."
                    : cfg.bottomContour === "single"
                      ? "Single Concave: funnels water cleanly down the stringer for maximum top-end speed & drive."
                      : cfg.bottomContour === "double"
                        ? "Double Concave: balances high-speed lift with fluid rail-to-rail transitions."
                        : "Tail Vee: lifts center rail line to make wide/long boards roll effortlessly edge-to-edge."}
                </p>
              </div>

              <div className="shaping-field-group">
                <div
                  className="shaping-field-label"
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setCameraPreset("tail");
                    setFlipped(false);
                  }}
                  title="Jump to Tail & Rail view"
                >
                  RAIL PROFILE
                </div>
                <div className="shaping-seg-3">
                  {(
                    [
                      { id: "soft", label: "Soft 50/50" },
                      { id: "medium", label: "Medium" },
                      { id: "pinched", label: "Pinched" },
                    ] as { id: BoardRailProfile; label: string }[]
                  ).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={`seg-btn ${cfg.railProfile === r.id ? "active" : ""}`}
                      onClick={() => updateBoard({ railProfile: r.id }, true)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <p className="shaping-hint">
                  {cfg.railProfile === "soft"
                    ? "Soft 50/50 Rails: buoyant, forgiving trim — resists catching edges in mushy surf."
                    : cfg.railProfile === "medium"
                      ? "Medium Rails: balanced buoyancy and edge bite across most wave conditions."
                      : "Pinched Performance Rails: slices deeply into steep hollow walls with razor-sharp hold."}
                </p>
              </div>
            </div>
          )}

          {activeTab === "fins" && (
            <div className="shaping-controls-scroll">
              <div className="shaping-field-group">
                <div
                  className="shaping-field-label"
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setCameraPreset("bottom");
                    setFlipped(true);
                  }}
                  title="Jump to Bottom & Fins view"
                >
                  FIN CONFIGURATION
                </div>
                <div className="shaping-seg-4">
                  {(
                    [
                      { id: "thruster", label: "Thruster" },
                      { id: "twin", label: "Twin" },
                      { id: "quad", label: "Quad" },
                      { id: "single", label: "Single" },
                    ] as { id: BoardFinSetup; label: string }[]
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`seg-btn ${cfg.fins === f.id ? "active" : ""}`}
                      onClick={() => {
                        updateBoard({ fins: f.id });
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <p className="shaping-hint">
                  {cfg.fins === "thruster"
                    ? "Thruster (3-Fin): benchmark control, strong bottom-turn drive & snappy vertical lip release."
                    : cfg.fins === "twin"
                      ? "Twin Keel (2-Fin): lowest fin drag for blazing down-the-line speed + lively skatey tail drift."
                      : cfg.fins === "quad"
                        ? "Quad (4-Fin): fast rail-to-rail projection & maximum steep-wall barrel hold."
                        : "Single Fin: timeless low-drag trim & long sweeping rail carves."}
                </p>
              </div>

              <div className="shaping-field-group">
                <div
                  className="shaping-field-label"
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setCameraPreset("studio");
                    setFlipped(false);
                  }}
                  title="Flip to Deck 3/4 Studio view"
                >
                  DECK RESIN TINT
                </div>
                <div className="shaping-swatch-grid">
                  {DECK_SWATCHES.map((s) => (
                    <button
                      key={s.hex}
                      type="button"
                      className={`shaping-swatch-btn ${cfg.color.toLowerCase() === s.hex.toLowerCase() ? "active" : ""}`}
                      onClick={() => updateBoard({ color: s.hex, railColor: s.rail })}
                      title={s.name}
                    >
                      <span className="shaping-swatch-dot" style={{ background: s.hex }} />
                      <small>{s.name.split(" ")[0]}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="shaping-field-group">
                <div className="shaping-field-label">RAIL SPRAY / PINLINE</div>
                <div className="shaping-rail-swatches">
                  {RAIL_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`shaping-rail-dot ${cfg.railColor.toLowerCase() === hex.toLowerCase() ? "active" : ""}`}
                      style={{ background: hex }}
                      onClick={() => updateBoard({ railColor: hex })}
                      aria-label={`Rail color ${hex}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </aside>

        {/* Bottom-Center Fixed-Scale Zoom Slider & Orbit Hint */}
        <div className="shaping-bottom-center">
          <div className="shaping-zoom-bar">
            <span className="shaping-zoom-label">ZOOM</span>
            <input
              type="range"
              className="shaping-zoom-slider"
              min={SHAPING_ZOOM_MIN}
              max={SHAPING_ZOOM_MAX}
              step={0.05}
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              aria-label="Shaping Room Zoom"
            />
            <strong className="shaping-zoom-readout">
              {zoom.toFixed(1)}× <small>({(SHAPING_BASE_DIST_M[cameraPreset] / zoom).toFixed(1)}m)</small>
            </strong>
            <button
              type="button"
              className={`shaping-zoom-reset ${Math.abs(zoom - 1) < 0.03 ? "active" : ""}`}
              onClick={() => setZoom(1.0)}
              title="Reset to fixed 1:1 scale distance"
            >
              1:1
            </button>
          </div>
          <div className="shaping-viewport-hint-inline">
            Drag to orbit 360° · Fixed real-world scale — switch templates to compare true sizes!
          </div>
        </div>

        {/* RIGHT PANEL: Live Hydrodynamics Telemetry */}
        <aside className="shaping-panel shaping-panel-right">
          <div className="shaping-section-label">LIVE HYDRODYNAMICS</div>
          <div className="shaping-best-badge">{perf.bestConditions}</div>

          <div className="shaping-meters">
            {ratingBars.map((m) => (
              <div key={m.label} className="shaping-meter-row">
                <div className="shaping-meter-head">
                  <span>{m.label}</span>
                  <strong>{m.val}</strong>
                </div>
                <div className="bar-track">
                  <div
                    className={`bar-fill ${m.cls}`}
                    style={{ width: `${m.val}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="shaping-stats-grid">
            <div className="shaping-stat-cell">
              <span>Paddle Cruise</span>
              <strong>{paddle.cruiseSpeedMs.toFixed(2)} m/s</strong>
            </div>
            <div className="shaping-stat-cell">
              <span>Paddle Burst</span>
              <strong>{paddle.burstSpeedMs.toFixed(2)} m/s</strong>
            </div>
            <div className="shaping-stat-cell">
              <span>Planing Speed</span>
              <strong>{perf.vPlaneMs.toFixed(2)} m/s</strong>
            </div>
            <div className="shaping-stat-cell">
              <span>Swing Inertia</span>
              <strong>{perf.swingInertia.toFixed(2)}×</strong>
            </div>
            <div className="shaping-stat-cell">
              <span>Pearl Limit</span>
              <strong>{Math.round(paddle.pearlToleranceDeg)}°</strong>
            </div>
            <div className="shaping-stat-cell">
              <span>Float ({surfer.weightKg}kg)</span>
              <strong>{paddle.buoyancyRatio.toFixed(2)} L/kg</strong>
            </div>
          </div>

          <div className="shaping-diagnosis">
            <div className="shaping-section-label">SHAPER&apos;S NOTES</div>
            <p>{perf.shaperNote}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
