import type { CompPlayer, WaveScoreBreakdown } from "./types";

export const WAVES_PER_PLAYER = 5;
export const COUNTED_WAVES = 3; // Best 3 of 5 count (lowest 2 dropped!)

export const PLAYER_COLORS = [
  "#38bdf8", // Sky cyan
  "#f43f5e", // Coral red
  "#34d399", // Emerald
  "#fbbf24", // Sunset gold
  "#a78bfa", // Violet
  "#fb923c", // Tangerine
];

export interface RideMetricsInput {
  rideDistanceM: number;
  rideTimeSec: number;
  maxSpeedMs: number;
  bottomTurns: number;
  topSnaps: number;
  powerCombos: number;
  cutbacks: number;
  floaters: number;
  airs?: number;
  pumps: number;
  barrelTimeSec: number;
  barrelTakeoff?: boolean;
  endReason: "completed" | "peeled" | "shoulder" | "wipeout" | "shark";
  customHighlight?: string;
}

/**
 * Direct, transparent WSL scoring: 20,000 game points = 10.0 / 10 (1.0 per 2,000 pts, so 10,000 pts = 5.0).
 */
export function evaluateWaveScore(
  input: RideMetricsInput,
  waveNumber = 1,
): WaveScoreBreakdown {
  if ((input.endReason === "wipeout" || input.endReason === "shark") && input.rideTimeSec < 0.6) {
    return {
      waveNumber,
      judgeScore: 0.0,
      totalPoints: 0,
      rideDistanceM: Math.round(input.rideDistanceM),
      rideTimeSec: Number(input.rideTimeSec.toFixed(1)),
      maxSpeedMs: Number(input.maxSpeedMs.toFixed(1)),
      bottomTurns: 0,
      topSnaps: 0,
      powerCombos: 0,
      cutbacks: 0,
      floaters: 0,
      airs: 0,
      pumps: 0,
      barrelTimeSec: 0,
      barrelTakeoff: false,
      endReason: input.endReason,
      lengthPts: 0,
      speedPts: 0,
      maneuverPts: 0,
      barrelPts: 0,
      highlight:
        input.customHighlight ??
        (input.endReason === "shark"
          ? "🦈 Time's up! A shark swam off with your board!"
          : "Wipeout on the drop — shake it off!"),
    };
  }

  // 1) Ride Length & Duration (capped at 1,800 pts so straight cruising alone stays ~1–2 / 10!)
  const lengthPts = Math.round(Math.min(1800, input.rideDistanceM * 11 + input.rideTimeSec * 24));

  // 2) Speed & Flow (rewards fast surfing > 4.8 m/s + active pumping, capped at 1,200 pts)
  const speedExcess = Math.max(0, input.maxSpeedMs - 4.8);
  const speedPts = Math.round(Math.min(1200, speedExcess * 195 + Math.min(8, input.pumps) * 85));

  // 3) Maneuvers & Variety (the primary way to earn 5,000 – 10,000+ points!)
  const airCount = input.airs ?? 0;
  const distinctTypes =
    (input.bottomTurns > 0 ? 1 : 0) +
    (input.topSnaps > 0 ? 1 : 0) +
    (input.cutbacks > 0 ? 1 : 0) +
    (input.floaters > 0 ? 1 : 0) +
    (airCount > 0 ? 1 : 0) +
    (input.barrelTimeSec >= 0.4 || input.barrelTakeoff ? 1 : 0);
  const varietyMult =
    distinctTypes >= 4 ? 1.28 : distinctTypes === 3 ? 1.18 : distinctTypes === 2 ? 1.08 : 1.0;

  const btCredit = Math.min(input.bottomTurns, 3) + Math.max(0, input.bottomTurns - 3) * 0.4;
  const snapCredit = Math.min(input.topSnaps, 3) + Math.max(0, input.topSnaps - 3) * 0.5;
  const cutCredit = Math.min(input.cutbacks, 3) + Math.max(0, input.cutbacks - 3) * 0.5;
  const airCredit = Math.min(airCount, 3) + Math.max(0, airCount - 3) * 0.45;

  const maneuverPts = Math.round(
    (btCredit * 420 +
      snapCredit * 920 +
      airCredit * 1450 +
      input.powerCombos * 620 +
      cutCredit * 850 +
      input.floaters * 720) *
      varietyMult,
  );

  // 4) Barrel / Tube Time (1,350 pts/sec inside tube) + High-Commitment Barrel Takeoff Bonus (+2,200 pts)!
  const barrelTakeoffBonus = input.barrelTakeoff ? 2200 : 0;
  const barrelPts = Math.round(input.barrelTimeSec * 1350 + barrelTakeoffBonus);

  // Clean finish bonus when exiting cleanly; 45% penalty if knocked off by lip or shark mid-ride!
  const finishBonus = input.endReason === "completed" && input.rideDistanceM > 25 ? 250 : 0;
  const rawTotal = Math.max(0, lengthPts + speedPts + maneuverPts + barrelPts + finishBonus);
  const totalPoints =
    input.endReason === "wipeout" || input.endReason === "shark"
      ? Math.round(rawTotal * 0.55)
      : rawTotal;

  // Exact 20,000-point = 10.0 judge scale (1.0 judge point per 2,000 pts -> 10,000 pts = 5.0)!
  const judgeScore = Math.min(10, Math.round((totalPoints / 2000) * 10) / 10);

  let highlight = "Trimmed down the line — link turns & snaps to score higher!";
  if (input.customHighlight) {
    highlight = input.customHighlight;
  } else if (input.endReason === "shark") {
    highlight = "🦈 A shark stole your board! Carve turns to shake it!";
  } else if (input.endReason === "wipeout") {
    highlight = "Knocked off by the barrel lip! Make the exit for full points!";
  } else if (judgeScore >= 9.5) {
    highlight = "PERFECT-RANGE RIDE! Legendary tube & power surfing!";
  } else if (input.barrelTakeoff && input.barrelTimeSec >= 0.8) {
    highlight = `INSANE BARREL TAKEOFF + ${input.barrelTimeSec.toFixed(1)}s deep tube!`;
  } else if (input.barrelTakeoff) {
    highlight = `HIGH-COMMITMENT BARREL TAKEOFF! (+2,200 bonus)`;
  } else if (airCount > 0 && input.barrelTimeSec >= 0.6) {
    highlight = `INSANE BARREL + ${airCount} HUGE LIP AIR${airCount > 1 ? "S" : ""}!`;
  } else if (airCount > 0) {
    highlight = `STOMPED ${airCount} MASSIVE LIP AIR${airCount > 1 ? "S" : ""} OFF THE TOP!`;
  } else if (input.barrelTimeSec >= 1.2 && input.topSnaps > 0) {
    highlight = `Deep ${input.barrelTimeSec.toFixed(1)}s barrel + lip snap combo!`;
  } else if (input.barrelTimeSec >= 0.8) {
    highlight = `Shacked for ${input.barrelTimeSec.toFixed(1)}s in the barrel!`;
  } else if (input.powerCombos > 0) {
    highlight = `Power Bottom Turn → Top Snap combo!`;
  } else if (input.cutbacks > 0 && input.topSnaps > 0) {
    highlight = `Rail-to-rail cutback & snap flow!`;
  } else if (input.cutbacks > 0) {
    highlight = `Carved ${input.cutbacks} smooth cutback${input.cutbacks > 1 ? "s" : ""} back to the pocket!`;
  } else if (input.topSnaps > 0) {
    highlight = `Cracked ${input.topSnaps} crisp snap${input.topSnaps > 1 ? "s" : ""} off the lip!`;
  } else if (input.bottomTurns > 0) {
    highlight = `Deep rail bottom turn drive (${Math.round(input.rideDistanceM)}m ride)!`;
  } else if (input.rideDistanceM >= 50) {
    highlight = `Long ${Math.round(input.rideDistanceM)}m trim — add bottom turns & snaps to climb!`;
  }

  return {
    waveNumber,
    judgeScore,
    totalPoints,
    rideDistanceM: Math.round(input.rideDistanceM),
    rideTimeSec: Number(input.rideTimeSec.toFixed(1)),
    maxSpeedMs: Number(input.maxSpeedMs.toFixed(1)),
    bottomTurns: input.bottomTurns,
    topSnaps: input.topSnaps,
    powerCombos: input.powerCombos,
    cutbacks: input.cutbacks,
    floaters: input.floaters,
    airs: airCount,
    pumps: input.pumps,
    barrelTimeSec: Number(input.barrelTimeSec.toFixed(1)),
    barrelTakeoff: Boolean(input.barrelTakeoff),
    endReason: input.endReason,
    lengthPts,
    speedPts,
    maneuverPts,
    barrelPts,
    highlight,
  };
}

