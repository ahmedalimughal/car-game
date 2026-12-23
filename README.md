# Karachi Drive: Streets of Pakistan

A browser-based 3D open-world driving game set on real Karachi streets. The road network, coastline, buildings, landuse, traffic signals and points of interest come from **OpenStreetMap**. Vehicles, props, textures and sound are all generated procedurally in code. The game uses no paid APIs or asset packs.

> Map data © OpenStreetMap contributors, available under the Open Database License (ODbL). The in-game HUD shows this attribution.

## Quick start

Requires Node.js 18 or newer.

```bash
npm install
npm run dev          # open http://localhost:5173
```

Production build:

```bash
npm run build        # runs the type check, then the Vite build, into dist/
npm run preview      # serve the built game locally
```

The compiled map for the playable region is already in `public/map/`, so you don't need a network connection or the map tools to play.

### Rebuilding the map from OpenStreetMap

The game plays `karachi`, one seamless map made of districts. The quickest and most reliable way to rebuild it is from a downloaded OSM extract (~160 MB, one file):

```bash
curl -L -o data/osm/pakistan-latest.osm.pbf https://download.geofabrik.de/asia/pakistan/pakistan-latest.osm.pbf
npm run map:extract -- data/osm/pakistan-latest.osm.pbf karachi   # cut out every district → data/raw/karachi/<district>/ (~10 s)
npm run map:build -- karachi                                      # compile into streamed chunks → public/map/karachi/ (~10 s)
```

Or download district by district from the public Overpass API (slow, and the servers are often overloaded):

```bash
npm run map:fetch -- karachi [district] [--build]   # --build rebuilds the map after each finished district
```

- **How the fetch works:** every layer is downloaded in small tiles, each query retried across four Overpass mirrors (starting with the one that answered last). A district is marked finished (`done.json`) only when all its queries succeeded; running the fetch again only downloads what is missing.
- **Building:** `map:build -- karachi` uses every finished district (DHA · Clifton must be one of them). Districts still to come are simply not in the map yet and are listed as "not in this build" in the location menu.
- **Regions and districts:** defined in `scripts/regions.mjs`. They all share one projection origin (24.81 N, 67.05 E), so districts line up. The older single-slice region `dha-clifton` still builds the same way; the game falls back to it when `public/map/karachi` is missing.

### Real 3D car models

Any catalogue car can be drawn from a real 3D model (glTF / GLB) instead of its procedural body. Cars without a model keep the procedural one, so models can be added one at a time.

