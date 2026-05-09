// ============================================================
// procgen.js — Procedural map generation
// ============================================================
//
// Pipeline:
//   1. Define urbanism field (0..1 per cell, peak at urban core)
//   2. Lay road network (grid in core, sparse branches in suburbs)
//   3. Derive sidewalks (along urban roads)
//   4. Compute plots (cells adjacent to road, not road themselves)
//   5. Place unique civic buildings (anchored in plausible zones)
//   6. Fill remaining plots with generic buildings
//   7. Scatter decorations (trees in grass, bushes on plot edges)
//   8. Place entities (vehicles on roads, NPCs on sidewalks)
//
// The generator returns a "world" object with everything the renderer needs:
//   {
//     N: 30,                           // grid size
//     terrain: 2D array of cell types  // 'grass', 'road', 'sidewalk', 'plot'
//     placements: array of placements  // for the renderer
//     targets: map of target_id -> { gx, gy, kind, ... }  // for click/find
//   }
// ============================================================

// ---------- RNG ----------
// Seeded random for reproducibility during dev.
function makeRNG(seed) {
  let s = seed >>> 0;
  return function rand() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------- ASSET POOLS ----------
// Categorized lists of asset IDs.
const ASSETS_BY_CATEGORY = {
  apartments: [
    'Appartment_Blue_2x2_Level2', 'Appartment_Blue_2x2_Level3',
    'Appartment_Green_1x1_Level3', 'Appartment_Green_2x2_Level1',
    'Appartment_Grey_1x1_Level1', 'Appartment_Grey_1x1_Level2', 'Appartment_Grey_1x1_Level3',
    'Appartment_Grey_1x2_Level2', 'Appartment_Grey_1x2_Level3',
    'Appartment_Grey_2x2_Level2', 'Appartment_Grey_2x2_Level3',
    'Appartment_Red_1x2_Level2', 'Appartment_Red_2x2_Level1',
    'Appartment_Red_2x2_Level2', 'Appartment_Red_2x2_Level3',
    'Appartment_Yellow_2x2_Level1', 'Appartment_Yellow_2x2_Level2',
  ],
  houses: ['House_Type1', 'House_Type3', 'House_Type4', 'House_Type5'],
  cars_front: [
    'CarType1_Blue_Front', 'CarType1_Silver_Front', 'CarType1_Taxi_Front',
  ],
  cars_back: [
    'CarType1_Blue_Back', 'CarType1_Silver_Back', 'CarType1_Taxi_Back',
  ],
  // NPCs come as 8 character "bases", each with 5 direction frames (dir0..dir4).
  // Pick a base + a direction at placement time.
  npc_bases_civilian: [
    'NpcReadymade_Character1', 'NpcReadymade_Character3', 'NpcReadymade_Character13',
  ],
  decorations_grass: ['Tree1', 'Bushes3', 'Bushes11', 'Weeds10'],
};

// Pick a random direction frame for an NPC base.
function npcSprite(baseId, rand) {
  const dir = Math.floor(rand() * 5); // 0..4
  return `${baseId}_dir${dir}`;
}

// Apartment dimensions parsed from filenames like "Appartment_Grey_2x2_Level3"
function parseFootprint(assetId) {
  const m = assetId.match(/_(\d)x(\d)_/);
  if (!m) return { w: 1, h: 1 };
  return { w: parseInt(m[1], 10), h: parseInt(m[2], 10) };
}

// Building variants for a given footprint
function apartmentsByFootprint(w, h) {
  return ASSETS_BY_CATEGORY.apartments.filter(id => {
    const f = parseFootprint(id);
    return f.w === w && f.h === h;
  });
}

// ---------- UNIQUES ----------
// Each unique is { id, asset, footprint, target_id, prefers_urbanism }
// prefers_urbanism: a value in [0,1]; placement scores best when cell's
// urbanism is close to this.
const UNIQUES_BUILDINGS = [
  { id: 'hospital',     asset: 'Doctor_EmergencyRoom',         footprint: [2, 2], prefers: 0.5, mustHaveRoadFront: true },
  { id: 'school',       asset: 'Education_School',             footprint: [2, 2], prefers: 0.4, mustHaveRoadFront: true },
  { id: 'fire_station', asset: 'Emergency_FireStation',        footprint: [2, 2], prefers: 0.6, mustHaveRoadFront: true },
  { id: 'police_station', asset: 'Emergency_PoliceStation',    footprint: [1, 1], prefers: 0.7, mustHaveRoadFront: true },
  { id: 'market',       asset: 'Groceries_Market',             footprint: [2, 2], prefers: 0.5, mustHaveRoadFront: true },
  { id: 'cinema',       asset: 'Leasure_Cinema',               footprint: [1, 1], prefers: 0.8, mustHaveRoadFront: true },
  { id: 'museum',       asset: 'Leasure_Museum',               footprint: [2, 2], prefers: 0.6, mustHaveRoadFront: true },
  { id: 'stadium_baseball', asset: 'Stadium_Baseball',         footprint: [2, 2], prefers: 0.3, mustHaveRoadFront: true },
  { id: 'stadium_soccer',   asset: 'Stadium_FootballSocker',   footprint: [2, 2], prefers: 0.3, mustHaveRoadFront: true },
  { id: 'dentist',      asset: 'Workplace_Dentist_TwoFloors',  footprint: [1, 1], prefers: 0.7, mustHaveRoadFront: true },
  { id: 'shop_clothing', asset: 'Shop_Clothing_TwoFloors',     footprint: [1, 1], prefers: 0.85, mustHaveRoadFront: true },
  { id: 'shop_pets',    asset: 'Shop_Pets_TwoFloors',          footprint: [1, 1], prefers: 0.7, mustHaveRoadFront: true },
  { id: 'shop_pharmacy', asset: 'Shop_Pharmacy_OneFloorRoofed', footprint: [1, 1], prefers: 0.6, mustHaveRoadFront: true },
  { id: 'shop_tools',   asset: 'Shop_Tools_TwoFloorsRoofed',   footprint: [1, 1], prefers: 0.55, mustHaveRoadFront: true },
  { id: 'restaurant_burger', asset: 'Restaurant_Burger',       footprint: [1, 1], prefers: 0.8, mustHaveRoadFront: true },
  { id: 'restaurant_cake',   asset: 'Restaurant_Cake',         footprint: [1, 1], prefers: 0.75, mustHaveRoadFront: true },
  { id: 'restaurant_pizza',  asset: 'Restaurant_Pizza',        footprint: [1, 1], prefers: 0.8, mustHaveRoadFront: true },
  { id: 'restaurant_sushi',  asset: 'Restaurant_Sushi',        footprint: [1, 1], prefers: 0.85, mustHaveRoadFront: true },
];

const UNIQUES_VEHICLES = [
  { id: 'ambulance',    asset: 'CarType2_Ambulance_Front',    facing: 'front', near: 'hospital' },
  { id: 'police_car',   asset: 'CarType1_Police_Back',        facing: 'back',  near: 'police_station' },
  { id: 'fire_truck',   asset: 'Truck_Fire_Back',             facing: 'back',  near: 'fire_station' },
  { id: 'mail_truck',   asset: 'Truck_Mail_Front',            facing: 'front', near: null },
  { id: 'garbage_truck', asset: 'Truck_Garbage_Front',        facing: 'front', near: null },
  { id: 'bus',          asset: 'Bus_Yellow_Front',            facing: 'front', near: 'school' },
];

const UNIQUES_NPCS = [
  { id: 'doctor',    asset: 'NpcReadymade_Doctor',    near: 'hospital' },
  { id: 'fireman',   asset: 'NpcReadymade_Fireman',   near: 'fire_station' },
  { id: 'mailman',   asset: 'NpcReadymade_Mailman',   near: null },
  { id: 'sports_player', asset: 'NpcReadymade_SportsPlayer2', near: 'stadium_soccer' },
  { id: 'alien',     asset: 'NpcReadymade_Alien',     near: null }, // anywhere — easter egg
];

// ---------- LAYERS ----------
const LAYER_BASE = 0;
const LAYER_OVERLAY = 1;
const LAYER_OBJECT = 2;

// ---------- MAIN GENERATOR ----------
function generateWorld(seed = Date.now() & 0xffffffff) {
  const rand = makeRNG(seed);
  const N = 30;
  const world = {
    N,
    seed,
    placements: [],
    targets: {},
    // 2D grids:
    urbanism: makeGrid(N, 0),
    terrain: makeGrid(N, 'grass'),    // 'grass' | 'road' | 'sidewalk'
    occupied: makeGrid(N, false),     // true if a building covers this cell
  };

  // 1. Urbanism field
  computeUrbanism(world, rand);

  // 2. Road network
  layRoads(world, rand);

  // 3. Sidewalks
  laySidewalks(world);

  // 4. Place unique buildings
  placeUniques(world, rand);

  // 5. Fill remaining plots with generic buildings
  fillGenericBuildings(world, rand);

  // 6. Scatter decorations
  scatterDecorations(world, rand);

  // 7. Place entities (vehicles + NPCs)
  placeEntities(world, rand);

  // 8. Compose final placements list with proper layers and tiles
  composePlacements(world);

  return world;
}

function makeGrid(N, fill) {
  const g = new Array(N);
  for (let y = 0; y < N; y++) {
    g[y] = new Array(N).fill(fill);
  }
  return g;
}

function inBounds(world, gx, gy) {
  return gx >= 0 && gy >= 0 && gx < world.N && gy < world.N;
}

// ============================================================
// 1. URBANISM FIELD
// ============================================================
// Single Gaussian-ish bump centered slightly off-center.
// urbanism in [0, 1]: 1 at the center, falls off with distance.
function computeUrbanism(world, rand) {
  const N = world.N;
  // Pick a center somewhere in the middle 60% of the map
  const cx = N * (0.4 + rand() * 0.2);
  const cy = N * (0.4 + rand() * 0.2);
  // "radius" — distance at which urbanism falls to ~0.4
  const r = N * 0.25;
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const d = Math.hypot(gx - cx, gy - cy);
      // Gaussian: e^(-(d/r)^2)
      const u = Math.exp(-((d / r) ** 2));
      world.urbanism[gy][gx] = u;
    }
  }
  world.urbanCenter = { gx: Math.round(cx), gy: Math.round(cy) };
}