/**
 * Returns the indices (into `player.waves`) of the top COUNTED_WAVES (best 3 of 5)
 * so the 2 lowest waves are dropped cleanly for heat totals and highlighted in the UI.
 */
export function getCountedWaveIndices(player: CompPlayer): Set<number> {
  const indexed = player.waves.map((w, idx) => ({ idx, pts: w.totalPoints, judge: w.judgeScore }));
  indexed.sort((a, b) => b.pts - a.pts || b.judge - a.judge || a.idx - b.idx);
  return new Set(indexed.slice(0, COUNTED_WAVES).map((x) => x.idx));
}

export function getCountedWaves(player: CompPlayer): WaveScoreBreakdown[] {
  const keep = getCountedWaveIndices(player);
  return player.waves.filter((_, idx) => keep.has(idx));
}

export function getPlayerTotalPoints(player: CompPlayer): number {
  return getCountedWaves(player).reduce((sum, w) => sum + w.totalPoints, 0);
}

export function getPlayerTotalJudge(player: CompPlayer): number {
  return Math.round(getCountedWaves(player).reduce((sum, w) => sum + w.judgeScore, 0) * 10) / 10;
}

export function getPlayerBestWave(player: CompPlayer): number {
  if (player.waves.length === 0) return 0;
  return Math.max(...player.waves.map((w) => w.judgeScore));
}

export function getSortedStandings(players: CompPlayer[]): CompPlayer[] {
  return [...players].sort((a, b) => {
    const ptDiff = getPlayerTotalPoints(b) - getPlayerTotalPoints(a);
    if (ptDiff !== 0) return ptDiff;
    return getPlayerBestWave(b) - getPlayerBestWave(a);
  });
}
