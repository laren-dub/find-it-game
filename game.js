// ============================================================
// Find It — Spanish City
// Foundation: iso renderer + hand-placed test scene
// ============================================================

// ---------- ISO CONSTANTS ----------
// The asset PNGs are 512x512. The diamond surface occupies the top half
// (~256px tall), with dirt sides extending below. Standard 2:1 iso:
const TILE_W = 512;        // diamond width (= image width)
const TILE_H = 256;        // diamond height (top surface only)
const HALF_W = TILE_W / 2; // 256
const HALF_H = TILE_H / 2; // 128

// Grid step in screen pixels:
//   east  (gx+1) → screen +(HALF_W, +HALF_H) = (+256, +128)
//   south (gy+1) → screen -(HALF_W, -HALF_H) = (-256, +128)

// Convert grid (gx, gy) to screen-space pixel of the tile's TOP-LEFT corner
// (so that pasting the 512x512 image at that pixel renders correctly).
// The "anchor" of a tile is its diamond center; that's at image (256, 256).
function gridToScreen(gx, gy) {
  const cx = (gx - gy) * HALF_W;        // diamond center X
  const cy = (gx + gy) * HALF_H;        // diamond center Y
  return { cx, cy };
}

// Reverse: screen → grid (for clicking).
// This finds the (gx, gy) cell whose diamond contains the screen point.
function screenToGrid(sx, sy) {
  const gx = (sx / HALF_W + sy / HALF_H) / 2;
  const gy = (sy / HALF_H - sx / HALF_W) / 2;
  return { gx, gy };
}

// ---------- ASSET LOADER ----------
// Asset list is hardcoded; it's small enough.
const ASSET_FILES = [
  // terrain
  "Tile_Grass",
  "Road_Tile1","Road_Tile2","Road_Tile3","Road_Tile4","Road_Tile5",
  "Road_Tile6","Road_Tile7","Road_Tile8","Road_Tile9",
  "Sidewalk_Tile1","Sidewalk_Tile2","Sidewalk_Tile3","Sidewalk_Tile4","Sidewalk_Tile5",
  "Sidewalk_Tile6","Sidewalk_Tile7","Sidewalk_Tile8","Sidewalk_Tile9",
  "GrassRoad_Tile1","GrassRoad_Tile2","GrassRoad_Tile3","GrassRoad_Tile4","GrassRoad_Tile5",
  "GrassRoad_Tile6","GrassRoad_Tile7","GrassRoad_Tile8","GrassRoad_Tile9",
  "StonePath_Tile5","StonePath_Tile6",
  // buildings — apartments
  "Appartment_Blue_2x2_Level2","Appartment_Blue_2x2_Level3",
  "Appartment_Green_1x1_Level3","Appartment_Green_2x2_Level1",
  "Appartment_Grey_1x1_Level1","Appartment_Grey_1x1_Level2","Appartment_Grey_1x1_Level3",
  "Appartment_Grey_1x2_Level2","Appartment_Grey_1x2_Level3",
  "Appartment_Grey_2x2_Level2","Appartment_Grey_2x2_Level3",
  "Appartment_Red_1x2_Level2","Appartment_Red_2x2_Level1",
  "Appartment_Red_2x2_Level2","Appartment_Red_2x2_Level3",
  "Appartment_Yellow_2x2_Level1","Appartment_Yellow_2x2_Level2",
  // houses
  "House_Type1","House_Type3","House_Type4","House_Type5",
  // civic / unique
  "Doctor_EmergencyRoom","Education_School","Emergency_FireStation","Emergency_PoliceStation",
  "Groceries_Market","Leasure_Cinema","Leasure_Museum",
  "Stadium_Baseball","Stadium_FootballSocker",
  "Workplace_Dentist_TwoFloors",
  // shops
  "Shop_Clothing_TwoFloors","Shop_Pets_TwoFloors","Shop_Pharmacy_OneFloorRoofed","Shop_Tools_TwoFloorsRoofed",
  // restaurants
  "Restaurant_Burger","Restaurant_Cake","Restaurant_Pizza","Restaurant_Sushi",
  // vehicles
  "Bus_Yellow_Front",
  "CarType1_Blue_Front","CarType1_Blue_Back",
  "CarType1_Silver_Front","CarType1_Silver_Back",
  "CarType1_Police_Back","CarType1_Taxi_Front","CarType1_Taxi_Back",
  "CarType2_Ambulance_Front",
  "Truck_Fire_Back","Truck_Garbage_Back","Truck_Garbage_Front","Truck_Mail_Front",
  // npcs (sliced into 5 directions per character)
  ...['Alien','Character1','Character3','Character13','Doctor','Fireman','Mailman','SportsPlayer2'].flatMap(
    base => [0,1,2,3,4].map(d => `NpcReadymade_${base}_dir${d}`)
  ),
  // decorations
  "Tree1","Bushes3","Bushes11","Weeds10","Plant12",
  "StreetLampOff","TrashContrainer2",
];

