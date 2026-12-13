import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  BathymetryConfig,
  BoardConfig,
  BoardShapeId,
  CameraMode,
  CatchDifficulty,
  CompPlayer,
  CompScreen,
  ControlInput,
  GameMode,
  GraphicsQuality,
  SurferSimState,
  SurferStats,
  SwellConfig,
  WaveScoreBreakdown,
} from "./sim/types";
import {
  createBoardFromPreset,
  createInitialSurferState,
  getLineupSpawn,
  getWaveLaunchTime,
} from "./sim/surfPhysics";
import { PLAYER_COLORS, WAVES_PER_PLAYER } from "./sim/heatScoring";
import {
  type CompRoundBreak,
  generateCompTour,
  getPresetById,
} from "./sim/compTour";
import {
  type SavedCustomBoard,
  deleteCustomBoard,
  loadCustomBoards,
  saveCustomBoard,
} from "./sim/customBoards";
import { SurfScene } from "./scene/SurfScene";
import type { ShapingCameraPreset } from "./scene/ShapingRoomScene";
import { HudOverlay } from "./ui/HudOverlay";
import { CompOverlays, LiveHeatHud } from "./ui/CompOverlays";
import { ShapingRoomOverlay } from "./ui/ShapingRoomOverlay";

class WebGPUErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="webgpu-error">
          <h2>WebGPU Renderer Unavailable</h2>
          <p>{this.state.error.message}</p>
          <p>
            This surf simulator uses <code>@threegpu/fiber</code> WebGPU compute shaders for the
            spectral FFT ocean and breaking wave surface. Open it in a WebGPU-enabled browser.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const DEFAULT_SWELL: SwellConfig = {
  height: 2.6,
  period: 15,
  angleDeg: 12,
  preset: "tropical",
  wind: 80,
  barrelMode: true,
};

const DEFAULT_BATHY: BathymetryConfig = {
  shape: "right-point",
  slope: 0.088,
  barDepth: 0.92,
  barFocus: 0.64,
};

const DEFAULT_BOARD: BoardConfig = createBoardFromPreset("fish");

const DEFAULT_SURFER: SurferStats = {
  strength: 68,
  stamina: 72,
  weightKg: 75,
  speedBoost: 0.4,
};

const CAMERA_CYCLE: CameraMode[] = ["left", "right", "pov"];