// ============================================================
// 2. ROAD NETWORK
// ============================================================
// Strategy:
//   - In the urban core, lay an east-west and north-south grid every 4-5 cells.
//   - At the urban edge, taper off — fewer roads, only a few branches reach into the suburbs.
//   - Add 1-2 "main avenues" that span the whole map for connectivity.
function layRoads(world, rand) {
  const N = world.N;

  // Choose road grid spacing
  const spacing = 4 + Math.floor(rand() * 2); // 4 or 5

  // Anchor the grid such that the urban center is near a road intersection
  const offsetX = ((world.urbanCenter.gx % spacing) + spacing) % spacing;
  const offsetY = ((world.urbanCenter.gy % spacing) + spacing) % spacing;

  // Lay horizontal roads (constant gy)
  for (let gy = offsetY; gy < N; gy += spacing) {
    layRoadStrip(world, 0, gy, N - 1, gy, rand);
  }
  // Lay vertical roads (constant gx)
  for (let gx = offsetX; gx < N; gx += spacing) {
    layRoadStrip(world, gx, 0, gx, N - 1, rand);
  }

  // Prune road spurs: any road cell with only one road neighbor (a dead-end)
  // that's also far from the urban core gets removed iteratively, until either
  // it serves a building plot or the spur is fully eaten back to the trunk.
  // We do a few passes.
  pruneRoadSpurs(world);
}

