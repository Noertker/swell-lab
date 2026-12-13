import type {
  BathymetryConfig,
  BoardConfig,
  BoardShapeId,
  CatchDifficulty,
  CompPlayer,
  CompScreen,
  GameMode,
  GraphicsQuality,
  SwellConfig,
  WaveScoreBreakdown,
} from "../sim/types";
import { BOARD_PRESETS, resolveBoardConfig } from "../sim/surfPhysics";
import { classifyWave } from "../sim/waveField";
import {
  type CompRoundBreak,
  FEATURED_SPOT_IDS,
  formatBathyShape,
  formatWindLabel,
  getPresetById,
} from "../sim/compTour";
import type { SavedCustomBoard } from "../sim/customBoards";
import {
  COUNTED_WAVES,
  WAVES_PER_PLAYER,
  getCountedWaveIndices,
  getPlayerBestWave,
  getPlayerTotalJudge,
  getPlayerTotalPoints,
  getSortedStandings,
} from "../sim/heatScoring";

interface CompOverlaysProps {
  gameMode: GameMode;
  screen: CompScreen;
  playerCount: number;
  setPlayerCount: (n: number) => void;
  playerNames: string[];
  setPlayerName: (idx: number, name: string) => void;
  players: CompPlayer[];
  currentPlayerIdx: number;
  currentRound: number; // 1..5
  compTour: CompRoundBreak[];
  activeSpotId: string;
  onSelectSpotPreset: (presetId: string) => void;
  lastWaveResult: { player: CompPlayer; wave: WaveScoreBreakdown } | null;
  swell: SwellConfig;
  setSwell: React.Dispatch<React.SetStateAction<SwellConfig>>;
  bathy: BathymetryConfig;
  setBathy: React.Dispatch<React.SetStateAction<BathymetryConfig>>;
  board: BoardConfig;
  customBoards: SavedCustomBoard[];
  activeCustomBoardId: string | null;
  onSelectBoardShape: (shape: BoardShapeId) => void;
  onSelectCustomBoard: (saved: SavedCustomBoard) => void;
  catchDifficulty: CatchDifficulty;
  setCatchDifficulty: React.Dispatch<React.SetStateAction<CatchDifficulty>>;
  graphicsQuality: GraphicsQuality;
  setGraphicsQuality: React.Dispatch<React.SetStateAction<GraphicsQuality>>;
  onStartComp: () => void;
  onStartFreeSurf: () => void;
  onOpenShapingRoom: () => void;
  onDropInReady: () => void;
  onAdvanceFromSummary: () => void;
  onRematch: () => void;
  onOpenMenu: () => void;
}