const ASSETS = {};
async function loadAssets() {
  const promises = ASSET_FILES.map(name => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { ASSETS[name] = img; resolve(); };
    img.onerror = () => {
      console.warn(`Missing asset: ${name}`);
      resolve(); // tolerate missing assets during dev
    };
    img.src = `assets/${name}.png`;
  }));
  await Promise.all(promises);
  console.log(`Loaded ${Object.keys(ASSETS).length}/${ASSET_FILES.length} assets`);
}

// ---------- SCENE OBJECT MODEL ----------
// The scene is a list of "placements". Each placement renders one sprite
// at a grid coordinate, possibly with a footprint (for buildings).
//
// Placement types:
//   { kind: 'tile', gx, gy, asset, layer }      — terrain tile, single cell
//   { kind: 'building', gx, gy, w, h, asset }   — occupies a w×h footprint with anchor at (gx, gy) being the SOUTH corner
//   { kind: 'entity', gx, gy, asset, fx, fy }   — sprite with optional sub-tile pixel offset (fx, fy)
//
// "layer" determines coarse render order:
//   0 = base terrain
//   1 = sidewalks / paths (laid on top of grass)
//   2 = roads (urban)
//   3 = buildings & entities (depth-sorted by grid pos)

const LAYER_BASE = 0;
const LAYER_OVERLAY = 1;  // sidewalks, road, paths
const LAYER_OBJECT = 2;   // buildings, props, vehicles, npcs

// ---------- THE SCENE ----------
// Hand-built test scene to verify rendering before procedural gen.
const scene = { placements: [] };