1. **Get a model.** For example, use [Sketchfab](https://sketchfab.com) (free account): search the car, tick *Downloadable*, and download it in **glTF** or **GLB** format.
   - Prefer "game ready" / "low poly" models of about 50k–300k triangles. Million-triangle showroom models work but are slow to load.
   - Prefer right-hand-drive (UK, Japan or Pakistan spec) models, so the cockpit camera sits on the correct side.
   - Check the licence. CC-BY models need the author credited (use `--credit` below; it shows in Credits).
2. **Add it:**
   ```bash
   npm run car:add -- civique "C:/Downloads/honda_civic.glb" --credit="Author name" --licence=CC-BY-4.0 --source=https://sketchfab.com/...
   ```
   The car ids are `pak800` (Mehran), `zippy` (Alto), `kultus` (Cultus), `swyft` (Swift), `yarra` (Yaris), `metro` (City), `altis` (Corolla), `civique` (Civic), `sportsman` (Sportage), `tuscan` (Tucson), `revo` (Hilux Revo), `fortress` (Fortuner), `cheetah`, `indus`.
   The script writes `public/models/cars/<id>.glb` (player and garage copy: at most 300k triangles, textures ≤ 2048 px, meshopt-compressed) and `<id>.lod.glb` (traffic copy: interior removed, tinted glass, about 40k triangles, textures ≤ 512 px), and records both in `public/models/cars/models.json`. Credit, licence and source are read from the file when Sketchfab put them there.

   Optional flags:

   | Flag | Use |
   |---|---|
   | `--hide=a,b` | remove parts by node or material name (display floor, walls, a driver figure) |
   | `--max-tris=300000` | triangle limit for the player copy |
   | `--lod-tris=40000` | triangle target for the traffic copy |
   | `--lod-error=0.015` | how far the traffic copy may drift from the shape; raise it (e.g. 0.05) when a model made of many small parts stays heavy |
   | `--forward`, `--mirror`, `--credit`, `--licence`, `--source` | same as the `models.json` fields below |
3. **Reload the game.**

The script prints what it recognised (wheels, paint, glass, headlights, tail lights). The game uses part and material names to:
- turn the car to face forward and scale it to the catalogue length,
- make the four wheels steer and spin,
- repaint the body with the garage paint colour and dent it on impact,
- light the headlights, brake/reverse lights and indicators.

If something is missed, edit the car's entry in `models.json`:

| Field | Use |
|---|---|
| `forward` | `"+z"`, `"-z"`, `"+x"` or `"-x"` if the car loads facing the wrong way |
| `mirror` | `true` to turn a left-hand-drive model into right-hand drive (mirrors badges and text too) |
| `paint`, `glass`, `head`, `tail`, `indicator`, `wheel` | extra material or node names for that role, e.g. `"paint": ["Material.004"]` |
| `hide` | node or material names to remove when the car loads, e.g. a display stand or a driver figure |

**Limits:** a body whose paint is a texture (one atlas for the whole car) keeps its own colour, so garage paint doesn't apply to it. Rim style and rim colour from the garage don't apply to model wheels. If the four wheels can't be told apart from the body (the browser console says so), the car still drives but its wheels don't turn.

**Licences:** most bundled models are CC-BY-4.0. The Toyota Corolla (CC-BY-NC-4.0) and Hyundai Tucson (CC-BY-NC-SA-4.0) are non-commercial only: replace them before any commercial release. Car names and badges belong to their manufacturers; this is an unofficial fan project.

### Pedestrian models

```bash
npm run people:add -- "C:/Downloads/characters.glb" [--tris=3500] [--tile=256]
```

This turns a pack of static T-pose characters (no skeleton needed) into `public/models/people/people.glb` and `people.json`. The script:
- swings the arms down to the sides,
- marks arms and legs for the walk shader,
- reduces each character to about `--tris` triangles,
- packs all textures into one atlas.

Credit, licence and source are read from Sketchfab files and shown in Credits. The current pack is "20 NPC Characters Pack - Lowpoly" (CC-BY-4.0). If `people.glb` is missing, pedestrians fall back to simple built-in figures.

### Player character animations

```bash
npm run people:rig -- "C:/Downloads/characters.glb" "C:/Downloads/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb" [--tris=7000] [--tex=1024]
```

This gives the player's on-foot character a real skeleton and motion-captured clips (idle, walk, jog, jump) from Quaternius' [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) (CC0). Use the same character pack as `people:add` and the library file *without* root motion; the `_RM` file next to it is read to measure clip speeds. The script:
- fits the library's skeleton to every character (height, arm line, leg spacing),
- works out skin weights from the body regions,
- writes `public/models/people/rig/` (`anims.glb`, one `npcNN.glb` per character with its own texture, `rig.json`).

If `rig/` is missing, the player uses the street crowd's shader walk instead.

## Playable region

**Central and south Karachi, one seamless map (about 22 × 20 km):** DHA and Clifton, Sea View and Do Darya, Keamari and the port, Saddar and I.I. Chundrigar Road, Mazar-e-Quaid, PECHS, Tariq Road and Bahadurabad, Shahrah-e-Faisal and Karsaz, Korangi Road, Gulshan-e-Iqbal and University Road, North Nazimabad, and Jinnah International Airport. This is real OSM geometry:

| Data | Amount |
|---|---|
| Road ways | ~45,500 |
| Graph nodes | ~168,000 |
| Buildings | ~106,000 |
| Signalised junctions | 199 |
| Points of interest | ~11,500 |
| Built chunks | 2,870 (21 MB, streamed) |

The Arabian Sea coastline is real. Terrain is generated from a signed-distance field of the OSM coastline, giving beach sand, a wet-sand band and shallows.

Landmarks are matched to OSM features by name. When there is no match, the game uses a hand-placed approximate position and marks the landmark as **approximate**:
- In-game: in the location picker.
- In the map build log.

At the moment, **Do Darya** is approximate (snapped to the real shoreline) and **Sea View** matches OSM "Clifton Beach".

Landmarks include Mazar-e-Quaid, Empress Market, Frere Hall, Merewether Tower, Port Grand, Karsaz, Millennium Mall, Lucky One Mall and others. Some (Tariq Road, Hill Park, National Stadium, the airport and others) are **approximate** for now.

The location menu lists districts outside the map (Malir and Landhi, Korangi Industrial Area, Orangi and Baldia, Gulistan-e-Jauhar) as **"Not in this build"**. No placeholder road map is presented as Karachi.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Accelerate |
| S / ↓ | Brake, then reverse when stopped |
| A D / ← → | Steer |
| Space | Handbrake |
| C | Cycle camera (Chase, Cockpit RHD, Bonnet, Cinematic, Orbit) |
| H | Horn |
| L | Headlights |
| Q / E | Left / right indicator |
| G | Hazards |
| M | City map and GPS (search or click to route) |
| R | Reset vehicle onto the nearest road (with roadside fuel if you're empty) |
| T | Switch auto / manual gearbox |
| X / Z | Shift up / down (manual) |
| F | Refuel or repair at a petrol pump |
| B | Look back |
| Mouse drag / wheel | Look around and orbit |
| Esc / P | Pause |

Every driving key in the table can be **remapped** in Settings → Controls. The arrow keys, Esc, P, Enter and Tab are reserved. Prompts and help cards always show the key that is currently bound.

**Menus and the map:**
- Arrow keys or W/S move between items, Enter selects, and Esc goes back.
- Q and E switch tabs in the pause menu.
- On the full map:
  - WASD or arrows pan.
  - +/−, PgUp/PgDn or the mouse wheel zoom.
  - Click selects and previews the route; Enter or double-click sets a waypoint.
  - Delete/Backspace or right-click removes the waypoint.
  - C re-centres on the car.

- **Gamepad (standard mapping):** RT throttle, LT brake, left stick steer, A handbrake, B reset, X lights, Y camera, LB/RB shift down/up, L3 horn, R3 look back, D-pad left/right indicators, D-pad up interact, Back map, Start pause.
- **Touch:** on-screen controls appear automatically on touch devices.

## Implemented features

### Phase 1 – Engine and map
- Built with Vite, React 18, TypeScript (strict) and Three.js.
- Offline OSM pipeline: Overpass fetch → road graph, flyover elevation from `bridge`/`layer` tags with ramps, coastline signed-distance terrain, 400 m JSON chunks, and a land mask for the map screen.
- Chunks stream in around the player, one chunk built per frame, with hysteresis and per-chunk colliders in a spatial hash.
- Roads: carriageway ribbons with widths by road class, lane markings, sidewalks, junction pads, roundabouts, flyovers with parapets and pillars. Street-name signs in Urdu and English.
- Buildings: extruded from OSM footprints, with heights from tags or estimates. Facade textures have emissive night windows. Rooftop water tanks and shop signboards are added.
- Props and landmarks:
  - Street furniture: streetlights, palms and trees, speed breakers (OSM-tagged plus typical residential ones), and signal heads.
  - Points of interest: petrol stations, mosques with domes and minarets, chai dhabas with charpais, food stalls.
  - Beach: umbrellas and camels at Sea View.
  - Monuments: Teen Talwar / Do Talwar style monuments.
- Water: an animated sea plane with shallows.

### Phase 2 – Vehicles and physics
- **14 cars from Pakistani roads under their real names**, from the Suzuki Mehran to the Corolla and Civic, the Hilux Revo and Fortuner, plus two fictional exotics. Each car is drawn from a real 3D model when one has been added (see *Real 3D car models*), otherwise from a procedural body with wheel arches, a glass greenhouse, lamps, mirrors, an interior and wheels.
- **Pakistani touches:** Sindh-style number plates with an ajrak band.
- **AI vehicle types:** auto-rickshaws, Qingqi loaders, art-decorated buses and trucks (procedural truck art), motorbikes with riders, and Suzuki-style vans.
- **Physics (custom, see note below):**
  - Tyres: a bicycle-model chassis with Pacejka-style tyres, a friction ellipse and weight transfer.
  - Drivetrain: torque curves, a clutch, auto/manual gearbox with reverse, drag and rolling resistance.
  - Brakes: ABS-limited brakes and a locking handbrake for drifts.
  - Body: suspension pitch, roll and heave, plus speed-breaker bumps and flyover ramps.
  - Surface grip: depends on surface (wet roads, sand).
  - Simulation runs at 120 Hz.
- **Damage:** visible dents deform the body mesh, performance drops, and engine smoke appears.
- **Running costs:** fuel consumption. Refuelling costs Rs 265/L and repairs are charged per hit point.
- **Garage:**
  - 3D turntable preview with buy and select.
  - Customisation: paint, rim style, window tint, ride height, plate text, headlight colour and interior colour.
  - Upgrades: engine, brakes and suspension.

### Phase 3 – Cameras, HUD and input
- **Chase camera:** velocity-aligned, and pulls in when a wall is behind it.
- **Cockpit camera:**
  - Right-hand-drive seat position.
  - Animated steering wheel.
  - Live gauge cluster.
  - Working rear-view mirror (render target).
- **Other cameras:** bonnet, cinematic and free orbit.
- **HUD:**
  - Speedometer with RPM arc and gear readout.
  - Fuel and health bars, indicator tell-tales.
  - Heading-up minimap.
  - Speed-limit sign, next-signal chip, turn-by-turn card.
  - Mission card, toasts, and OSM attribution.
- **Input:** keyboard with smoothed steering, gamepad, and touch.

### Phase 4 – Traffic and city life
- **Traffic flow:** AI traffic drives on the **left** and follows the real road graph. Speed is governed by IDM car-following.
- **Signals:** two-phase signal controllers built from OSM `traffic_signals` nodes.
- **Driving behaviour:** lane changes and overtaking, indicators before turns, headlights at night.
- **Horns:** AI vehicles honk impatiently. Buses use a melodic pressure horn.
- **Collisions:** AI vehicles get stunned when hit.
- **Pedestrians:** 20 textured 3D characters with a walk cycle (arms and legs swing in the vertex shader). They walk the footpaths, cross at junctions, stop only on the footpath and step away from the player's car.
- **Rules enforcement:** running a red light issues an Rs 500 e-Challan.

### Phase 5 – Environment and audio
- **Time of day:** a full day/night cycle with a physical sky, sun shadows and moonlight. Stars appear at night, and streetlights cast real light pools near the player.
- **Weather:** sunny, cloudy, fog, monsoon rain (wet-road grip and darkening, rain streaks, lightning and thunder), and dust.
- **Audio:** all procedural through WebAudio, with no audio files:
  - Your car: an engine tied to RPM and load, gear-change blips, tyre squeal.
  - Surroundings: wind, waves near the coast, rain, city ambience.
  - Horns and incidents: the player's horn, AI horns, impacts, thunder.

### Phase 5b – Graphics overhaul (cinematic look)
- **Post-processing** (`src/game/render/PostFX.ts`):
  - Renders in HDR with MSAA, then applies bloom (strong at night for neon and lamps, subtle by day).
  - A single combined pass does ACES tone mapping and the colour grade: contrast, saturation, warm highlights and cool shadows, vignette, slight chromatic aberration, film grain and a speed blur at high speed.
  - Ambient occlusion (GTAO) is on at the Ultra preset.
- **Facades** (`src/game/render/facades.ts`):
  - Six procedural facade styles (house, apartment and commercial, two each), each with colour, roughness/metalness, normal and night-window maps.
  - Detail: recessed windows with security grilles, chajja sunshades, balconies with railings, AC units with drip stains, drain pipes, glass curtain walls and ribbon-window office blocks.
- **Street level and weathering** (`src/game/render/shaderMods.ts`):
  - Ground floors of apartment and commercial blocks become shopfronts: rolled-down shutters, open shops lit from inside, and painted signboards that glow at night.
  - Buildings show grime at the base, rain streaks and broad stains. Not every window is lit at night.
  - Roofs have parapets and stair rooms.
- **Roads:** asphalt with cracks, darker repair patches and wear variation. In rain, puddles turn almost mirror-like.
- **Ground:** two-scale texture sampling plus world-space macro noise, so open ground and parks never look flat or tiled. Dry, dusty patches are added.
- **Vegetation:** soft-shaded canopy trees (neem, flowering gulmohar, conocarpus) and palms with drooping, folded fronds. Distant trees are culled, and only nearby ones cast shadows.
- **Cars:** a contact shadow under every vehicle, plus stronger clear-coat and chrome reflections.
- **Lighting:** strong sun with modest sky fill by day for punchy contrast. A grey overcast ceiling closes in for monsoon rain. Moonlight at night.
- **Performance:**
  - Idle streetlamp and headlight lights are switched off entirely by day.
  - **Dynamic resolution** (on by default, toggle in Settings) keeps the frame rate near 50 FPS on integrated GPUs by lowering the render scale in 10% steps.
  - On an Intel UHD 730 the game runs at about 45–50 FPS on the High preset.

### Phase 6 – Game modes and progression
- **Free Roam:** start at any landmark, with a choice of time and weather mood.
- **Taxi:** pick up and drop off passengers. Fares are in PKR, with tips for a smooth ride.
- **Delivery:** timed food delivery. Rough driving damages the food.
- **Parking:** park between two cars with an alignment check.
- **Time Trial:** checkpoint gates along a real route, with saved best times.
- **Coastal Drive:** a scenic route along the seafront.
- **Driving School:** five lessons (basics, signals, indicators, parallel parking, reversing).
- **GPS:**
  - Destination search over landmarks, POIs and places, or click the full-screen map.
  - A* routing that respects one-way streets.
  - Turn-by-turn directions with a glowing left-lane route ribbon.
  - Automatic recalculation when you go off route.
- **Economy and saving:** every player gets Rs 10,000,000,000,000 in-game cash (`STARTING_GRANT` in `src/game/state/save.ts`): a new profile starts with it and an older save has it added once. The game autosaves to `localStorage` every 20 s and on exit. There are no real-money purchases.
- **Settings:** see Phase 7 for the full list.

### Phase 7 – UI/UX overhaul (cinematic open-world HUD)

The UI follows a GTA-style layout but has its own visual identity. It is built with no new dependencies.

**Design system**
- Lives in `src/styles.css`, `src/ui/kit.tsx` and `src/ui/icons.tsx`.
- Tokens: background #101114/#1B1D21, text #F4F4F4/#A5A7AD, health #65A85D, armour-blue #5C9DD5, warning #E5B94F, danger #D95050.
- Shapes: sharp rectangles and dark translucent panels.
- Type: condensed headings (Bahnschrift) with tabular numerals.
- Icons: SVG line icons, no emoji.
- Sizing: the HUD uses a resolution-independent unit (`--u`, scaled by viewport height × the HUD-scale setting). It is DOM/SVG, so it stays sharp whatever the 3D render scale.
- Shared components:
  - Controls: keycaps, buttons, menu lists, tabs, segmented controls, sliders, toggles.
  - Feedback: progress bars, confirmation modals, and a legend.
- **Keyboard layers** (`useLayer`): the topmost UI layer receives keys first. Modal layers block the ones below, and capture layers keep keys from reaching the car.

**HUD** (`src/ui/HUD.tsx`)
- **Top-left:** contextual help cards (each shown once per profile) and interaction prompts. Prompts appear only when the action is possible, for example the refuel/repair price at a pump or recover when flipped.
- **Top-centre:** turn-by-turn card.
- **Top-right:** cash with an animated count and a green/red delta, the mission box, a time/weather chip, and a transient camera label.
- **Bottom-left:**
  - Notification feed: a priority queue of at most 3, with duplicates merged as ×N. Money gained shows green and spending red.
  - Minimap, with condition and fuel bars.
- **Bottom-centre:** mission objective subtitle.
- **Bottom-right:**
  - District title: debounced, shown after 2.5 s in an area and never repeated within 90 s.
  - Street name and vehicle name/class.
  - Speed-limit sign, signal chip, indicator and light tell-tales, gear, and the speedometer dial.
- **Cockpit camera:** hides the speedometer, because the dashboard cluster already shows it.
- **Cinematic camera:** hides the HUD and adds letterbox bars.
- **Updates:** the HUD is published at 15 Hz and the minimap draws at 30 Hz. There is no per-frame React work, and nothing is drawn while paused.

**Minimap** (`src/ui/Minimap.tsx`, `src/ui/map/MapTiles.ts`)
- Shows real OSM roads by class, building footprints, parks and the coastline. They are rendered once into cached raster tiles per map chunk (two zoom levels, LRU), which the full map shares.
- Rotation is smoothed, heading-up or north-up (Settings), with a north marker on the frame edge.
- Zoom follows speed.
- Overlays:
  - The GPS route with an outline, and the waypoint and mission markers, clamped to the edge when off-screen.
  - Petrol pumps.

**Full map** (pause → MAP, or M)
- Pan and zoom with smooth zoom toward the cursor.
- Labels: district labels with collision handling, and street labels when zoomed in.
- Ten POI category filters plus a legend.
- Search over landmarks, POIs and places.
- Destinations: click to select and preview the route (dashed), then set or remove the waypoint. The info panel shows direct and by-road distance.
- A scale bar and hover tooltips.

**Pause menu** (`src/ui/PauseMenu.tsx`)
- Tabs MAP / GAME / MISSIONS / STATS / SETTINGS / CONTROLS, switched with Q/E.
- GAME tab:
  - Resume, recover, mistri repair (shows the cost), and restart or abandon mission (with confirmation).
  - Save, and exit to menu (with confirmation).
  - Live world controls: weather, time, clock speed and camera.
- MISSIONS tab: every job and driving lesson with its details, best times and the last 40 runs.
- STATS tab: 14 tracked statistics: distance, play time, top speed, money earned and spent, fines, districts visited, and more.

**Menus and screens**
- **Main menu:** a live 3D backdrop (a slow orbit over Clifton at golden hour, capped at 30 FPS and disposed when you leave). Items: Continue, New Game (with confirmation), Free Roam, Career, Garage, Locations, Settings, Controls, Credits. UI sounds are synthesised.
- **Loading:** real progress from chunk preloading, rotating tips, and a fade into the game. On failure it shows the error with Retry and Main menu.
- **Mission flow:**
  - Start: an intro title card and an objective subtitle.
  - End: pass and fail screens with reward, time and best time. Pass screens auto-dismiss.
  - Retry with Enter, and every run is recorded in the history.
- **Failure states:**
  - Flooded engine, wrecked car and out of fuel get a desaturated screen with the actual recovery action and its cost. A wreck means a tow plus an affordable repair; empty means roadside fuel for Rs 1,500.
  - All costs go through the same economy as refuelling and repairs.

**Settings** (`src/ui/Settings.tsx`, persisted in the save)
- Every option listed here takes effect immediately:
  - **Graphics:** quality preset with per-option overrides (render scale, shadows, draw distance, anti-aliasing, bloom, motion blur, ambient occlusion, weather effects, vegetation), FPS limit, dynamic resolution.
  - **Display:** HUD on/off and scale, minimap size and rotation, brightness, contrast, safe zone, pause-menu blur, FPS counter, fullscreen.
  - **Audio:** master, effects, vehicle, ambience and UI volumes.
  - **Controls:** key remapping (swaps on conflict), steering and mouse sensitivity, transmission.
  - **Gameplay:** traffic density, GPS road ribbon, mirrors, tutorial tips.
  - **Accessibility:** reduced motion (also disables camera shake, defaults to the OS setting), high-contrast HUD, text scale, subtitle size.
- **Music volume:** there is no music slider, because the game has no music yet; the Audio tab says so.
- **Animations:** all are 120–300 ms, use transform and opacity only, and switch off with reduced motion.

**Not implemented: these systems do not exist in the game, so the UI does not fake them**
- **Weapons and weapon wheel, wanted level and police chases, on-foot play and entering/exiting vehicles, armour and stamina, player death, music/radio.**
- The design tokens reserve armour blue, and the HUD layout leaves room for a wanted meter (top-right, under cash) and a weapon readout (top-right). Adding them needs the gameplay systems first:
  - Wanted level: a police AI and a pursuit state in `Game.ts`.
  - Armour and health: a character controller.
  - Then publish the new fields in `HudState` and render them in `HUD.tsx`.

**Measured** (Chrome, Intel UHD 730, 1366×768, default settings, driving)
- Measured with a puppeteer requestAnimationFrame timer, three alternating runs each of the old and new builds:

  | Build | FPS while driving |
  |---|---|
  | Before the overhaul | 46.0 / 49.0 / 46.7 |
  | After the overhaul | 51.9 / 51.9 / 52.6 |

- 1280×720 to 3440×1440 (ultrawide) were checked with no layout overflow.
- Five enter/exit cycles leave 1 window listener and 1 canvas. The heap returns to within about 1 MB per cycle of the menu baseline, and that growth tapers as texture caches fill.

## Deviations from the brief

- **Physics engine.** The brief suggested Rapier or cannon-es. Car handling is instead a purpose-built vehicle model (`src/game/vehicle/VehiclePhysics.ts`) with a lightweight collision world (`src/game/world/Collision.ts`). A road car mostly needs a good tyre model rather than general rigid-body stacking, and the custom model is much cheaper in the browser. Collisions are resolved with impulses against static colliders and traffic. A general rigid-body engine could be added later for loose props.
- **Saves** use `localStorage` (one small JSON blob) rather than IndexedDB.

## Known limitations and remaining work

- **Other districts:** only DHA, Clifton and Sea View are built. Saddar and Shahrah-e-Faisal are defined in `scripts/regions.mjs` but not fetched yet. Emaar, Dolmen Mall and Do Darya are inside the slice, but their landmark matching relies on OSM names and approximate fallbacks.
- **Building coverage** depends on OSM. Some blocks in Karachi are sparsely mapped, and a building tile can be missing if Overpass timed out during the fetch. Re-run `map:fetch` to fill it in.
- **Junction geometry** is simplified: discs and trimmed markings, not true lane-level intersections. Flyover ramps are interpolated from tags rather than surveyed elevation.
- **Traffic AI** does not yet handle roundabout yielding precisely. Motorbikes do not lane-split.
- **Damage** is visual dents plus performance loss. Panels do not detach.
- **Performance:** the renderer is fill-rate bound on integrated GPUs; dynamic resolution compensates. Building LODs and merged far-distance impostors are planned.
- **Quality preset:** switching the preset during a drive updates shadows, post-processing, draw distance and resolution immediately. Building and facade detail that was already generated keeps its old level until those chunks reload.
- **Gamepad remapping:** not available; the gamepad uses a fixed layout, shown in Controls.
- **Not yet done:** multiplayer, a photo mode, a replay system, and the systems listed under Phase 7 → Not implemented.

## Project layout

```
scripts/            OSM fetch + map compiler (Node)
public/map/         compiled, streamed map chunks
src/game/world/     map loading, road graph and routing, chunk builder, props, environment, collision
src/game/vehicle/   catalogue, procedural car models and textures, physics, player vehicle and cockpit
src/game/traffic/   AI traffic, signals and pedestrians
src/game/camera/    camera rig
src/game/nav/       GPS navigator
src/game/missions/  game modes
src/game/audio/     procedural audio
src/game/input/     keyboard, gamepad and touch
src/game/Game.ts    orchestrator / main loop
src/ui/             React menus, garage, HUD, pause menu, settings, screens
src/ui/kit.tsx      design-system components and keyboard layers
src/ui/map/         cached map tiles, glyphs (minimap + full map)
```
