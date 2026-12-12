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
import { BOARD_PRESETS } from "../sim/surfPhysics";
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
  lastWaveResult: { player: CompPlayer; wave: WaveScoreBreakdown } | null;
  swell: SwellConfig;
  setSwell: React.Dispatch<React.SetStateAction<SwellConfig>>;
  bathy: BathymetryConfig;
  setBathy: React.Dispatch<React.SetStateAction<BathymetryConfig>>;
  board: BoardConfig;
  onSelectBoardShape: (shape: BoardShapeId) => void;
  catchDifficulty: CatchDifficulty;
  setCatchDifficulty: React.Dispatch<React.SetStateAction<CatchDifficulty>>;
  graphicsQuality: GraphicsQuality;
  setGraphicsQuality: React.Dispatch<React.SetStateAction<GraphicsQuality>>;
  onStartComp: () => void;
  onStartFreeSurf: () => void;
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
  lastWaveResult,
  swell,
  setSwell,
  bathy,
  setBathy,
  board,
  onSelectBoardShape,
  catchDifficulty,
  setCatchDifficulty,
  graphicsQuality,
  setGraphicsQuality,
  onStartComp,
  onStartFreeSurf,
  onDropInReady,
  onAdvanceFromSummary,
  onRematch,
  onOpenMenu,
}: CompOverlaysProps) {
  const applyPreset = (id: "point" | "barrel" | "aframe" | "crumbler") => {
    if (id === "point") {
      setSwell((s) => ({ ...s, height: 2.6, period: 15, angleDeg: 12, preset: "tropical", barrelMode: true }));
      setBathy({ shape: "right-point", slope: 0.088, barDepth: 0.92, barFocus: 0.64 });
    } else if (id === "barrel") {
      setSwell((s) => ({ ...s, height: 2.6, period: 15, angleDeg: -12, preset: "golden", barrelMode: true }));
      setBathy({ shape: "left-reef", slope: 0.088, barDepth: 0.92, barFocus: 0.64 });
    } else if (id === "aframe") {
      setSwell((s) => ({ ...s, height: 2.2, period: 13, angleDeg: 0, preset: "tropical", barrelMode: true }));
      setBathy({ shape: "a-frame", slope: 0.078, barDepth: 1.05, barFocus: 0.62 });
    } else {
      setSwell((s) => ({ ...s, height: 1.5, period: 11, angleDeg: 10, preset: "tropical", barrelMode: false }));
      setBathy({ shape: "right-point", slope: 0.036, barDepth: 1.75, barFocus: 0.45 });
    }
  };

  // ── 1. START / MULTIPLAYER COMP SETUP MENU ─────────────────────────────
  if (screen === "menu") {
    return (
      <div className="comp-backdrop">
        <div className="comp-modal comp-menu-modal">
          <div className="comp-header">
            <div className="comp-badge">SWELL LAB · WEBGPU SURF SIM</div>
            <h1 className="comp-title">SWELL LAB</h1>
            <p className="comp-sub">
              5-Wave Competition (<strong>best {COUNTED_WAVES} of {WAVES_PER_PLAYER}</strong> count) or seamless Free Surf.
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

          <div className="comp-settings-row">
            <div className="comp-setting-col">
              <div className="comp-mini-label">SPOT</div>
              <div className="comp-mini-pills">
                <button
                  type="button"
                  className={`mini-pill ${bathy.shape === "right-point" && swell.height > 1.8 ? "active" : ""}`}
                  onClick={() => applyPreset("point")}
                >
                  Right Barrel
                </button>
                <button
                  type="button"
                  className={`mini-pill ${bathy.shape === "left-reef" ? "active" : ""}`}
                  onClick={() => applyPreset("barrel")}
                >
                  Left Barrel
                </button>
                <button
                  type="button"
                  className={`mini-pill ${bathy.shape === "a-frame" ? "active" : ""}`}
                  onClick={() => applyPreset("aframe")}
                >
                  A-Frame
                </button>
              </div>
            </div>

            <div className="comp-setting-col">
              <div className="comp-mini-label">WAVE MODE</div>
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
                    { id: "med", label: "Med" },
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
          </div>
        </div>
      </div>
    );
  }

  // ── 2. UP-NEXT TURN READY CARD ─────────────────────────────────────────
  if (gameMode === "comp" && screen === "ready") {
    const activePlayer = players[currentPlayerIdx];
    const standings = getSortedStandings(players);
    return (
      <div className="comp-backdrop comp-backdrop-light">
        <div className="comp-modal comp-turn-modal">
          <div className="turn-round-tag">
            ROUND {currentRound} OF {WAVES_PER_PLAYER} · WAVE {currentRound} / {WAVES_PER_PLAYER}
          </div>
          <div className="turn-player-hero">
            <span className="turn-dot" style={{ background: activePlayer.color }} />
            <h2>{activePlayer.name}</h2>
          </div>
          <p className="comp-sub">
            You have <strong>30 seconds</strong> to paddle in &amp; pop up on a wave. Once riding, your turn ends when you peel off, crash, or finish the wave!
          </p>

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
              <span>SELECT BOARD FOR THIS WAVE</span>
              <strong>{BOARD_PRESETS[board.shape].name}</strong>
            </div>
            <div className="ready-quiver-grid">
              {(["shortboard", "fish", "midlength", "longboard", "gun"] as BoardShapeId[]).map((id) => {
                const spec = BOARD_PRESETS[id];
                const isSelected = board.shape === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`ready-board-btn ${isSelected ? "active" : ""}`}
                    onClick={() => onSelectBoardShape(id)}
                  >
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
            <div className="ready-board-tagline">{BOARD_PRESETS[board.shape].tagline}</div>
          </div>

          <div className="comp-actions-row">
            <button type="button" className="btn-primary-cta" onClick={onDropInReady}>
              🏄 PADDLE OUT — WAVE {currentRound} [ENTER]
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
            {player.name.toUpperCase()} · WAVE {wave.waveNumber} / {WAVES_PER_PLAYER} SCORED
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
                (sum, w) => sum + w.bottomTurns + w.topSnaps + w.cutbacks + w.floaters,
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
                            title={`${isDropped ? "[DROPPED] " : ""}${w.highlight} (${w.totalPoints} pts)`}
                          >
                            W{wi + 1}: <b>{w.judgeScore.toFixed(1)}</b>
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
  liveRideScore,
  popUpTimeLeft,
  isRiding,
}: {
  players: CompPlayer[];
  currentPlayerIdx: number;
  currentRound: number;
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
            WAVE {currentRound} / {WAVES_PER_PLAYER}
            {liveRideScore > 0 ? ` · LIVE +${Math.round(liveRideScore)}` : ""}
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