function buildTestScene() {
  const N = 14; // grid size
  const grass = [];
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      grass.push([gx, gy]);
    }
  }

  // Define the road network as a set of (gx, gy) cells
  const roads = new Set();
  const roadKey = (gx, gy) => `${gx},${gy}`;
  function addRoad(gx, gy) { roads.add(roadKey(gx, gy)); }
  function isRoad(gx, gy) { return roads.has(roadKey(gx, gy)); }

  // Build a small road network: a + with side branches
  // Horizontal main road at gy=6
  for (let gx = 1; gx < N - 1; gx++) addRoad(gx, 6);
  // Vertical main road at gx=7
  for (let gy = 1; gy < N - 1; gy++) addRoad(7, gy);
  // A side branch east from (12, 6) going down to (12, 10)
  for (let gy = 6; gy <= 10; gy++) addRoad(12, gy);

  // Place grass everywhere (base layer)
  for (const [gx, gy] of grass) {
    scene.placements.push({
      kind: 'tile', gx, gy, asset: 'Tile_Grass', layer: LAYER_BASE,
    });
  }

  // Place road tiles using autotile
  for (const cell of roads) {
    const [gx, gy] = cell.split(',').map(Number);
    const mask = AutoTile.roadMaskAt(gx, gy, isRoad);
    const tile = AutoTile.pickRoadTile(mask);
    scene.placements.push({
      kind: 'tile', gx, gy, asset: tile, layer: LAYER_OVERLAY,
    });
  }

  // A few buildings on grass, away from the road
  scene.placements.push({
    kind: 'building', gx: 3, gy: 3, w: 1, h: 1,
    asset: 'Appartment_Grey_1x1_Level2', layer: LAYER_OBJECT,
  });
  scene.placements.push({
    kind: 'building', gx: 5, gy: 4, w: 2, h: 2,
    asset: 'Appartment_Red_2x2_Level3', layer: LAYER_OBJECT,
  });
  scene.placements.push({
    kind: 'building', gx: 10, gy: 3, w: 1, h: 1,
    asset: 'House_Type1', layer: LAYER_OBJECT,
  });
  scene.placements.push({
    kind: 'building', gx: 4, gy: 11, w: 2, h: 2,
    asset: 'Doctor_EmergencyRoom', layer: LAYER_OBJECT,
  });

  // Trees
  scene.placements.push({ kind: 'entity', gx: 2, gy: 2, asset: 'Tree1', layer: LAYER_OBJECT });
  scene.placements.push({ kind: 'entity', gx: 11, gy: 11, asset: 'Tree1', layer: LAYER_OBJECT });
  scene.placements.push({ kind: 'entity', gx: 9, gy: 9, asset: 'Tree1', layer: LAYER_OBJECT });

  // Cars on roads. Cars need to face along the road's orientation.
  // The horizontal road at gy=6 runs along gx, but our "Front" car sprite
  // faces the direction the dashes point (NE-SW = gy axis).
  // So Front cars on a vertical road (gx=7) heading +gy direction.
  // For a horizontal road (gy=6), we don't actually have an aligned car
  // sprite — the dashes inside Tile7 still go NE-SW. So we'll put cars
  // on the vertical road (which IS aligned with the sprites).
  scene.placements.push({ kind: 'entity', gx: 7, gy: 3, asset: 'CarType1_Blue_Front', layer: LAYER_OBJECT });
  scene.placements.push({ kind: 'entity', gx: 7, gy: 9, asset: 'CarType1_Silver_Back', layer: LAYER_OBJECT });
}

// ---------- RENDERER ----------
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');

const camera = {
  // World-space coordinate of the canvas center
  x: 0, y: 0,
  zoom: 0.35, // 1.0 = native asset size, 0.35 ≈ 175px diamond
};

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// Compute draw order key for a placement.
// Larger key = drawn later (in front). For depth sort:
//   - Layer first (base behind overlays behind objects)
//   - Within a layer, sort by (gx + gy) ascending (closer-to-top of screen drawn first)
//   - Within same gx+gy, gy first (south-most last)
function depthKey(p) {
  // for buildings, sort by the "front-most" cell (gx + (h-1) for west-east, etc.)
  const gx = p.gx + (p.w ? p.w - 1 : 0);
  const gy = p.gy + (p.h ? p.h - 1 : 0);
  return p.layer * 1e6 + (gx + gy) * 100 + gy;
}

