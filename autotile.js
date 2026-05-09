// ============================================================
// autotile.js — autotile resolution for road, sidewalk, grass-road
// ============================================================
//
// For roads: each tile depicts a specific WNES exit configuration.
// Direction encoding (bitmask):
//   W = 0b1000 = 8  (gx-1)
//   N = 0b0100 = 4  (gy-1)
//   E = 0b0010 = 2  (gx+1)
//   S = 0b0001 = 1  (gy+1)
//
// The Road tile mapping (verified empirically by dash positions):
//   Tile1 → WNES (cross, mask 15)
//   Tile2 → WNS  (T no E, mask 13)
//   Tile3 → WES  (T no N, mask 11)
//   Tile4 → WN   (L, mask 12)
//   Tile5 → WS   (L, mask 9)
//   Tile6 → ES   (L, mask 3)
//   Tile7 → NS   (straight, mask 5)
//   Tile8 → W    (dead-end, mask 8)
//   Tile9 → S    (dead-end, mask 1)
//
// MISSING: NE (mask 6), WE (mask 10), NES (mask 7), WNE (mask 14),
//          N (mask 4), E (mask 2), 0 (no exits, mask 0)
// We provide best-fit fallbacks for these.

const ROAD_AUTOTILE = {
  // exact matches (mask -> tile)
  15: 'Road_Tile1',  // WNES
  13: 'Road_Tile2',  // WNS
  11: 'Road_Tile3',  // WES
  12: 'Road_Tile4',  // WN
   9: 'Road_Tile5',  // WS
   3: 'Road_Tile6',  // ES
   5: 'Road_Tile7',  // NS
   8: 'Road_Tile8',  // W
   1: 'Road_Tile9',  // S

  // Fallbacks for missing configs:
   6: 'Road_Tile1',  // NE → fallback to 4-way (extra stubs look ok)
  10: 'Road_Tile1',  // WE (gx-axis straight) → fallback to 4-way; better than nothing
   7: 'Road_Tile3',  // NES → use WES T-junction (closest 3-way)
  14: 'Road_Tile2',  // WNE → use WNS T-junction (closest 3-way)
   4: 'Road_Tile7',  // N alone → use NS straight (extra S stub)
   2: 'Road_Tile7',  // E alone → use NS straight (rough fallback)
   0: 'Road_Tile1',  // isolated road tile → use cross
};

// Compute the WNES mask for a road cell given a function that tells us if
// a cell at (gx, gy) is a road.
function roadMaskAt(gx, gy, isRoad) {
  let mask = 0;
  if (isRoad(gx - 1, gy)) mask |= 8;  // W
  if (isRoad(gx, gy - 1)) mask |= 4;  // N
  if (isRoad(gx + 1, gy)) mask |= 2;  // E
  if (isRoad(gx, gy + 1)) mask |= 1;  // S
  return mask;
}

function pickRoadTile(mask) {
  return ROAD_AUTOTILE[mask] || 'Road_Tile1';
}

// ------------------------------------------------------------
// Sidewalk tiling.
// Sidewalk tiles are NOT a traditional autotile set — they are
// pre-arranged sidewalk-square patterns within a single 512×512 cell.
// We use a simplified approach: pick by intent rather than neighbor mask.
//
// Tile1, 2, 3: single sidewalk square in a corner
// Tile4: 1x2 strip (long axis along NE-SW direction = gy-axis)
// Tile5: 1x2 strip (long axis along NW-SE direction = gx-axis)
// Tile6: L-bend (configuration TBD)
// Tile7: L-bend (configuration TBD)
// Tile8: L-bend (configuration TBD)
// Tile9: 2x2 plaza (full coverage)
//
// For now, we'll use Tile9 for "sidewalk in this whole cell" and skip the
// more sophisticated patterns.
// ------------------------------------------------------------

function pickSidewalkTile(mask) {
  // For initial impl: always use full 2x2 plaza. Refine later.
  return 'Sidewalk_Tile9';
}

// ------------------------------------------------------------
// GrassRoad tiling — for soft dirt paths through grass.
// Deferred for now; we won't use these in initial procgen.
// ------------------------------------------------------------

// Export
window.AutoTile = {
  roadMaskAt,
  pickRoadTile,
  pickSidewalkTile,
  ROAD_AUTOTILE,
};