function pruneRoadSpurs(world) {
  const N = world.N;
  let changed = true;
  let safety = 200;
  while (changed && safety-- > 0) {
    changed = false;
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        if (world.terrain[gy][gx] !== 'road') continue;
        // Don't prune if this cell is in the urban core
        if (world.urbanism[gy][gx] > 0.4) continue;
        // Count road neighbors
        let count = 0;
        for (const [nx, ny] of [[gx-1,gy],[gx+1,gy],[gx,gy-1],[gx,gy+1]]) {
          if (inBounds(world, nx, ny) && world.terrain[ny][nx] === 'road') count++;
        }
        // Dead-end (only 1 road neighbor) → prune
        if (count <= 1) {
          world.terrain[gy][gx] = 'grass';
          changed = true;
        }
      }
    }
  }
}

// Lay a road segment from (x1,y1) to (x2,y2) inclusive.
// Strategy: walk the entire strip, but only lay road in cells where urbanism
// suggests one should exist. The road can have gaps, but for cleaner results
// we identify the "urban span" of the strip and lay road there contiguously,
// optionally extending into rural with diminishing probability for branch
// roads connecting suburbs to the city.
function layRoadStrip(world, x1, y1, x2, y2, rand) {
  const N = world.N;
  const dx = Math.sign(x2 - x1);
  const dy = Math.sign(y2 - y1);

  // Walk the strip and collect cells with their urbanism
  const cells = [];
  let gx = x1, gy = y1;
  while (inBounds(world, gx, gy)) {
    cells.push({ gx, gy, u: world.urbanism[gy][gx] });
    if (gx === x2 && gy === y2) break;
    gx += dx; gy += dy;
  }
  if (cells.length === 0) return;

  // Find the contiguous central range where urbanism > 0.25.
  // If none exists, this strip is entirely rural — possibly skip or only
  // lay a small probability of road.
  let firstUrban = -1, lastUrban = -1;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i].u > 0.25) {
      if (firstUrban === -1) firstUrban = i;
      lastUrban = i;
    }
  }

  if (firstUrban === -1) {
    // Entirely rural: don't lay this strip (it's all suburbs/wilderness)
    return;
  }

  // Lay road from firstUrban to lastUrban (the urban portion)
  for (let i = firstUrban; i <= lastUrban; i++) {
    const c = cells[i];
    world.terrain[c.gy][c.gx] = 'road';
  }

  // Extend into rural at both ends with diminishing probability
  // (this creates suburb access roads that taper off)
  for (let i = firstUrban - 1; i >= 0; i--) {
    const c = cells[i];
    const dist = firstUrban - i;
    // probability decays with distance from urban end
    const p = Math.max(0, 0.7 - dist * 0.15);
    if (rand() < p) {
      world.terrain[c.gy][c.gx] = 'road';
    } else {
      break; // stop extending once we fail
    }
  }
  for (let i = lastUrban + 1; i < cells.length; i++) {
    const c = cells[i];
    const dist = i - lastUrban;
    const p = Math.max(0, 0.7 - dist * 0.15);
    if (rand() < p) {
      world.terrain[c.gy][c.gx] = 'road';
    } else {
      break;
    }
  }
}