function render() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);

  // Sort placements
  const sorted = [...scene.placements].sort((a, b) => depthKey(a) - depthKey(b));

  // World → screen transform:
  //   screen.x = (world.x - camera.x) * zoom + canvas_w/2
  //   screen.y = (world.y - camera.y) * zoom + canvas_h/2
  const z = camera.zoom;
  const cw = w / 2 - camera.x * z;
  const ch = h / 2 - camera.y * z;

  for (const p of sorted) {
    const img = ASSETS[p.asset];
    if (!img) continue;

    if (p.kind === 'tile') {
      // Center the diamond surface of this tile at grid (gx, gy)
      const { cx, cy } = gridToScreen(p.gx, p.gy);
      // The image is 512x512; its diamond center is at (256, 256) in image space
      // Top-left of image in world space:
      const wx = cx - 256;
      const wy = cy - 256;
      const sx = wx * z + cw;
      const sy = wy * z + ch;
      ctx.drawImage(img, sx, sy, img.width * z, img.height * z);
    } else if (p.kind === 'building') {
      // Building anchor: bottom-center of the (padding-stripped) image
      // sits at the south corner of the south-most cell of its footprint.
      // For a footprint anchored at (gx, gy) being the southernmost cell:
      //   south corner of (gx, gy) = world (cx, cy + HALF_H)
      const { cx, cy } = gridToScreen(p.gx, p.gy);
      const wx = cx - img.width / 2;
      const wy = cy + HALF_H - img.height;
      const sx = wx * z + cw;
      const sy = wy * z + ch;
      ctx.drawImage(img, sx, sy, img.width * z, img.height * z);
    } else if (p.kind === 'entity') {
      // Entities (trees, lamps, cars, npcs). Bottom-center sits at the
      // visual "ground level" of the cell — its diamond center.
      const { cx, cy } = gridToScreen(p.gx, p.gy);
      const fx = p.fx || 0;
      const fy = p.fy || 0;
      const wx = cx - img.width / 2 + fx;
      const wy = cy + HALF_H / 2 - img.height + fy;
      const sx = wx * z + cw;
      const sy = wy * z + ch;
      ctx.drawImage(img, sx, sy, img.width * z, img.height * z);
    }
  }
}

// ---------- INPUT ----------
const stage = document.getElementById('stage');
let dragging = false;
let dragStart = null;
let cameraStart = null;
let dragMoved = false;

stage.addEventListener('mousedown', (e) => {
  dragging = true;
  dragMoved = false;
  stage.classList.add('dragging');
  dragStart = { x: e.clientX, y: e.clientY };
  cameraStart = { x: camera.x, y: camera.y };
});
window.addEventListener('mousemove', (e) => {
  if (dragging) {
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (Math.hypot(dx, dy) > 4) dragMoved = true;
    camera.x = cameraStart.x - dx / camera.zoom;
    camera.y = cameraStart.y - dy / camera.zoom;
    render();
  }
  // Hud cursor info
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const wx = (sx - canvas.clientWidth / 2) / camera.zoom + camera.x;
  const wy = (sy - canvas.clientHeight / 2) / camera.zoom + camera.y;
  const { gx, gy } = screenToGrid(wx, wy);
  document.getElementById('grid-info').textContent =
    `(${Math.floor(gx)}, ${Math.floor(gy)})`;
  document.getElementById('cursor-info').textContent =
    `(${Math.round(wx)}, ${Math.round(wy)})`;
});
window.addEventListener('mouseup', (e) => {
  if (dragging && !dragMoved) {
    // Treat as a click
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    handleCanvasClick(sx, sy);
  }
  dragging = false;
  stage.classList.remove('dragging');
});

stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = -e.deltaY * 0.001;
  const newZoom = Math.max(0.1, Math.min(1.5, camera.zoom * (1 + delta)));
  // Zoom toward cursor
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const wx = (sx - canvas.clientWidth / 2) / camera.zoom + camera.x;
  const wy = (sy - canvas.clientHeight / 2) / camera.zoom + camera.y;
  camera.zoom = newZoom;
  // Adjust camera so the cursor stays over the same world point
  const newWx = (sx - canvas.clientWidth / 2) / camera.zoom + camera.x;
  const newWy = (sy - canvas.clientHeight / 2) / camera.zoom + camera.y;
  camera.x += wx - newWx;
  camera.y += wy - newWy;
  render();
}, { passive: false });

