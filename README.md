# Find It — Spanish City (Procgen + Click + Round Loop)

An isometric hidden-object game for Spanish learners. Player is given a Spanish prompt and must click the matching object in a procedurally-generated city.

## Current state

- ✅ Asset pre-processing (background removal, padding strip)
- ✅ Isometric tile renderer (HTML5 canvas, vanilla JS)
- ✅ Layered render order (base → overlay → objects, with depth sort)
- ✅ Pan and zoom controls
- ✅ Road autotiling (mask → tile lookup)
- ✅ Procedural map generation (urbanism → roads → plots → uniques → fill → entities)
- ✅ Click-to-find target system (pixel-perfect alpha hit testing)
- ✅ Round/prompt UI with reveal modal
- ✅ World regeneration every 5 rounds
- ⏳ Spanish content (~500 prompts being generated separately)
- ⏳ Sophisticated sidewalk autotiling (currently uses 2x2 plaza for all)
- ⏳ Role-affinity placement (doctor near hospital, etc. — partial)
- ⏳ NPC sprite-direction matching to facing direction (currently random)

## How to run

Best: serve via a tiny local server (so the canvas can read pixel alpha for click hit-testing):

```bash
cd find-it-game/game
python3 -m http.server 8000
# then visit http://localhost:8000
```

You can also open `index.html` directly via `file://`, but pixel-perfect clicks degrade to bounding-box clicks because of cross-origin canvas restrictions.

## Controls

- **Drag**: pan the camera
- **Scroll**: zoom in/out
- **Click**: try to find the target (the prompt at the top tells you what to look for)
- The reveal modal advances to the next round when dismissed

## Game loop

1. World is generated (30×30 grid, urbanism field with random center)
2. A target is picked (50% biased toward unique landmarks)
3. The prompt is shown ("Es un edificio donde la gente va cuando está enferma…")
4. Player clicks. Right object → reveal panel with word, example sentence, cultural note. Wrong object → flash "no es eso", retry.
5. Reveal dismissed → next round
6. Every 5 rounds: regenerate the world

## Iso conventions used

- **Tile diamond size**: 512×256 pixels (2:1 ratio)
- **Grid axes**:
  - `+gx` (east) → screen `(+256, +128)` per cell
  - `+gy` (south) → screen `(-256, +128)` per cell
- **Road dashes**: run along the `gy`-axis (north-south in grid). `Road_Tile7` is the canonical straight road.
- **Vehicle direction**: "Front" sprites face `+gx`. (Note: cars don't visually align with road dashes — known limitation, would require art changes.)
- **Building anchor**: bottom-center of image = south corner of footprint's south-most cell.

## Road autotile

The 9 Road tiles cover 9 of the 16 possible WNES neighbor configurations:

| Tile | Mask | Exits |
|------|-----:|-------|
| Tile1 | 15 | WNES (4-way) |
| Tile2 | 13 | WNS (T missing E) |
| Tile3 | 11 | WES (T missing N) |
| Tile4 | 12 | WN (L corner) |
| Tile5 | 9  | WS (L corner) |
| Tile6 | 3  | ES (L corner) |
| Tile7 | 5  | NS (straight, gy-axis) |
| Tile8 | 8  | W (dead-end) |
| Tile9 | 1  | S (dead-end) |

Configurations not in this list (NE, WE, NES, WNE, N, E, 0) fall back to the closest match. See `autotile.js`.

## Procedural generation

`procgen.js` runs the following pipeline on each new world:

1. **Urbanism field**: Gaussian bump centered randomly in middle 60% of map.
2. **Road network**: grid spacing 4–5; lays urban core, extends with diminishing prob into rural; prunes dead-end spurs outside core.
3. **Sidewalks**: any grass cell adjacent to road with urbanism > 0.4.
4. **Unique placement**: scored by `-|urbanism - prefers| + jitter`, big footprints first.
5. **Generic fill**: density 0.85/0.70/0.50 by tier; apartments urban, houses rural.
6. **Decorations**: density `0.18·(1−u) + 0.02` on grass.
7. **Vehicles**: ~6% of road cells. NPCs: ~15% of sidewalk cells.

Test from CLI:
```bash
python3 test_procgen.py [seed] [out_path]
```

## Spanish content schema

Drop content into `CONTENT` global before loading `game.js`, or replace the placeholder in `game.js`:

```javascript
window.CONTENT = {
  hospital: {
    reveal: {
      word: 'hospital',
      article: 'el',
      example_es: '...',
      example_en: '...',
      cultural_note: '...',
    },
    prompts: [
      { type: 'definitional', text: '...' },
      { type: 'scenario',     text: '...' },
      { type: 'cultural',     text: '...' },
      { type: 'sensory',      text: '...' },
    ],
  },
  // ...
};
```

`target_id` matches the unique IDs in `procgen.js`: `hospital`, `school`, `museum`, `cinema`, `market`, `fire_station`, `police_station`, `dentist`, `shop_clothing`, `shop_pets`, `shop_pharmacy`, `shop_tools`, `restaurant_burger`, `restaurant_cake`, `restaurant_pizza`, `restaurant_sushi`, `stadium_baseball`, `stadium_soccer`, plus unique entities `doctor`, `fireman`, `mailman`, `sports_player`, `alien`, `ambulance`, `police_car`, `fire_truck`, `mail_truck`, `garbage_truck`, `bus`.

For generic categories (apartments, houses, civilian cars/NPCs, decorations) the system uses `GENERIC_CONTENT` keyed by `type` (`apartment`, `house`, `vehicle`, `npc`).