// ============================================================
// 3. SIDEWALKS
// ============================================================
// Sidewalks appear adjacent to roads in urban areas. We tag any non-road
// cell that has a road neighbor AND has urbanism > 0.4 as 'sidewalk'.
function laySidewalks(world) {
  const N = world.N;
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      if (world.terrain[gy][gx] !== 'grass') continue;
      if (world.urbanism[gy][gx] < 0.4) continue;
      // Check 4 neighbors for road
      const hasRoadNeighbor =
        (inBounds(world, gx - 1, gy) && world.terrain[gy][gx - 1] === 'road') ||
        (inBounds(world, gx + 1, gy) && world.terrain[gy][gx + 1] === 'road') ||
        (inBounds(world, gx, gy - 1) && world.terrain[gy - 1][gx] === 'road') ||
        (inBounds(world, gx, gy + 1) && world.terrain[gy + 1][gx] === 'road');
      if (hasRoadNeighbor) {
        world.terrain[gy][gx] = 'sidewalk';
      }
    }
  }
}

// ============================================================
// 4. UNIQUE BUILDING PLACEMENT
// ============================================================
// For each unique:
//   - find candidate cells with the right footprint that are buildable
//     (grass or sidewalk that we'd convert to plot, and adjacent to road)
//   - score by closeness to its preferred urbanism, plus randomness
//   - pick the best, mark the cells occupied
//
// Footprint anchor convention: (gx, gy) is the SOUTHERNMOST cell of a w×h
// footprint (largest gx+gy). Cells covered: (gx-w+1..gx, gy-h+1..gy).
function placeUniques(world, rand) {
  const N = world.N;
  // Shuffle a copy so different seeds get different priorities for tie-breaks
  const list = [...UNIQUES_BUILDINGS];
  shuffle(list, rand);
  // Sort by footprint area descending, so big ones get first pick
  list.sort((a, b) => b.footprint[0] * b.footprint[1] - a.footprint[0] * a.footprint[1]);

  for (const u of list) {
    const placed = tryPlaceBuilding(world, u, rand);
    if (placed) {
      world.targets[u.id] = {
        kind: 'building',
        target_id: u.id,
        gx: placed.gx, gy: placed.gy,
        w: u.footprint[0], h: u.footprint[1],
        asset: u.asset,
        unique: true,
      };
    } else {
      console.warn(`Could not place unique building: ${u.id}`);
    }
  }
}