// ---------- HIT TESTING ----------
// Given a screen click, find which placement was clicked.
// We use pixel-perfect alpha sampling on the placement's sprite at the clicked point.
//
// Approach:
//   1. Convert screen → world coordinates (reverse render transform)
//   2. For each placement (sorted front-to-back), compute that sprite's
//      world bounding box. If the world-click is within the bbox, sample
//      the sprite's alpha at the corresponding pixel.
//   3. Return the first placement whose alpha sample is opaque.
//
// We need an offscreen <canvas> per sprite to read pixels. To avoid CORS issues
// (since assets are loaded as image elements), we draw the image to a small
// canvas once and read pixels there. Cache the resulting ImageData per asset.
const _alphaCache = new Map();
function getAlphaAt(assetId, px, py) {
  const img = ASSETS[assetId];
  if (!img) return 0;
  if (px < 0 || py < 0 || px >= img.width || py >= img.height) return 0;
  let data = _alphaCache.get(assetId);
  if (!data) {
    const off = document.createElement('canvas');
    off.width = img.width;
    off.height = img.height;
    const octx = off.getContext('2d');
    octx.drawImage(img, 0, 0);
    try {
      data = octx.getImageData(0, 0, img.width, img.height);
      _alphaCache.set(assetId, data);
    } catch (e) {
      // fall back to true (treat as opaque) if cross-origin throws
      return 255;
    }
  }
  const idx = (Math.floor(py) * img.width + Math.floor(px)) * 4 + 3;
  return data.data[idx];
}

// Compute the placement's image bounding box in WORLD space (px-pre-zoom).
// Returns { wx, wy, w, h } where (wx, wy) is the image's top-left in world.
function placementWorldBox(p) {
  const img = ASSETS[p.asset];
  if (!img) return null;
  if (p.kind === 'tile') {
    const { cx, cy } = gridToScreen(p.gx, p.gy);
    return { wx: cx - 256, wy: cy - 256, w: img.width, h: img.height };
  } else if (p.kind === 'building') {
    const { cx, cy } = gridToScreen(p.gx, p.gy);
    return { wx: cx - img.width / 2, wy: cy + HALF_H - img.height, w: img.width, h: img.height };
  } else if (p.kind === 'entity') {
    const { cx, cy } = gridToScreen(p.gx, p.gy);
    return { wx: cx - img.width / 2, wy: cy + HALF_H / 2 - img.height, w: img.width, h: img.height };
  }
  return null;
}

// Hit-test a screen click. Returns the placement (with target_id) under the
// cursor, or null if nothing was hit (clicked grass, road, etc.).
function hitTest(sx, sy) {
  // World position of the click
  const wx = (sx - canvas.clientWidth / 2) / camera.zoom + camera.x;
  const wy = (sy - canvas.clientHeight / 2) / camera.zoom + camera.y;

  // Iterate placements front-to-back (descending depthKey)
  const sorted = [...scene.placements].sort((a, b) => depthKey(b) - depthKey(a));
  for (const p of sorted) {
    // Skip tiles for hit testing — players "find" objects, not the ground
    if (p.kind === 'tile') continue;
    if (!p.target_id) continue;  // no target = not findable

    const box = placementWorldBox(p);
    if (!box) continue;
    if (wx < box.wx || wy < box.wy) continue;
    if (wx >= box.wx + box.w || wy >= box.wy + box.h) continue;
    // Sample the sprite's alpha at the click point
    const px = wx - box.wx;
    const py = wy - box.wy;
    const a = getAlphaAt(p.asset, px, py);
    if (a > 32) {
      return p;
    }
  }
  return null;
}

function handleCanvasClick(sx, sy) {
  const hit = hitTest(sx, sy);
  if (hit) {
    onTargetClicked(hit);
  } else {
    // Clicked empty terrain — provide gentle feedback
    flashFeedback('—', '#888');
  }
}

window.addEventListener('resize', () => { resizeCanvas(); render(); });

// ============================================================
// ROUND / PROMPT SYSTEM
// ============================================================
//
// game state:
//   - currentTarget: target id we're asking the player to find
//   - currentPrompt: the prompt text being shown
//   - roundNumber: increments each round
//   - score: correct guesses (or any other metric)
//
// Every 5 rounds, we regenerate the world. Otherwise we re-pick a new target
// from the existing world's targets, biased toward unique landmarks first.

