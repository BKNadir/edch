// The conflict panel uses only observed aggregate scores and stakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictRows } from "../dist/js/features/bgs/conflicts.js";

test("conflict rows: both sides, scores, stakes and the actual conflict observation date", () => {
  const at = "2026-11-18T00:00:00Z";
  const conflict = {
    type: "war",
    status: "active",
    sides: [
      { name: "Rival", wonDays: 1, stake: "Port B" },
      { name: "Alliance", wonDays: 3, stake: "Port A" },
    ],
  };
  const rows = [
    {
      system: "Alpha",
      dataAt: "2026-11-20T00:00:00Z",
      conflictAt: at,
      conflicts: [conflict, { ...conflict, sides: conflict.sides.slice(0, 1) }],
    },
  ];
  assert.deepEqual(conflictRows(rows, " alliance "), [
    {
      system: "Alpha",
      type: "war",
      status: "active",
      faction: "Alliance",
      opponent: "Rival",
      ownDays: 3,
      rivalDays: 1,
      ownStake: "Port A",
      rivalStake: "Port B",
      observedAt: at,
    },
  ]);
  assert.deepEqual(conflictRows(rows, "Other"), []);
  assert.deepEqual(conflictRows(rows, ""), []);
});
