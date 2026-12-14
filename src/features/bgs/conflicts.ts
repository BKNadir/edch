// Conflict details already present in the journal and private squadron observations.
// No inferred daily results: the game reports only aggregate days won.

import type { BgsSystemRow } from "./analysis.js";

export interface ConflictRow {
  system: string;
  type: string;
  status: string;
  faction: string;
  opponent: string;
  ownDays: number;
  rivalDays: number;
  ownStake: string;
  rivalStake: string;
  observedAt?: string;
}

/** One row for each two-sided conflict involving the followed faction. */
export function conflictRows(rows: BgsSystemRow[], faction: string): ConflictRow[] {
  const name = faction.trim().toLowerCase();
  if (!name) return [];
  const result: ConflictRow[] = [];
  for (const row of rows) {
    for (const conflict of row.conflicts) {
      const own = conflict.sides.find((side) => side.name.trim().toLowerCase() === name);
      const rival = conflict.sides.find((side) => side.name.trim().toLowerCase() !== name && side.name.trim());
      if (!own || !rival) continue;
      result.push({
        system: row.system,
        type: conflict.type,
        status: conflict.status,
        faction: own.name,
        opponent: rival.name,
        ownDays: own.wonDays,
        rivalDays: rival.wonDays,
        ownStake: own.stake,
        rivalStake: rival.stake,
        observedAt: row.conflictAt,
      });
    }
  }
  return result;
}