function tryPlaceBuilding(world, u, rand) {
  const N = world.N;
  const [w, h] = u.footprint;
  const candidates = [];

  for (let gy = h - 1; gy < N; gy++) {
    for (let gx = w - 1; gx < N; gx++) {
      if (!isFootprintFree(world, gx, gy, w, h)) continue;
      if (u.mustHaveRoadFront && !hasAccessAdjacentToFootprint(world, gx, gy, w, h)) continue;
      // Score
      const u_at = world.urbanism[gy][gx];
      const score = -Math.abs(u_at - u.prefers) + rand() * 0.05;
      candidates.push({ gx, gy, score });
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  // Take top of pile
  const pick = candidates[0];
  // Mark cells occupied
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      world.occupied[pick.gy - dy][pick.gx - dx] = true;
    }
  }
  return pick;
}

function isFootprintFree(world, gx, gy, w, h) {
  // gx, gy is the south corner; cells are (gx-w+1..gx, gy-h+1..gy)
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const x = gx - dx, y = gy - dy;
      if (!inBounds(world, x, y)) return false;
      if (world.occupied[y][x]) return false;
      if (world.terrain[y][x] !== 'grass') return false;  // no building on roads or sidewalks
    }
  }
  return true;
}

// A cell is "buildable plot" if it's grass with at least one road or
// sidewalk neighbor (so the building has access from a path).
function hasAccessAdjacentToFootprint(world, gx, gy, w, h) {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const x = gx - dx, y = gy - dy;
      const neighbors = [[x-1, y], [x+1, y], [x, y-1], [x, y+1]];
      for (const [nx, ny] of neighbors) {
        if (!inBounds(world, nx, ny)) continue;
        const t = world.terrain[ny][nx];
        if (t === 'road' || t === 'sidewalk') return true;
      }
    }
  }
  return false;
}

// ============================================================
// 5. GENERIC BUILDING FILL
// ============================================================
// Every remaining buildable cell becomes a candidate for an apartment (urban)
// or house (rural). Density tapers — not every plot gets a building, leaving
// gaps for parks and breathing room.
function fillGenericBuildings(world, rand) {
  const N = world.N;
  let counter = 0;

  const cells = [];
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      cells.push([gx, gy]);
    }
  }
  shuffle(cells, rand);

  for (const [gx, gy] of cells) {
    if (world.occupied[gy][gx]) continue;
    if (world.terrain[gy][gx] !== 'grass') continue;
    if (!hasAccessAdjacentToFootprint(world, gx, gy, 1, 1)) continue;

    const u = world.urbanism[gy][gx];

    // Density: probability of building this cell
    // Urban core (u > 0.7): ~85% — dense but with occasional gaps
    // Mid-density (u 0.3..0.7): ~70%
    // Suburb (u < 0.3): ~50% — leave half the plots empty for spacing
    const density = u > 0.7 ? 0.85 : (u > 0.3 ? 0.70 : 0.50);
    if (rand() > density) continue;

    if (u > 0.5) {
      // Apartment: prefer larger footprints in dense urban
      const sizes = u > 0.7 ? [[2, 2], [1, 2], [1, 1]] : [[1, 2], [1, 1]];
      let placed = false;
      for (const [w, h] of sizes) {
        if (isFootprintFree(world, gx, gy, w, h)) {
          const variants = apartmentsByFootprint(w, h);
          if (variants.length === 0) continue;
          const asset = variants[Math.floor(rand() * variants.length)];
          for (let dy = 0; dy < h; dy++) {
            for (let dx = 0; dx < w; dx++) {
              world.occupied[gy - dy][gx - dx] = true;
            }
          }
          const tid = `apt_${counter++}`;
          world.targets[tid] = {
            kind: 'building', target_id: tid,
            gx, gy, w, h, asset,
            unique: false, type: 'apartment',
          };
          placed = true;
          break;
        }
      }
    } else {
      // House (1x1)
      if (isFootprintFree(world, gx, gy, 1, 1)) {
        const houses = ASSETS_BY_CATEGORY.houses;
        const asset = houses[Math.floor(rand() * houses.length)];
        world.occupied[gy][gx] = true;
        const tid = `house_${counter++}`;
        world.targets[tid] = {
          kind: 'building', target_id: tid,
          gx, gy, w: 1, h: 1, asset,
          unique: false, type: 'house',
        };
      }
    }
  }
}