const game = {
  roundNumber: 0,
  score: 0,
  currentTargetId: null,
  currentPrompt: null,
  // History of targets used so we don't repeat too soon
  recentTargets: [],
};

// Placeholder prompt content. The real Spanish content goes in here later.
// Schema (locked in for content generation in the other chat):
//   target_id -> {
//     reveal: { word, article, example_es, example_en, cultural_note },
//     prompts: [ { type, text, variant? } ]
//   }
// Content (Spanish prompts and reveals) is loaded from content.js, which
// sets window.CONTENT and window.GENERIC_CONTENT. Fallbacks here are minimal
// placeholders for the case where content.js is missing.
const CONTENT = window.CONTENT || {};
const GENERIC_CONTENT = window.GENERIC_CONTENT || {};

if (Object.keys(CONTENT).length === 0) {
  console.warn('content.js was not loaded — game will use placeholder text. Make sure content.js is included before game.js.');
}

function startRound() {
  game.roundNumber++;
  // Every 5 rounds, regenerate the world
  if (game.roundNumber > 1 && (game.roundNumber - 1) % 5 === 0) {
    regenerateWorld();
  }
  // Pick a target
  const target = pickRandomTarget();
  if (!target) {
    showMessage('¡Has terminado!', `Score: ${game.score}/${game.roundNumber - 1}`);
    return;
  }
  game.currentTargetId = target.target_id;
  // Pick a prompt for this target
  const content = CONTENT[target.target_id] || GENERIC_CONTENT[target.type];
  if (content && content.prompts && content.prompts.length) {
    const prompt = content.prompts[Math.floor(Math.random() * content.prompts.length)];
    game.currentPrompt = prompt.text;
  } else {
    game.currentPrompt = `Find: ${target.target_id}`;  // dev fallback
  }
  updatePromptUI();
}

function pickRandomTarget() {
  const targets = scene.targets ? Object.values(scene.targets) : [];
  if (targets.length === 0) return null;
  // Filter out recently-used targets
  const recent = new Set(game.recentTargets.slice(-10));
  let pool = targets.filter(t => !recent.has(t.target_id));
  if (pool.length === 0) pool = targets;
  // Bias toward unique landmarks (50% of the time pick from uniques if any)
  const uniques = pool.filter(t => t.unique);
  if (uniques.length > 0 && Math.random() < 0.5) pool = uniques;
  const choice = pool[Math.floor(Math.random() * pool.length)];
  game.recentTargets.push(choice.target_id);
  return choice;
}

function regenerateWorld() {
  if (typeof ProcGen === 'undefined') return;
  const seed = Math.floor(Math.random() * 0xffffffff);
  console.log('Regenerating world with seed', seed);
  const world = ProcGen.generateWorld(seed);
  scene.placements = world.placements;
  scene.world = world;
  scene.targets = world.targets;
  // Reset camera to center
  camera.x = ((world.N / 2) - (world.N / 2)) * HALF_W;
  camera.y = ((world.N / 2) + (world.N / 2)) * HALF_H;
  // Clear alpha cache (sprites might re-key but assets are stable, so this is mostly safety)
  // Actually no — assets don't change, so we don't need to clear.
  render();
}

function onTargetClicked(placement) {
  const isCorrect = placement.target_id === game.currentTargetId;
  if (isCorrect) {
    game.score++;
    showReveal(placement);
  } else {
    // Wrong click: gentle feedback, but allow retry
    flashFeedback('No es eso', '#f88');
  }
}