export function App() {
  const [swell, setSwell] = useState<SwellConfig>(DEFAULT_SWELL);
  const [bathy, setBathy] = useState<BathymetryConfig>(DEFAULT_BATHY);
  const [board, setBoard] = useState<BoardConfig>(DEFAULT_BOARD);
  const [customBoards, setCustomBoards] = useState<SavedCustomBoard[]>(() => loadCustomBoards());
  const [activeCustomBoardId, setActiveCustomBoardId] = useState<string | null>(null);
  const [surfer, setSurfer] = useState<SurferStats>(DEFAULT_SURFER);
  const [cameraMode, setCameraMode] = useState<CameraMode>("right");
  const [catchDifficulty, setCatchDifficulty] = useState<CatchDifficulty>("advanced");
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQuality>("high");
  const [showBathyGrid, setShowBathyGrid] = useState(false);
  const [labPanelsOpen, setLabPanelsOpen] = useState(false);
  const [shapingCameraPreset, setShapingCameraPreset] = useState<ShapingCameraPreset>("studio");
  const [shapingCameraResetNonce, setShapingCameraResetNonce] = useState<number>(0);
  const [shapingBoardFlipped, setShapingBoardFlipped] = useState(false);
  const [shapingZoom, setShapingZoom] = useState<number>(1.0);

  // ── Multiplayer 5-Wave Competition State ──────────────────────────────
  const [gameMode, setGameMode] = useState<GameMode>("comp");
  const [compScreen, setCompScreen] = useState<CompScreen>("menu");
  const [playerCount, setPlayerCount] = useState<number>(2);
  const [playerNames, setPlayerNames] = useState<string[]>([
    "Kelly",
    "Carissa",
    "John John",
    "Stephanie",
    "Gabriel",
    "Caity",
  ]);
  const [players, setPlayers] = useState<CompPlayer[]>([]);
  const [currentPlayerIdx, setCurrentPlayerIdx] = useState<number>(0);
  const [currentRound, setCurrentRound] = useState<number>(1);
  const [compTour, setCompTour] = useState<CompRoundBreak[]>(() => generateCompTour());
  const [activeSpotId, setActiveSpotId] = useState<string>("steamer-lane");
  const [lastWaveResult, setLastWaveResult] = useState<{
    player: CompPlayer;
    wave: WaveScoreBreakdown;
  } | null>(null);
  const processedWaveIdRef = useRef<number>(0);
  // Competition Mode 30s Pop-Up Window Clock & Turn Lifecycle Refs
  const COMP_POPUP_WINDOW_SEC = 30;
  const [compPopUpTimeLeft, setCompPopUpTimeLeft] = useState<number>(COMP_POPUP_WINDOW_SEC);
  const hasPoppedUpThisTurnRef = useRef<boolean>(false);
  const turnEndedRef = useRef<boolean>(false);
  const wipeoutSummaryTimerRef = useRef<number | null>(null);

  const clearWipeoutSummaryTimer = useCallback(() => {
    if (wipeoutSummaryTimerRef.current !== null) {
      window.clearTimeout(wipeoutSummaryTimerRef.current);
      wipeoutSummaryTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearWipeoutSummaryTimer(), [clearWipeoutSummaryTimer]);

  // Start immediately with a fresh Hero Wave rolling in ~26m behind the surfer!
  const simTimeRef = useRef(getWaveLaunchTime(DEFAULT_BATHY, DEFAULT_SWELL));
  const simStateRef = useRef<SurferSimState>(createInitialSurferState(DEFAULT_BATHY));
  const [hudState, setHudState] = useState<SurferSimState>(() => ({ ...simStateRef.current }));

  const inputRef = useRef<ControlInput>({
    left: false,
    right: false,
    up: false,
    down: false,
    spaceDown: false,
    spacePressCount: 0,
    spacePressTimeMs: 0,
    spaceReleaseTimeMs: 0,
    popupTriggerCount: 0,
    duckDiveTriggerCount: 0,
    airTriggerCount: 0,
    dolphinTriggerCount: 0,
  });

  const prevShapeRef = useRef(bathy.shape);

  const handleResetLineup = useCallback(
    (overrideBathy?: BathymetryConfig, overrideSwell?: SwellConfig) => {
      const targetBathy = overrideBathy ?? bathy;
      const targetSwell = overrideSwell ?? swell;
      prevShapeRef.current = targetBathy.shape;
      const spawn = getLineupSpawn(targetBathy);
      const s = simStateRef.current;
      s.phase = "waiting";
      s.x = spawn.x;
      s.z = spawn.z;
      s.vx = 0;
      s.vz = 0;
      s.headingRad = 0;
      s.railLean = 0;
      s.bottomTurnDepth = 0;
      s.bottomTurnPower = 0;
      s.pitchRad = 0;
      s.rollRad = 0;
      s.stamina = 100;
      s.isBursting = false;
      s.standBlend = 0;
      s.catchProgress = 0;
      s.rideScore = 0;
      s.offWaveSec = 0;
      s.lipWindowSec = 0;
      s.lipClimbDir = 0;
      s.floaterSec = 0;
      s.pumpPulse = 0;
      s.pumpPulseTimer = 0;
      s.pumpPulsePeakAccel = 0;
      s.snapPulse = 0;
      s.pumpBoostMeter = 0;
      s.maneuverTimer = 0;
      s.sprayIntensity = 0;
      s.activePaddleSec = 0;
      s.inBarrel = false;
      s.stallBlend = 0;
      s.duckDiveTimer = 0;
      s.duckDiveDepth = 0;
      s.duckDiveCooldown = 0;
      s.airHeightM = 0;
      s.airWorldY = 0;
      s.airVy = 0;
      s.airSpinRad = 0;
      s.airPitchTweak = 0;
      s.airRollTweak = 0;
      s.airBufferSec = 0;
      s.revertSpinRad = 0;
      s.airCooldown = 0;
      s.straightLineSec = 0;
      s.sharkThreat = 0;
      s.boardStolen = false;
      s.sharkStealElapsed = 0;
      s.wipeoutSharkMode = 0;
      s.idleLineupSec = 0;
      s.otterThreat = 0;
      s.otterStoleBoard = false;
      s.otterStealElapsed = 0;
      s.pendingSeaLionCrash = false;
      s.wipeoutHoldDown = false;
      s.wipeoutDurationSec = 2.4;
      s.banner = "AT THE PEAK — PADDLE INTO POSITION!";
      s.feedbackNote =
        "Paddle freely anywhere (←/→ steer 360° · ↑ cruise · SPACE burst · D duck dive) · Meet the wave & pop up!";
      // Launch a fresh single Hero Wave cleanly ~30m offshore so you can paddle to meet it!
      simTimeRef.current = getWaveLaunchTime(targetBathy, targetSwell);
      setHudState({ ...s });
    },
    [bathy, swell],
  );

  const handleSelectSpotPreset = useCallback(
    (presetId: string) => {
      const preset = getPresetById(presetId);
      setActiveSpotId(preset.id);
      setSwell({ ...preset.swell });
      setBathy({ ...preset.bathy });
      handleResetLineup(preset.bathy, preset.swell);
    },
    [handleResetLineup],
  );

  const setPlayerName = useCallback((idx: number, name: string) => {
    setPlayerNames((prev) => {
      const next = [...prev];
      next[idx] = name;
      return next;
    });
  }, []);

  const applyBoardPreset = useCallback((shape: BoardShapeId) => {
    setActiveCustomBoardId(null);
    setBoard(createBoardFromPreset(shape));
  }, []);

  const handleSaveCustomBoard = useCallback((name: string, boardToSave: BoardConfig) => {
    setCustomBoards((prev) => {
      const { list, saved } = saveCustomBoard(prev, name, boardToSave);
      setActiveCustomBoardId(saved.id);
      return list;
    });
  }, []);

  const handleDeleteCustomBoard = useCallback((id: string) => {
    setCustomBoards((prev) => deleteCustomBoard(prev, id));
    setActiveCustomBoardId((curr) => (curr === id ? null : curr));
  }, []);

  const handleSelectCustomBoard = useCallback(
    (saved: SavedCustomBoard) => {
      setActiveCustomBoardId(saved.id);
      setBoard({ ...saved.board });
      setPlayers((prev) =>
        prev.map((p, idx) =>
          idx === currentPlayerIdx
            ? { ...p, boardShape: saved.board.shape, customBoard: { ...saved.board }, customBoardId: saved.id }
            : p,
        ),
      );
    },
    [currentPlayerIdx],
  );

  const handleSelectCompBoard = useCallback(
    (shape: BoardShapeId) => {
      applyBoardPreset(shape);
      setPlayers((prev) =>
        prev.map((p, idx) =>
          idx === currentPlayerIdx
            ? { ...p, boardShape: shape, customBoard: undefined, customBoardId: null }
            : p,
        ),
      );
    },
    [applyBoardPreset, currentPlayerIdx],
  );

  const buildFreshRoster = useCallback((): CompPlayer[] => {
    return Array.from({ length: playerCount }, (_, idx) => ({
      id: idx,
      name: (playerNames[idx] || "").trim() || `Surfer ${idx + 1}`,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
      boardShape: board.shape,
      customBoard: activeCustomBoardId ? { ...board } : undefined,
      customBoardId: activeCustomBoardId,
      waves: [],
    }));
  }, [playerCount, playerNames, board, activeCustomBoardId]);

  const handleStartComp = useCallback(() => {
    clearWipeoutSummaryTimer();
    setLabPanelsOpen(false);
    const roster = buildFreshRoster();
    const tour = generateCompTour();
    const firstBreak = tour[0];
    setCompTour(tour);
    setActiveSpotId(firstBreak.id);
    setSwell({ ...firstBreak.swell });
    setBathy({ ...firstBreak.bathy });
    setGameMode("comp");
    setPlayers(roster);
    setCurrentPlayerIdx(0);
    setCurrentRound(1);
    setLastWaveResult(null);
    processedWaveIdRef.current = simStateRef.current.lastCompletedWaveId;
    hasPoppedUpThisTurnRef.current = false;
    turnEndedRef.current = false;
    setCompPopUpTimeLeft(COMP_POPUP_WINDOW_SEC);
    simStateRef.current.totalPointsEarned = 0;
    simStateRef.current.lastCreditedRideScore = 0;
    simStateRef.current.dolphinMilestonesEarned = 0;
    simStateRef.current.dolphinCharges = 0;
    simStateRef.current.dolphinShieldTimer = 0;
    handleResetLineup(firstBreak.bathy, firstBreak.swell);
    setCompScreen("ready");
  }, [buildFreshRoster, clearWipeoutSummaryTimer, handleResetLineup]);

  const handleStartFreeSurf = useCallback(() => {
    clearWipeoutSummaryTimer();
    setLabPanelsOpen(false);
    setGameMode("free");
    setCompScreen("playing");
    handleResetLineup();
  }, [clearWipeoutSummaryTimer, handleResetLineup]);

  const handleDropInReady = useCallback(() => {
    clearWipeoutSummaryTimer();
    processedWaveIdRef.current = simStateRef.current.lastCompletedWaveId;
    hasPoppedUpThisTurnRef.current = false;
    turnEndedRef.current = false;
    setCompPopUpTimeLeft(COMP_POPUP_WINDOW_SEC);
    handleResetLineup();
    setCompScreen("playing");
  }, [clearWipeoutSummaryTimer, handleResetLineup]);

  const handleAdvanceFromSummary = useCallback(() => {
    clearWipeoutSummaryTimer();
    // Check if every player has completed all 5 waves
    const allDone = players.length > 0 && players.every((p) => p.waves.length >= WAVES_PER_PLAYER);
    if (allDone) {
      setCompScreen("podium");
      return;
    }
    const nextPlayerIdx = (currentPlayerIdx + 1) % players.length;
    const nextRound = nextPlayerIdx === 0 ? currentRound + 1 : currentRound;
    const nextPlayer = players[nextPlayerIdx];
    if (nextPlayer?.customBoard) {
      setBoard({ ...nextPlayer.customBoard });
      setActiveCustomBoardId(nextPlayer.customBoardId ?? null);
    } else if (nextPlayer?.boardShape) {
      applyBoardPreset(nextPlayer.boardShape);
    }
    const roundBreak = compTour[nextRound - 1];
    if (roundBreak) {
      setActiveSpotId(roundBreak.id);
      setSwell({ ...roundBreak.swell });
      setBathy({ ...roundBreak.bathy });
    }
    setCurrentPlayerIdx(nextPlayerIdx);
    setCurrentRound(nextRound);
    hasPoppedUpThisTurnRef.current = false;
    turnEndedRef.current = false;
    setCompPopUpTimeLeft(COMP_POPUP_WINDOW_SEC);
    handleResetLineup(roundBreak?.bathy, roundBreak?.swell);
    setCompScreen("ready");
  }, [
    clearWipeoutSummaryTimer,
    players,
    currentPlayerIdx,
    currentRound,
    compTour,
    applyBoardPreset,
    handleResetLineup,
  ]);

  const handleRematch = useCallback(() => {
    clearWipeoutSummaryTimer();
    const tour = generateCompTour();
    const firstBreak = tour[0];
    setCompTour(tour);
    setActiveSpotId(firstBreak.id);
    setSwell({ ...firstBreak.swell });
    setBathy({ ...firstBreak.bathy });
    setPlayers((prev) => prev.map((p) => ({ ...p, waves: [] })));
    setCurrentPlayerIdx(0);
    setCurrentRound(1);
    setLastWaveResult(null);
    processedWaveIdRef.current = simStateRef.current.lastCompletedWaveId;
    hasPoppedUpThisTurnRef.current = false;
    turnEndedRef.current = false;
    setCompPopUpTimeLeft(COMP_POPUP_WINDOW_SEC);
    simStateRef.current.totalPointsEarned = 0;
    simStateRef.current.lastCreditedRideScore = 0;
    simStateRef.current.dolphinMilestonesEarned = 0;
    simStateRef.current.dolphinCharges = 0;
    simStateRef.current.dolphinShieldTimer = 0;
    handleResetLineup(firstBreak.bathy, firstBreak.swell);
    setCompScreen("ready");
  }, [clearWipeoutSummaryTimer, handleResetLineup]);

  const handleOpenMenu = useCallback(() => {
    clearWipeoutSummaryTimer();
    setLabPanelsOpen(false);
    setCompScreen("menu");
  }, [clearWipeoutSummaryTimer]);

  const handleOpenShapingRoom = useCallback(() => {
    clearWipeoutSummaryTimer();
    setLabPanelsOpen(false);
    setShapingCameraPreset("studio");
    setShapingCameraResetNonce((n) => n + 1);
    setShapingBoardFlipped(false);
    setShapingZoom(1.0);
    setCompScreen("shaping");
  }, [clearWipeoutSummaryTimer]);

  const handleSelectShapingCamera = useCallback((preset: ShapingCameraPreset) => {
    setShapingCameraPreset(preset);
    setShapingCameraResetNonce((n) => n + 1);
  }, []);

  // Track when player pops up on their wave in Comp Mode (stops the 30s pop-up clock!)
  useEffect(() => {
    if (gameMode === "comp" && compScreen === "playing" && hudState.phase === "riding") {
      hasPoppedUpThisTurnRef.current = true;
    }
  }, [gameMode, compScreen, hudState.phase]);

  // Competition Mode 30-second Pop-Up Countdown Timer:
  // Players get 30s to catch & pop up on their wave; pauses once riding, paused in Lab Controls, or turn ended!
  useEffect(() => {
    if (gameMode !== "comp" || compScreen !== "playing" || labPanelsOpen) return;
    const interval = window.setInterval(() => {
      if (hasPoppedUpThisTurnRef.current || turnEndedRef.current) return;
      setCompPopUpTimeLeft((prev) => Math.max(0, Number((prev - 0.1).toFixed(1))));
    }, 100);
    return () => window.clearInterval(interval);
  }, [gameMode, compScreen, labPanelsOpen]);

  // End the Comp turn with a Shark Board-Theft animation if the 30s pop-up timer hits 0!
  useEffect(() => {
    if (
      gameMode !== "comp" ||
      compScreen !== "playing" ||
      hasPoppedUpThisTurnRef.current ||
      turnEndedRef.current ||
      compPopUpTimeLeft > 0
    ) {
      return;
    }
    const activePlayer = players[currentPlayerIdx];
    if (!activePlayer) return;

    turnEndedRef.current = true;
    const s = simStateRef.current;
    const dolphinProtected = s.dolphinShieldTimer > 0;
    // Trigger the live 3D shark lunge & board-theft getaway unless guarded by your Dolphin Pod!
    s.phase = "wipeout";
    s.recoveryTimer = 2.6;
    s.boardStolen = !dolphinProtected;
    s.sharkThreat = dolphinProtected ? 0 : 1;
    s.sharkStealElapsed = 0;
    s.sharkStealX = s.x;
    s.sharkStealZ = s.z;
    s.sharkStealHeading = s.headingRad;
    s.sprayIntensity = dolphinProtected ? 0.35 : 1.0;
    s.banner = dolphinProtected ? "🐬 Time's Up!" : "🦈 Time's Up!";
    s.feedbackNote = dolphinProtected
      ? "30s clock expired, but your Dolphin Pod kept the shark away!"
      : "30s clock expired! A shark snatched your board and swam away with it!";

    const expiredWave: WaveScoreBreakdown = {
      waveNumber: activePlayer.waves.length + 1,
      judgeScore: 0.0,
      totalPoints: 0,
      rideDistanceM: 0,
      rideTimeSec: 0,
      maxSpeedMs: 0,
      bottomTurns: 0,
      topSnaps: 0,
      powerCombos: 0,
      cutbacks: 0,
      floaters: 0,
      airs: 0,
      pumps: 0,
      barrelTimeSec: 0,
      barrelTakeoff: false,
      endReason: "shark",
      lengthPts: 0,
      speedPts: 0,
      maneuverPts: 0,
      barrelPts: 0,
      highlight: "🦈 Time's up! A shark swam off with your surfboard!",
    };

    const updatedPlayers = players.map((p, idx) =>
      idx === currentPlayerIdx ? { ...p, waves: [...p.waves, expiredWave] } : p,
    );
    setPlayers(updatedPlayers);
    setLastWaveResult({
      player: updatedPlayers[currentPlayerIdx],
      wave: expiredWave,
    });
    clearWipeoutSummaryTimer();
    wipeoutSummaryTimerRef.current = window.setTimeout(() => {
      wipeoutSummaryTimerRef.current = null;
      setCompScreen("wave_summary");
    }, 1850);
  }, [gameMode, compScreen, compPopUpTimeLeft, players, currentPlayerIdx, clearWipeoutSummaryTimer]);

  // Capture completed waves & takeoff wipeouts during active 5-Wave Comp Mode
  useEffect(() => {
    if (gameMode !== "comp" || compScreen !== "playing") return;
    if (turnEndedRef.current) return;
    if (hudState.lastCompletedWaveId <= processedWaveIdRef.current) return;
    const completed = hudState.lastCompletedWave;
    if (!completed) return;

    turnEndedRef.current = true;
    processedWaveIdRef.current = hudState.lastCompletedWaveId;
    const activePlayer = players[currentPlayerIdx];
    if (!activePlayer) return;

    const scoredWave: WaveScoreBreakdown = {
      ...completed,
      waveNumber: activePlayer.waves.length + 1,
    };

    const updatedPlayers = players.map((p, idx) =>
      idx === currentPlayerIdx ? { ...p, waves: [...p.waves, scoredWave] } : p,
    );
    setPlayers(updatedPlayers);
    setLastWaveResult({
      player: updatedPlayers[currentPlayerIdx],
      wave: scoredWave,
    });
    // On wipeout or shark board-theft, let the animation play visibly before showing the score card!
    // Stored in a dedicated ref (NOT returned from useEffect cleanup!) so updating `players` never cancels it!
    if (scoredWave.endReason === "wipeout" || scoredWave.endReason === "shark") {
      clearWipeoutSummaryTimer();
      wipeoutSummaryTimerRef.current = window.setTimeout(
        () => {
          wipeoutSummaryTimerRef.current = null;
          setCompScreen("wave_summary");
        },
        scoredWave.endReason === "shark" ? 1850 : 2100,
      );
      return;
    }
    setCompScreen("wave_summary");
  }, [
    gameMode,
    compScreen,
    hudState.lastCompletedWaveId,
    hudState.lastCompletedWave,
    players,
    currentPlayerIdx,
    clearWipeoutSummaryTimer,
  ]);

  // Reposition cleanly when user manually switches bathymetry shape in Free Surf (e.g., A-Frame -> Right Point)
  useEffect(() => {
    if (prevShapeRef.current !== bathy.shape) {
      prevShapeRef.current = bathy.shape;
      handleResetLineup();
    }
  }, [bathy.shape, handleResetLineup]);

  // Global keyboard controls (Spacebar tap/hold, Arrows, R reset, C camera + Enter/Space on comp modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === "INPUT" || targetTag === "TEXTAREA") return;

      const code = e.code;
      const inp = inputRef.current;

      // Keyboard shortcuts for Comp Ready / Wave Summary screens
      if (compScreen === "ready") {
        if ((code === "Enter" || code === "Space") && !e.repeat) {
          e.preventDefault();
          handleDropInReady();
        }
        return;
      }
      if (compScreen === "wave_summary") {
        if ((code === "Enter" || code === "Space") && !e.repeat) {
          e.preventDefault();
          handleAdvanceFromSummary();
        }
        return;
      }
      if (code === "Escape" && labPanelsOpen && !e.repeat) {
        e.preventDefault();
        setLabPanelsOpen(false);
        return;
      }
      if (compScreen !== "playing" || labPanelsOpen) return;

      if (
        code === "Space" ||
        code === "ArrowLeft" ||
        code === "ArrowRight" ||
        code === "ArrowUp" ||
        code === "ArrowDown"
      ) {
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
      }

      if (code === "ArrowLeft") inp.left = true;
      if (code === "ArrowRight") inp.right = true;
      if (code === "KeyA" && !e.repeat) {
        inp.airTriggerCount += 1;
      }
      if (code === "KeyD" && !e.repeat) {
        inp.duckDiveTriggerCount += 1;
      }
      if (code === "KeyP" && !e.repeat) {
        inp.dolphinTriggerCount += 1;
      }
      if (code === "ArrowUp" || code === "KeyW") {
        if (!inp.up && simStateRef.current.phase === "popup_ready") {
          inp.popupTriggerCount += 1;
        }
        inp.up = true;
      }
      if (code === "ArrowDown" || code === "KeyS") inp.down = true;

      if (code === "Space") {
        if (!e.repeat && !inp.spaceDown) {
          inp.spaceDown = true;
          inp.spacePressCount += 1;
          inp.spacePressTimeMs = performance.now();
        }
      }

      if (code === "Enter" && !e.repeat) {
        inp.popupTriggerCount += 1;
      }

      if (code === "KeyR" && !e.repeat) {
        handleResetLineup();
      }

      if (code === "KeyC" && !e.repeat) {
        setCameraMode((prev) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(prev) + 1) % CAMERA_CYCLE.length]);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      const inp = inputRef.current;
      if (code === "ArrowLeft") inp.left = false;
      if (code === "ArrowRight") inp.right = false;
      if (code === "ArrowUp" || code === "KeyW") inp.up = false;
      if (code === "ArrowDown" || code === "KeyS") inp.down = false;
      if (code === "Space") {
        inp.spaceDown = false;
        inp.spaceReleaseTimeMs = performance.now();
      }
    };

    const onBlur = () => {
      const inp = inputRef.current;
      inp.left = false;
      inp.right = false;
      inp.up = false;
      inp.down = false;
      inp.spaceDown = false;
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [handleResetLineup, compScreen, labPanelsOpen, handleDropInReady, handleAdvanceFromSummary]);

  const simPaused = compScreen !== "playing" || labPanelsOpen;

  // Release any held keys the instant Lab Controls pauses gameplay
  useEffect(() => {
    if (simPaused) {
      const inp = inputRef.current;
      inp.left = false;
      inp.right = false;
      inp.up = false;
      inp.down = false;
      inp.spaceDown = false;
    }
  }, [simPaused]);

  return (
    <div className="app-shell">
      <div className="canvas-layer">
        <WebGPUErrorBoundary>
          <SurfScene
            swell={swell}
            bathy={bathy}
            board={board}
            surfer={surfer}
            cameraMode={cameraMode}
            catchDifficulty={catchDifficulty}
            graphicsQuality={graphicsQuality}
            gameMode={gameMode}
            compSharkUrgency={
              gameMode === "comp" && compScreen === "playing" && hudState.phase !== "riding"
                ? Math.max(0, Math.min(1, (9 - compPopUpTimeLeft) / 9))
                : 0
            }
            showBathyGrid={showBathyGrid}
            simPaused={simPaused}
            shapingMode={compScreen === "shaping"}
            shapingCameraPreset={shapingCameraPreset}
            shapingCameraResetNonce={shapingCameraResetNonce}
            shapingBoardFlipped={shapingBoardFlipped}
            shapingZoom={shapingZoom}
            onShapingZoomChange={setShapingZoom}
            simTimeRef={simTimeRef}
            simStateRef={simStateRef}
            inputRef={inputRef}
            onHudSync={setHudState}
          />
        </WebGPUErrorBoundary>
      </div>

      {compScreen === "shaping" && (
        <ShapingRoomOverlay
          board={board}
          setBoard={setBoard}
          customBoards={customBoards}
          activeCustomBoardId={activeCustomBoardId}
          onSaveCustomBoard={handleSaveCustomBoard}
          onSelectCustomBoard={handleSelectCustomBoard}
          onDeleteCustomBoard={handleDeleteCustomBoard}
          onClearActiveCustomBoard={() => setActiveCustomBoardId(null)}
          surfer={surfer}
          cameraPreset={shapingCameraPreset}
          setCameraPreset={handleSelectShapingCamera}
          flipped={shapingBoardFlipped}
          setFlipped={setShapingBoardFlipped}
          zoom={shapingZoom}
          setZoom={setShapingZoom}
          onBackToMenu={handleOpenMenu}
          onSurfThisBoard={handleStartFreeSurf}
        />
      )}

      {compScreen !== "menu" && compScreen !== "shaping" && compScreen !== "podium" && (
        <HudOverlay
          swell={swell}
          setSwell={setSwell}
          bathy={bathy}
          setBathy={setBathy}
          board={board}
          setBoard={setBoard}
          customBoards={customBoards}
          activeCustomBoardId={activeCustomBoardId}
          onSelectCustomBoard={handleSelectCustomBoard}
          onClearActiveCustomBoard={() => setActiveCustomBoardId(null)}
          surfer={surfer}
          setSurfer={setSurfer}
          cameraMode={cameraMode}
          setCameraMode={setCameraMode}
          catchDifficulty={catchDifficulty}
          setCatchDifficulty={setCatchDifficulty}
          graphicsQuality={graphicsQuality}
          setGraphicsQuality={setGraphicsQuality}
          showBathyGrid={showBathyGrid}
          setShowBathyGrid={setShowBathyGrid}
          hudState={hudState}
          simTimeRef={simTimeRef}
          simStateRef={simStateRef}
          onResetLineup={() => handleResetLineup()}
          onReleaseDolphins={() => {
            inputRef.current.dolphinTriggerCount += 1;
          }}
          onSelectSpotPreset={handleSelectSpotPreset}
          activeSpotId={activeSpotId}
          onOpenMenu={handleOpenMenu}
          onOpenShapingRoom={handleOpenShapingRoom}
          panelsOpen={labPanelsOpen}
          setPanelsOpen={setLabPanelsOpen}
        />
      )}

      {gameMode === "comp" && compScreen === "playing" && (
        <LiveHeatHud
          players={players}
          currentPlayerIdx={currentPlayerIdx}
          currentRound={currentRound}
          roundBreak={compTour[currentRound - 1] ?? null}
          liveRideScore={hudState.phase === "riding" ? hudState.rideScore : 0}
          popUpTimeLeft={compPopUpTimeLeft}
          isRiding={hudState.phase === "riding"}
        />
      )}

      <CompOverlays
        gameMode={gameMode}
        screen={compScreen}
        playerCount={playerCount}
        setPlayerCount={setPlayerCount}
        playerNames={playerNames}
        setPlayerName={setPlayerName}
        players={players}
        currentPlayerIdx={currentPlayerIdx}
        currentRound={currentRound}
        compTour={compTour}
        activeSpotId={activeSpotId}
        onSelectSpotPreset={handleSelectSpotPreset}
        lastWaveResult={lastWaveResult}
        swell={swell}
        setSwell={setSwell}
        bathy={bathy}
        setBathy={setBathy}
        board={board}
        customBoards={customBoards}
        activeCustomBoardId={activeCustomBoardId}
        onSelectBoardShape={handleSelectCompBoard}
        onSelectCustomBoard={handleSelectCustomBoard}
        catchDifficulty={catchDifficulty}
        setCatchDifficulty={setCatchDifficulty}
        graphicsQuality={graphicsQuality}
        setGraphicsQuality={setGraphicsQuality}
        onStartComp={handleStartComp}
        onStartFreeSurf={handleStartFreeSurf}
        onOpenShapingRoom={handleOpenShapingRoom}
        onDropInReady={handleDropInReady}
        onAdvanceFromSummary={handleAdvanceFromSummary}
        onRematch={handleRematch}
        onOpenMenu={handleOpenMenu}
      />
    </div>
  );
}
export default App;