// ============================================================
// 6. DECORATIONS (trees, bushes, weeds)
// ============================================================
// Scatter on grass cells that aren't occupied. Density biased toward rural.
function scatterDecorations(world, rand) {
  const N = world.N;
  let counter = 0;
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      if (world.occupied[gy][gx]) continue;
      if (world.terrain[gy][gx] !== 'grass') continue;
      const u = world.urbanism[gy][gx];
      // density: rural areas get lots of trees/bushes; urban gets few
      const density = 0.18 * (1 - u) + 0.02; // 0.02 in core, 0.20 in fringe
      if (rand() < density) {
        const opts = ASSETS_BY_CATEGORY.decorations_grass;
        const asset = opts[Math.floor(rand() * opts.length)];
        const tid = `${asset.toLowerCase()}_${counter++}`;
        world.targets[tid] = {
          kind: 'entity', target_id: tid,
          gx, gy, asset,
          unique: false, type: 'decoration',
        };
      }
    }
  }
}

// ============================================================
// 7. ENTITIES (vehicles, NPCs)
// ============================================================
function placeEntities(world, rand) {
  const N = world.N;
  let counter = 0;

  // -------- Unique vehicles --------
  for (const v of UNIQUES_VEHICLES) {
    const cell = findRoadCellForVehicle(world, v, rand);
    if (cell) {
      world.targets[v.id] = {
        kind: 'entity', target_id: v.id,
        gx: cell.gx, gy: cell.gy,
        asset: v.asset, unique: true, type: 'vehicle',
      };
    } else {
      console.warn(`Could not place unique vehicle: ${v.id}`);
    }
  }

  // -------- Generic civilian cars --------
  // Place roughly 1 car per 25 road cells, varying by urbanism
  const roadCells = [];
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      if (world.terrain[gy][gx] === 'road') roadCells.push([gx, gy]);
    }
  }
  shuffle(roadCells, rand);
  // Mark occupied by other unique vehicles already
  const usedRoadCells = new Set();
  for (const k in world.targets) {
    const t = world.targets[k];
    if (t.kind === 'entity' && t.type === 'vehicle') {
      usedRoadCells.add(`${t.gx},${t.gy}`);
    }
  }

  const targetCars = Math.floor(roadCells.length * 0.06); // ~6% of road cells get a car
  let placed = 0;
  for (const [gx, gy] of roadCells) {
    if (placed >= targetCars) break;
    const k = `${gx},${gy}`;
    if (usedRoadCells.has(k)) continue;
    // Skip cells right next to a unique vehicle (don't crowd)
    let tooClose = false;
    for (const used of usedRoadCells) {
      const [ux, uy] = used.split(',').map(Number);
      if (Math.abs(ux - gx) + Math.abs(uy - gy) < 2) { tooClose = true; break; }
    }
    if (tooClose) continue;

    const facing = rand() < 0.5 ? 'front' : 'back';
    const pool = facing === 'front' ? ASSETS_BY_CATEGORY.cars_front : ASSETS_BY_CATEGORY.cars_back;
    const asset = pool[Math.floor(rand() * pool.length)];
    const tid = `car_${counter++}`;
    world.targets[tid] = {
      kind: 'entity', target_id: tid,
      gx, gy, asset, unique: false, type: 'vehicle',
    };
    usedRoadCells.add(k);
    placed++;
  }

  // -------- Unique NPCs --------
  for (const npc of UNIQUES_NPCS) {
    const cell = findSidewalkCellForNPC(world, npc, rand);
    if (cell) {
      const dir = Math.floor(rand() * 5);
      const asset = `${npc.asset}_dir${dir}`;
      world.targets[npc.id] = {
        kind: 'entity', target_id: npc.id,
        gx: cell.gx, gy: cell.gy,
        asset, unique: true, type: 'npc',
      };
    } else {
      console.warn(`Could not place unique NPC: ${npc.id}`);
    }
  }

  // -------- Generic civilian NPCs --------
  const sidewalkCells = [];
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      if (world.terrain[gy][gx] === 'sidewalk') sidewalkCells.push([gx, gy]);
    }
  }
  shuffle(sidewalkCells, rand);
  const targetNpcs = Math.floor(sidewalkCells.length * 0.15);
  const usedSwCells = new Set();
  for (const k in world.targets) {
    const t = world.targets[k];
    if (t.kind === 'entity' && t.type === 'npc') usedSwCells.add(`${t.gx},${t.gy}`);
  }

  let placedNpcs = 0;
  for (const [gx, gy] of sidewalkCells) {
    if (placedNpcs >= targetNpcs) break;
    const k = `${gx},${gy}`;
    if (usedSwCells.has(k)) continue;
    const pool = ASSETS_BY_CATEGORY.npc_bases_civilian;
    const base = pool[Math.floor(rand() * pool.length)];
    const asset = npcSprite(base, rand);
    const tid = `npc_${counter++}`;
    world.targets[tid] = {
      kind: 'entity', target_id: tid,
      gx, gy, asset, unique: false, type: 'npc',
    };
    usedSwCells.add(k);
    placedNpcs++;
  }
}