// ---------- UI ----------
function ensureUIElements() {
  let ui = document.getElementById('game-ui');
  if (ui) return;
  ui = document.createElement('div');
  ui.id = 'game-ui';
  ui.innerHTML = `
    <div id="prompt-bar">
      <div id="round-info"></div>
      <div id="prompt-text"></div>
    </div>
    <div id="reveal" class="hidden">
      <div id="reveal-content"></div>
      <button id="reveal-next">Siguiente →</button>
    </div>
    <div id="feedback"></div>
  `;
  document.body.appendChild(ui);

  const style = document.createElement('style');
  style.textContent = `
    #prompt-bar {
      position: fixed;
      top: 12px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(0, 0, 0, 0.75);
      padding: 12px 20px;
      border-radius: 12px;
      max-width: 600px;
      text-align: center;
      z-index: 20;
      font-size: 16px;
      line-height: 1.4;
    }
    #round-info {
      font-size: 11px;
      color: #888;
      text-transform: uppercase;
      letter-spacing: 1px;
      margin-bottom: 4px;
    }
    #prompt-text { color: #ffd; }
    #reveal {
      position: fixed;
      bottom: 20px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(0, 0, 0, 0.92);
      padding: 20px 28px;
      border-radius: 14px;
      max-width: 600px;
      z-index: 30;
      box-shadow: 0 8px 32px rgba(0,0,0,0.5);
      font-size: 15px;
      line-height: 1.5;
    }
    #reveal.hidden { display: none; }
    #reveal h2 {
      margin: 0 0 8px 0;
      color: #ffd;
      font-size: 22px;
      font-weight: 600;
    }
    #reveal .example {
      font-style: italic;
      color: #afa;
      margin: 12px 0 4px 0;
    }
    #reveal .example-en {
      color: #888;
      font-size: 13px;
    }
    #reveal .cultural {
      color: #ffc;
      font-size: 13px;
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid #444;
    }
    #reveal-next {
      margin-top: 16px;
      background: #4a8;
      color: #fff;
      border: 0;
      padding: 10px 20px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
    }
    #reveal-next:hover { background: #5b9; }
    #feedback {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      font-size: 32px;
      font-weight: 700;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.2s;
      z-index: 40;
      text-shadow: 0 0 12px rgba(0,0,0,0.8);
    }
    #feedback.show { opacity: 1; }
  `;
  document.head.appendChild(style);

  document.getElementById('reveal-next').addEventListener('click', () => {
    document.getElementById('reveal').classList.add('hidden');
    startRound();
  });
}

function updatePromptUI() {
  ensureUIElements();
  document.getElementById('round-info').textContent =
    `Ronda ${game.roundNumber} · Aciertos: ${game.score}`;
  document.getElementById('prompt-text').textContent = game.currentPrompt || '';
}

function showReveal(placement) {
  ensureUIElements();
  const content = CONTENT[placement.target_id] || GENERIC_CONTENT[placement.type];
  if (!content) {
    // Generic fallback
    flashFeedback('¡Bien!', '#8f8');
    setTimeout(() => startRound(), 800);
    return;
  }
  const r = content.reveal;
  // The 'word' field in the new content includes the article ("El Hospital").
  // Old/placeholder content had separate article + word fields. Handle both.
  const heading = r.article ? `${r.article} ${r.word}` : r.word;
  const html = `
    <h2>${heading}</h2>
    ${r.example_es ? `<div class="example">"${r.example_es}"</div>` : ''}
    ${r.example_en ? `<div class="example-en">${r.example_en}</div>` : ''}
    ${r.cultural_note ? `<div class="cultural">${r.cultural_note}</div>` : ''}
  `;
  document.getElementById('reveal-content').innerHTML = html;
  document.getElementById('reveal').classList.remove('hidden');
}

function showMessage(title, body) {
  ensureUIElements();
  const html = `<h2>${title}</h2><div>${body}</div>`;
  document.getElementById('reveal-content').innerHTML = html;
  document.getElementById('reveal').classList.remove('hidden');
}

