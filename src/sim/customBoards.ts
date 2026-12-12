import type { BoardConfig } from "./types";
import { resolveBoardConfig } from "./surfPhysics";

export interface SavedCustomBoard {
  id: string;
  name: string;
  board: BoardConfig;
  savedAt: number;
}

const STORAGE_KEY = "swell-lab-custom-boards-v1";

export function loadCustomBoards(): SavedCustomBoard[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === "string" && typeof item.name === "string" && item.board)
      .map((item) => ({
        id: item.id,
        name: item.name.trim() || "Custom Board",
        board: resolveBoardConfig(item.board as BoardConfig),
        savedAt: typeof item.savedAt === "number" ? item.savedAt : Date.now(),
      }));
  } catch {
    return [];
  }
}

function persistCustomBoards(list: SavedCustomBoard[]): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage quota / private-mode errors gracefully
  }
}

export function saveCustomBoard(
  existing: SavedCustomBoard[],
  rawName: string,
  board: BoardConfig,
): { list: SavedCustomBoard[]; saved: SavedCustomBoard } {
  const cleanName = rawName.trim() || `Custom ${board.lengthFt.toFixed(1)}'`;
  const normalizedBoard = resolveBoardConfig(board);

  // If a custom board with the same name already exists, update it in place
  const matchIdx = existing.findIndex(
    (b) => b.name.toLowerCase() === cleanName.toLowerCase(),
  );

  if (matchIdx >= 0) {
    const updated: SavedCustomBoard = {
      ...existing[matchIdx],
      name: cleanName,
      board: { ...normalizedBoard },
      savedAt: Date.now(),
    };
    const list = existing.map((item, idx) => (idx === matchIdx ? updated : item));
    persistCustomBoards(list);
    return { list, saved: updated };
  }

  const created: SavedCustomBoard = {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    board: { ...normalizedBoard },
    savedAt: Date.now(),
  };
  const list = [created, ...existing];
  persistCustomBoards(list);
  return { list, saved: created };
}

export function deleteCustomBoard(
  existing: SavedCustomBoard[],
  id: string,
): SavedCustomBoard[] {
  const list = existing.filter((b) => b.id !== id);
  persistCustomBoards(list);
  return list;
}