function findRoadCellForVehicle(world, v, rand) {
  const N = world.N;
  // If v.near specifies a building target, find road cells near that building
  let candidates = [];
  if (v.near && world.targets[v.near]) {
    const t = world.targets[v.near];
    // Search within 4 cells of the building anchor
    const radius = 4;
    for (let gy = Math.max(0, t.gy - radius); gy < Math.min(N, t.gy + radius); gy++) {
      for (let gx = Math.max(0, t.gx - radius); gx < Math.min(N, t.gx + radius); gx++) {
        if (world.terrain[gy][gx] === 'road') candidates.push([gx, gy]);
      }
    }
  }
  if (candidates.length === 0) {
    // Fall back to any road cell
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        if (world.terrain[gy][gx] === 'road') candidates.push([gx, gy]);
      }
    }
  }
  if (candidates.length === 0) return null;
  // Pick randomly weighted by urbanism for "near=null" vehicles
  const idx = Math.floor(rand() * candidates.length);
  const [gx, gy] = candidates[idx];
  return { gx, gy };
}

function findSidewalkCellForNPC(world, npc, rand) {
  const N = world.N;
  let candidates = [];
  if (npc.near && world.targets[npc.near]) {
    const t = world.targets[npc.near];
    const radius = 4;
    for (let gy = Math.max(0, t.gy - radius); gy < Math.min(N, t.gy + radius); gy++) {
      for (let gx = Math.max(0, t.gx - radius); gx < Math.min(N, t.gx + radius); gx++) {
        if (world.terrain[gy][gx] === 'sidewalk') candidates.push([gx, gy]);
      }
    }
  }
  if (candidates.length === 0) {
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        if (world.terrain[gy][gx] === 'sidewalk') candidates.push([gx, gy]);
      }
    }
  }
  if (candidates.length === 0) return null;
  const idx = Math.floor(rand() * candidates.length);
  const [gx, gy] = candidates[idx];
  return { gx, gy };
}

// ============================================================
// 8. COMPOSE FINAL PLACEMENTS
// ============================================================
// Walk world.terrain and world.targets, and build the renderer's placement list.
function composePlacements(world) {
  const N = world.N;
  const ps = world.placements;

  // Base grass everywhere
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      ps.push({
        kind: 'tile', gx, gy, asset: 'Tile_Grass', layer: LAYER_BASE,
      });
    }
  }

  // Roads with autotiling
  const isRoad = (gx, gy) => inBounds(world, gx, gy) && world.terrain[gy][gx] === 'road';
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      if (world.terrain[gy][gx] === 'road') {
        const mask = AutoTile.roadMaskAt(gx, gy, isRoad);
        ps.push({
          kind: 'tile', gx, gy, asset: AutoTile.pickRoadTile(mask), layer: LAYER_OVERLAY,
        });
      }
    }
  }

  // Sidewalks
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      if (world.terrain[gy][gx] === 'sidewalk') {
        ps.push({
          kind: 'tile', gx, gy, asset: AutoTile.pickSidewalkTile(0), layer: LAYER_OVERLAY,
        });
      }
    }
  }

  // All targets become object placements
  for (const tid in world.targets) {
    const t = world.targets[tid];
    if (t.kind === 'building') {
      ps.push({
        kind: 'building', gx: t.gx, gy: t.gy, w: t.w, h: t.h,
        asset: t.asset, layer: LAYER_OBJECT,
        target_id: tid,
      });
    } else if (t.kind === 'entity') {
      ps.push({
        kind: 'entity', gx: t.gx, gy: t.gy,
        asset: t.asset, layer: LAYER_OBJECT,
        target_id: tid,
      });
    }
  }
}

// ---------- helpers ----------
function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

// Export
window.ProcGen = {
  generateWorld,
  ASSETS_BY_CATEGORY,
  UNIQUES_BUILDINGS,
  UNIQUES_VEHICLES,
  UNIQUES_NPCS,
};