export function CompOverlays({
  gameMode,
  screen,
  playerCount,
  setPlayerCount,
  playerNames,
  setPlayerName,
  players,
  currentPlayerIdx,
  currentRound,
  compTour,
  activeSpotId,
  onSelectSpotPreset,
  lastWaveResult,
  swell,
  setSwell,
  bathy: _bathy,
  setBathy: _setBathy,
  board,
  customBoards,
  activeCustomBoardId,
  onSelectBoardShape,
  onSelectCustomBoard,
  catchDifficulty,
  setCatchDifficulty,
  graphicsQuality,
  setGraphicsQuality,
  onStartComp,
  onStartFreeSurf,
  onOpenShapingRoom,
  onDropInReady,
  onAdvanceFromSummary,
  onRematch,
  onOpenMenu,
}: CompOverlaysProps) {
  const currentRoundBreak = compTour[currentRound - 1] ?? null;

  // ── 1. START / MULTIPLAYER COMP SETUP MENU ─────────────────────────────
  if (screen === "menu") {
    return (
      <div className="comp-backdrop">
        <div className="comp-modal comp-menu-modal">
          <div className="comp-header">
            <div className="comp-badge">SWELL LAB · WEBGPU SURF SIM</div>
            <h1 className="comp-title">SWELL LAB</h1>
            <p className="comp-sub">
              5-Wave World Tour (<strong>best {COUNTED_WAVES} of {WAVES_PER_PLAYER}</strong> · <strong>new break every round!</strong>) or Free Surf.
            </p>
          </div>

          <div className="howto-box">
            <div className="howto-primary">
              <div className="howto-card">
                <span className="howto-step">1. PADDLE</span>
                <div className="howto-keys">
                  <kbd>↑</kbd> Cruise · <kbd>SPACE</kbd> Burst
                </div>
              </div>
              <div className="howto-card">
                <span className="howto-step">2. TURN &amp; PUMP</span>
                <div className="howto-keys">
                  <kbd>←</kbd> <kbd>→</kbd> Steer &amp; Carve
                </div>
              </div>
              <div className="howto-card">
                <span className="howto-step">3. POP UP</span>
                <div className="howto-keys">
                  <kbd>SPACE</kbd> / <kbd>↑</kbd> On Lift
                </div>
              </div>
            </div>
            <div className="howto-extra">
              <span><kbd>S</kbd> Barrel Stall</span>
              <span><kbd>A</kbd> Lip Air (after bottom turn)</span>
              <span><kbd>D</kbd> Duck Dive</span>
              <span><kbd>P</kbd> Dolphins (every 10k pts)</span>
            </div>
          </div>

          <div className="comp-section">
            <div className="comp-label-row">
              <span>NUMBER OF SURFERS</span>
              <strong>{playerCount} {playerCount === 1 ? "Player" : "Players"}</strong>
            </div>
            <div className="player-count-grid">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`count-btn ${playerCount === n ? "active" : ""}`}
                  onClick={() => setPlayerCount(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="comp-section">
            <div className="comp-label-row">
              <span>SURFER ROSTER</span>
              <span>Edit names below</span>
            </div>
            <div className="roster-grid">
              {Array.from({ length: playerCount }, (_, idx) => (
                <div key={idx} className="roster-input-wrap">
                  <span
                    className="roster-dot"
                    style={{
                      background: [
                        "#38bdf8",
                        "#f43f5e",
                        "#34d399",
                        "#fbbf24",
                        "#a78bfa",
                        "#fb923c",
                      ][idx % 6],
                    }}
                  />
                  <input
                    type="text"
                    className="roster-input"
                    maxLength={18}
                    value={playerNames[idx] ?? `Surfer ${idx + 1}`}
                    onChange={(e) => setPlayerName(idx, e.target.value)}
                    placeholder={`Surfer ${idx + 1}`}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="comp-section">
            <div className="comp-label-row">
              <span>FREE SURF BREAK PRESET</span>
              <span>Comp mode rotates 5 breaks automatically</span>
            </div>
            <div className="spot-preset-grid">
              {FEATURED_SPOT_IDS.map((id) => {
                const spot = getPresetById(id);
                return (
                  <button
                    key={spot.id}
                    type="button"
                    className={`spot-preset-btn ${activeSpotId === spot.id ? "active" : ""}`}
                    onClick={() => onSelectSpotPreset(spot.id)}
                  >
                    <strong>
                      {spot.icon} {spot.name}
                    </strong>
                    <span>{spot.subtitle}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="comp-settings-row">
            <div className="comp-setting-col">
              <div className="comp-mini-label">FREE SURF MODE</div>
              <div className="comp-mini-pills">
                <button
                  type="button"
                  className={`mini-pill ${swell.barrelMode === false ? "active" : ""}`}
                  onClick={() => setSwell((s) => ({ ...s, barrelMode: false }))}
                >
                  Soft Glassy
                </button>
                <button
                  type="button"
                  className={`mini-pill ${swell.barrelMode !== false ? "active" : ""}`}
                  onClick={() => setSwell((s) => ({ ...s, barrelMode: true }))}
                >
                  Barrel
                </button>
              </div>
            </div>

            <div className="comp-setting-col">
              <div className="comp-mini-label">WIND TEXTURE</div>
              <div className="comp-mini-pills">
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
                    className={`mini-pill ${Math.abs((swell.wind ?? 80) - w.val) <= 18 ? "active" : ""}`}
                    onClick={() => setSwell((s) => ({ ...s, wind: w.val }))}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="comp-setting-col">
              <div className="comp-mini-label">DIFFICULTY</div>
              <div className="comp-mini-pills">
                {(
                  [
                    { id: "easy", label: "Easy" },
                    { id: "intermediate", label: "Mid" },
                    { id: "advanced", label: "Pro" },
                  ] as { id: CatchDifficulty; label: string }[]
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`mini-pill ${catchDifficulty === d.id ? "active" : ""}`}
                    onClick={() => setCatchDifficulty(d.id)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="comp-setting-col">
              <div className="comp-mini-label">GRAPHICS</div>
              <div className="comp-mini-pills">
                {(
                  [
                    { id: "low", label: "Low" },
                    { id: "high", label: "High" },
                  ] as { id: GraphicsQuality; label: string }[]
                ).map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    className={`mini-pill ${graphicsQuality === q.id ? "active" : ""}`}
                    onClick={() => setGraphicsQuality(q.id)}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="diff-note">
            {catchDifficulty === "easy"
              ? "Easy Mode: Free-for-all — instant catch and the barrel lip never crashes you."
              : catchDifficulty === "intermediate"
                ? "Mid Mode: Lip & barrel roof cause crashes, with long forgiving shoulders."
                : "Pro Mode: Realistic soft outer shoulders — tight pocket ahead of the barrel rewards timing & positioning."}
          </div>

          <div className="comp-actions-row">
            <button type="button" className="btn-primary-cta" onClick={onStartComp}>
              🏆 START 5-WAVE HEAT
            </button>
            <button type="button" className="btn-secondary-cta" onClick={onStartFreeSurf}>
              🌊 Free Surf Sandbox
            </button>
            <button type="button" className="btn-shaping-cta" onClick={onOpenShapingRoom}>
              <span>🛠️ Shaping Room</span>
              <small>
                {(() => {
                  const c = resolveBoardConfig(board);
                  return `${c.lengthFt.toFixed(1)}' · ${c.volumeL.toFixed(0)}L · ${c.fins}`;
                })()}
              </small>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 2. UP-NEXT TURN READY CARD ─────────────────────────────────────────
  if (gameMode === "comp" && screen === "ready") {
    const activePlayer = players[currentPlayerIdx];
    const standings = getSortedStandings(players);
    const roundClass = currentRoundBreak
      ? classifyWave(currentRoundBreak.swell, currentRoundBreak.bathy)
      : null;
    const swellFt = currentRoundBreak
      ? (currentRoundBreak.swell.height * 3.28084).toFixed(1)
      : "";
    const angleDir = currentRoundBreak
      ? currentRoundBreak.swell.angleDeg === 0
        ? "0° Straight"
        : currentRoundBreak.swell.angleDeg > 0
          ? `+${currentRoundBreak.swell.angleDeg}° Right`
          : `${currentRoundBreak.swell.angleDeg}° Left`
      : "";

    return (
      <div className="comp-backdrop comp-backdrop-light">
        <div className="comp-modal comp-turn-modal">
          <div className="turn-round-tag">
            ROUND {currentRound} OF {WAVES_PER_PLAYER}
            {currentRoundBreak ? ` · ${currentRoundBreak.name.toUpperCase()}` : ""}
            {currentPlayerIdx === 0 && currentRound > 1 ? " · NEW BREAK!" : ""}
          </div>
          <div className="turn-player-hero">
            <span className="turn-dot" style={{ background: activePlayer.color }} />
            <h2>{activePlayer.name}</h2>
          </div>

          {currentRoundBreak && roundClass && (
            <div className="round-break-card">
              <div className="round-break-head">
                <div className="round-break-title">
                  <span className="round-break-icon">{currentRoundBreak.icon}</span>
                  <div>
                    <strong>
                      {currentRoundBreak.name}{" "}
                      <span className="round-break-sub">({currentRoundBreak.subtitle})</span>
                    </strong>
                    <div className="round-break-loc">{currentRoundBreak.location}</div>
                  </div>
                </div>
                <span className={`breaker-badge breaker-${roundClass.type}`}>
                  {currentRoundBreak.swell.barrelMode === false ? "Soft Glassy" : roundClass.label}
                </span>
              </div>
              <div className="round-break-specs">
                <div className="rb-spec">
                  <span>SWELL</span>
                  <strong>
                    {swellFt} ft · {currentRoundBreak.swell.period}s
                  </strong>
                  <small>{angleDir}</small>
                </div>
                <div className="rb-spec">
                  <span>SEAFLOOR</span>
                  <strong>{formatBathyShape(currentRoundBreak.bathy.shape)}</strong>
                  <small>
                    {currentRoundBreak.bathy.barDepth.toFixed(2)}m bar ·{" "}
                    {currentRoundBreak.bathy.slope.toFixed(3)} slope
                  </small>
                </div>
                <div className="rb-spec">
                  <span>WIND &amp; SPEED</span>
                  <strong>{formatWindLabel(currentRoundBreak.swell.wind)}</strong>
                  <small>
                    {Math.round(currentRoundBreak.swell.wind ?? 80)}% ·{" "}
                    {roundClass.waveSpeedPeakMs.toFixed(1)} m/s · ξ={roundClass.iribarren.toFixed(2)}
                  </small>
                </div>
              </div>
              <div className="round-break-science">
                <strong>💡 Wave Sim:</strong> {currentRoundBreak.waveScience}
              </div>
            </div>
          )}

          {players.length > 1 && (
            <div className="mini-leaderboard">
              {standings.map((p, idx) => (
                <div
                  key={p.id}
                  className={`lb-row ${p.id === activePlayer.id ? "lb-row-active" : ""}`}
                >
                  <span className="lb-rank">#{idx + 1}</span>
                  <span className="lb-dot" style={{ background: p.color }} />
                  <span className="lb-name">{p.name}</span>
                  <span className="lb-waves">
                    {p.waves.length}/{WAVES_PER_PLAYER} waves
                  </span>
                  <strong className="lb-pts">{getPlayerTotalPoints(p).toLocaleString()} pts</strong>
                </div>
              ))}
            </div>
          )}

          <div className="ready-quiver-section">
            <div className="comp-label-row">
              <span>SELECT BOARD FOR THIS BREAK</span>
              <strong>
                {currentRoundBreak
                  ? `Best fit: ${currentRoundBreak.recommendedLabel}`
                  : BOARD_PRESETS[board.shape].name}
              </strong>
            </div>
            <div className="ready-quiver-grid">
              {(["shortboard", "fish", "midlength", "longboard", "gun"] as BoardShapeId[]).map((id) => {
                const spec = BOARD_PRESETS[id];
                const isSelected = !activeCustomBoardId && board.shape === id;
                const isMatch = currentRoundBreak?.recommendedBoards.includes(id) ?? false;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`ready-board-btn ${isSelected ? "active" : ""} ${isMatch ? "recommended" : ""}`}
                    onClick={() => onSelectBoardShape(id)}
                  >
                    {isMatch && <span className="board-match-pill">★ FIT</span>}
                    <span className="ready-board-swatch" style={{ background: spec.defaultColor }} />
                    <span className="ready-board-name">
                      {id === "shortboard"
                        ? "Shortboard"
                        : id === "fish"
                          ? "Twin Fish"
                          : id === "midlength"
                            ? "Mid-Length"
                            : id === "longboard"
                              ? "9'2\" Log"
                              : "Step-Up"}
                    </span>
                    <small className="ready-board-meta">
                      {spec.defaultLengthFt.toFixed(1)}&apos; · {spec.defaultVolumeL}L
                    </small>
                  </button>
                );
              })}
            </div>
            {customBoards.length > 0 && (
              <div className="ready-custom-quiver">
                <div className="ready-custom-label">
                  🛠️ MY CUSTOM SHAPED BOARDS ({customBoards.length}
                  {customBoards.length > 4 ? " · scroll" : ""})
                </div>
                <div className="ready-custom-grid">
                  {customBoards.map((cb) => {
                    const isSelected = activeCustomBoardId === cb.id;
                    return (
                      <button
                        key={cb.id}
                        type="button"
                        className={`ready-board-btn ready-custom-btn ${isSelected ? "active" : ""}`}
                        onClick={() => onSelectCustomBoard(cb)}
                      >
                        <span className="ready-board-swatch" style={{ background: cb.board.color }} />
                        <span className="ready-board-name">{cb.name}</span>
                        <small className="ready-board-meta">
                          {cb.board.lengthFt.toFixed(1)}&apos; · {Math.round(cb.board.volumeL)}L ·{" "}
                          {cb.board.fins ?? "thruster"}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="ready-board-tagline">
              {activeCustomBoardId
                ? `Custom board: ${customBoards.find((b) => b.id === activeCustomBoardId)?.name ?? "Saved Custom"} (${board.lengthFt.toFixed(1)}' · ${Math.round(board.volumeL)}L · ${board.tailStyle ?? "squash"} · ${board.fins ?? "thruster"})`
                : BOARD_PRESETS[board.shape].tagline}{" "}
              · <strong>30s</strong> to paddle in &amp; pop up!
            </div>
          </div>

          <div className="comp-actions-row">
            <button type="button" className="btn-primary-cta" onClick={onDropInReady}>
              🏄 PADDLE OUT — {currentRoundBreak ? currentRoundBreak.name.toUpperCase() : `WAVE ${currentRound}`} [ENTER]
            </button>
            <button type="button" className="btn-secondary-cta" onClick={onOpenMenu}>
              Menu
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 3. WAVE SCORE JUDGE BREAKDOWN CARD ─────────────────────────────────
  if (gameMode === "comp" && screen === "wave_summary" && lastWaveResult) {
    const { player, wave } = lastWaveResult;
    const waveBreak = compTour[wave.waveNumber - 1] ?? currentRoundBreak;
    const isLastWaveOfHeat = players.every((p) => p.waves.length >= WAVES_PER_PLAYER);
    const judgeTier =
      wave.judgeScore >= 9.0
        ? "tier-excellent"
        : wave.judgeScore >= 6.5
          ? "tier-good"
          : wave.judgeScore >= 3.5
            ? "tier-fair"
            : "tier-low";

    return (
      <div className="comp-backdrop comp-backdrop-light">
        <div className="comp-modal comp-score-modal">
          <div className="turn-round-tag">
            <span className="lb-dot" style={{ background: player.color, display: "inline-block", marginRight: 6 }} />
            {player.name.toUpperCase()} · WAVE {wave.waveNumber} / {WAVES_PER_PLAYER}
            {waveBreak ? ` · ${waveBreak.icon} ${waveBreak.name.toUpperCase()}` : ""}
          </div>

          <div className="judge-hero-row">
            <div className={`judge-score-circle ${judgeTier}`}>
              <span className="judge-num">{wave.judgeScore.toFixed(1)}</span>
              <span className="judge-denom">/ 10</span>
            </div>
            <div className="judge-hero-meta">
              <div className="judge-total-pts">{wave.totalPoints.toLocaleString()} PTS</div>
              <div className="judge-highlight">{wave.highlight}</div>
              <div className="judge-sub-pts">
                Length +{wave.lengthPts} · Speed +{wave.speedPts} · Maneuvers +{wave.maneuverPts}
                {wave.barrelPts > 0 ? ` · Barrel +${wave.barrelPts}` : ""}
              </div>
            </div>
          </div>

          <div className="score-stat-grid">
            <div className="score-stat-box">
              <span>RIDE LENGTH</span>
              <strong>{wave.rideDistanceM} m</strong>
              <small>{wave.rideTimeSec}s</small>
            </div>
            <div className="score-stat-box">
              <span>TOP SPEED</span>
              <strong>{wave.maxSpeedMs} m/s</strong>
              <small>{wave.pumps} pumps</small>
            </div>
            <div className="score-stat-box">
              <span>BOTTOM TURNS</span>
              <strong>{wave.bottomTurns}</strong>
              <small>{wave.powerCombos} combos</small>
            </div>
            <div className="score-stat-box">
              <span>SNAPS &amp; CUTBACKS</span>
              <strong>{wave.topSnaps + wave.cutbacks}</strong>
              <small>
                {wave.topSnaps} snap · {wave.cutbacks} cut
              </small>
            </div>
            <div className="score-stat-box">
              <span>AIRS &amp; FLOATERS</span>
              <strong>{(wave.airs ?? 0) + wave.floaters}</strong>
              <small>
                {wave.airs ?? 0} air · {wave.floaters} float
              </small>
            </div>
            <div className="score-stat-box">
              <span>BARREL TIME</span>
              <strong>{wave.barrelTimeSec}s</strong>
              <small>
                {wave.barrelTakeoff
                  ? wave.barrelTimeSec > 0.2
                    ? "🔥 takeoff + tube!"
                    : "🔥 barrel takeoff!"
                  : wave.barrelPts > 0
                    ? "shacked!"
                    : "open face"}
              </small>
            </div>
          </div>

          <div className="comp-actions-row">
            <button type="button" className="btn-primary-cta" onClick={onAdvanceFromSummary}>
              {isLastWaveOfHeat ? "🏆 VIEW FINAL PODIUM [ENTER]" : "NEXT TURN → [ENTER]"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── 4. FINAL 5-WAVE PODIUM / HEAT CHAMPION SCREEN ──────────────────────
  if (gameMode === "comp" && screen === "podium") {
    const standings = getSortedStandings(players);
    const champ = standings[0];

    return (
      <div className="comp-backdrop">
        <div className="comp-modal comp-podium-modal">
          <div className="comp-header">
            <div className="comp-badge">🏆 HEAT COMPLETE · ALL {WAVES_PER_PLAYER} WAVES SCORED</div>
            <h1 className="comp-title" style={{ color: champ.color }}>
              {champ.name} WINS!
            </h1>
            <p className="comp-sub">
              Best {COUNTED_WAVES} of {WAVES_PER_PLAYER} waves (2 lowest dropped):{" "}
              <strong>{getPlayerTotalPoints(champ).toLocaleString()} PTS</strong> ·{" "}
              <strong>{getPlayerTotalJudge(champ).toFixed(1)} / 30</strong> judge total · Best Wave{" "}
              <strong>{getPlayerBestWave(champ).toFixed(1)} / 10</strong>
            </p>
          </div>

          <div className="podium-table">
            {standings.map((p, rank) => {
              const totalPts = getPlayerTotalPoints(p);
              const totalJudge = getPlayerTotalJudge(p);
              const counted = getCountedWaveIndices(p);
              const bestRideM = p.waves.reduce((m, w) => Math.max(m, w.rideDistanceM), 0);
              const totalManeuvers = p.waves.reduce(
                (sum, w) => sum + w.bottomTurns + w.topSnaps + w.cutbacks + w.floaters + (w.airs ?? 0),
                0,
              );
              return (
                <div
                  key={p.id}
                  className={`podium-row ${rank === 0 ? "podium-row-champ" : ""}`}
                >
                  <div className="podium-rank-badge">
                    {rank === 0 ? "🥇" : rank === 1 ? "🥈" : rank === 2 ? "🥉" : `#${rank + 1}`}
                  </div>
                  <div className="podium-player-col">
                    <div className="podium-name-line">
                      <span className="lb-dot" style={{ background: p.color }} />
                      <strong>{p.name}</strong>
                      <span className="podium-extra">
                        Longest {bestRideM}m · {totalManeuvers} maneuvers
                      </span>
                    </div>
                    <div className="podium-wave-chips">
                      {p.waves.map((w, wi) => {
                        const isDropped = !counted.has(wi);
                        const stop = compTour[wi];
                        return (
                          <span
                            key={wi}
                            className={`wave-chip ${
                              isDropped
                                ? "wave-chip-dropped"
                                : w.judgeScore >= 8
                                  ? "wave-chip-hot"
                                  : ""
                            }`}
                            title={`${stop ? `${stop.name} (${stop.subtitle}) · ` : ""}${isDropped ? "[DROPPED] " : ""}${w.highlight} (${w.totalPoints} pts)`}
                          >
                            {stop ? stop.name : `W${wi + 1}`}: <b>{w.judgeScore.toFixed(1)}</b>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <div className="podium-score-col">
                    <strong>{totalPts.toLocaleString()} pts</strong>
                    <span>{totalJudge.toFixed(1)} / 30 (top 3)</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="comp-actions-row">
            <button type="button" className="btn-primary-cta" onClick={onRematch}>
              🔁 REMATCH (SAME SURFERS)
            </button>
            <button type="button" className="btn-secondary-cta" onClick={onOpenMenu}>
              Change Players / Setup
            </button>
            <button type="button" className="btn-secondary-cta" onClick={onStartFreeSurf}>
              🌊 Free Surf
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

/**
 * Compact Live Comp Scoreboard Pill shown unobtrusively during active Comp gameplay.
 */
export function LiveHeatHud({
  players,
  currentPlayerIdx,
  currentRound,
  roundBreak,
  liveRideScore,
  popUpTimeLeft,
  isRiding,
}: {
  players: CompPlayer[];
  currentPlayerIdx: number;
  currentRound: number;
  roundBreak: CompRoundBreak | null;
  liveRideScore: number;
  popUpTimeLeft: number;
  isRiding: boolean;
}) {
  const active = players[currentPlayerIdx];
  if (!active) return null;

  const timerUrgent = !isRiding && popUpTimeLeft <= 5;
  const timerWarn = !isRiding && popUpTimeLeft > 5 && popUpTimeLeft <= 10;

  return (
    <div className="live-heat-pill">
      <div className="live-heat-active">
        <span className="lb-dot" style={{ background: active.color }} />
        <div className="live-heat-who">
          <strong>{active.name}</strong>
          <span>
            R{currentRound}/{WAVES_PER_PLAYER}
            {roundBreak
              ? ` · ${roundBreak.icon} ${roundBreak.name.toUpperCase()} (${(roundBreak.swell.height * 3.28084).toFixed(0)}ft ${roundBreak.swell.period}s)`
              : ""}
            {liveRideScore > 0 ? ` · +${Math.round(liveRideScore)}` : ""}
          </span>
        </div>
        <span
          className={`lh-clock ${
            isRiding
              ? "lh-clock-riding"
              : timerUrgent
                ? "lh-clock-urgent"
                : timerWarn
                  ? "lh-clock-warn"
                  : ""
          }`}
        >
          {isRiding ? "🏄 ON WAVE" : `⏱ ${Math.ceil(popUpTimeLeft)}s TO POP UP`}
        </span>
      </div>
      <div className="live-heat-scores">
        {players.map((p) => {
          const counted = getCountedWaveIndices(p);
          return (
            <div
              key={p.id}
              className={`lh-player ${p.id === active.id ? "lh-player-active" : ""}`}
            >
              <span className="lh-dot" style={{ background: p.color }} />
              <span className="lh-name">{p.name}</span>
              <span className="lh-chips">
                {Array.from({ length: WAVES_PER_PLAYER }, (_, wi) => {
                  const w = p.waves[wi];
                  const isDropped = w !== undefined && !counted.has(wi);
                  return (
                    <span
                      key={wi}
                      className={`lh-pip ${
                        isDropped ? "lh-pip-dropped" : w ? "lh-pip-done" : ""
                      }`}
                    >
                      {w ? w.judgeScore.toFixed(1) : "·"}
                    </span>
                  );
                })}
              </span>
              <strong className="lh-total">{getPlayerTotalJudge(p).toFixed(1)}</strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}