let _feedbackTimer = null;
function flashFeedback(text, color) {
  ensureUIElements();
  const el = document.getElementById('feedback');
  el.textContent = text;
  el.style.color = color;
  el.classList.add('show');
  if (_feedbackTimer) clearTimeout(_feedbackTimer);
  _feedbackTimer = setTimeout(() => el.classList.remove('show'), 600);
}

// ---------- BOOT ----------
function showFatalError(err) {
  // Ensure the loading overlay is visible and shows the error.
  const el = document.getElementById('loading');
  if (!el) return;
  el.classList.remove('hidden');
  el.style.color = '#f88';
  el.style.padding = '20px';
  el.style.textAlign = 'left';
  el.style.flexDirection = 'column';
  el.style.alignItems = 'flex-start';
  el.style.fontFamily = 'monospace';
  el.style.fontSize = '12px';
  el.style.overflow = 'auto';
  el.innerHTML =
    '<div style="color:#f88;font-size:14px;margin-bottom:8px;">Error during boot</div>' +
    '<div style="color:#ccc;">' + String(err && err.message ? err.message : err) + '</div>' +
    (err && err.stack ? '<pre style="color:#888;margin-top:12px;font-size:11px;white-space:pre-wrap;">' + err.stack + '</pre>' : '') +
    '<div style="color:#888;margin-top:16px;font-size:11px;">If this says "missing assets" or you opened the file directly, try running: <code style="color:#9cf">python3 -m http.server 8000</code> in the game folder, then visit <code style="color:#9cf">http://localhost:8000</code>.</div>';
}

function setLoadingStatus(text) {
  const el = document.getElementById('loading');
  if (el) el.textContent = text;
}

async function boot() {
  try {
    setLoadingStatus('Initializing canvas…');
    resizeCanvas();

    setLoadingStatus('Loading assets (0/' + ASSET_FILES.length + ')…');
    await loadAssetsWithProgress();

    setLoadingStatus('Generating world…');
    let N = 14;
    if (typeof ProcGen !== 'undefined') {
      const seed = Math.floor(Math.random() * 0xffffffff);
      console.log('Generating world with seed', seed);
      const world = ProcGen.generateWorld(seed);
      scene.placements = world.placements;
      scene.world = world;
      scene.targets = world.targets;
      N = world.N;
    } else {
      buildTestScene();
    }

    const cx = ((N / 2) - (N / 2)) * HALF_W;
    const cy = ((N / 2) + (N / 2)) * HALF_H;
    camera.x = cx;
    camera.y = cy;

    document.getElementById('loading').classList.add('hidden');
    render();

    if (scene.targets) {
      startRound();
    }
  } catch (err) {
    console.error('Boot failed:', err);
    showFatalError(err);
  }
}

async function loadAssetsWithProgress() {
  let loaded = 0;
  let failed = 0;
  const failures = [];
  const promises = ASSET_FILES.map(name => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      ASSETS[name] = img;
      loaded++;
      setLoadingStatus(`Loading assets (${loaded + failed}/${ASSET_FILES.length})…`);
      resolve();
    };
    img.onerror = () => {
      failed++;
      failures.push(name);
      setLoadingStatus(`Loading assets (${loaded + failed}/${ASSET_FILES.length})…`);
      resolve();
    };
    img.src = `assets/${name}.png`;
  }));
  await Promise.all(promises);
  console.log(`Loaded ${loaded}/${ASSET_FILES.length} assets, ${failed} failed`);
  if (failed > 0) {
    console.warn('Failed assets:', failures.slice(0, 10), failures.length > 10 ? `… (+${failures.length - 10} more)` : '');
  }
  // If literally nothing loaded, the page is broken. Throw so the user sees an error.
  if (loaded === 0) {
    throw new Error(
      `No assets loaded (${failed} failed). This usually means you opened index.html directly via file:// — most browsers block local image loading for security. ` +
      `Run a tiny server: "python3 -m http.server 8000" in the game folder, then open http://localhost:8000.`
    );
  }
}

boot();
