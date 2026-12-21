# Karachi Drive — Progress Log

Yeh file batati hai ke ab tak kya ho chuka hai, kya abhi adhoora hai, aur doosre PC par kaam kaise continue karna hai.
README.md mein features ki poori detail hai; yeh file sirf status aur next steps ke liye hai.

## Doosre PC par setup

```bash
git clone https://github.com/ahmedalimughal/car-game.git
cd car-game
npm install
npm run dev          # http://localhost:5173
npm run build        # production build (tsc + vite)
```

- Node.js 20+ chahiye. Koi aur install zaroori nahi.
- Map data (`public/map/`) aur textures (`public/textures/`) repo mein shamil hain.
- Map dobara banana ho to: `npm run map:fetch` phir `npm run map:build` (internet chahiye; raw OSM `data/raw/` mein aata hai, jo git mein nahi hai).
- Textures dobara download karne hon to: `node scripts/fetch-textures.mjs`.

## Mukammal ho chuka (Done)

### 1. Pehla playable version
- Vite + React 18 + TypeScript + Three.js, asli Karachi ka OSM map (DHA, Clifton, Sea View).
- Left-hand traffic, right-hand-drive gaariyan, custom car physics (120 Hz), damage, fuel, PKR economy.
- Traffic AI, signals, pedestrians, missions (Taxi, Delivery, Parking, Time Trial, Coastal, Driving School), GPS, garage, saves.
- Day/night, weather (rain, fog, dust), procedural audio.

### 2. Graphics overhaul (pehla round)
- Post-processing (bloom, tone mapping, grade), procedural facades, shopfronts, asphalt, trees, dynamic resolution.

### 3. UI/UX overhaul (GTA-style HUD) — mukammal aur tested
- Naya design system, HUD, minimap + full map, pause menu (MAP/GAME/MISSIONS/STATS/SETTINGS/CONTROLS), main menu with live 3D background, loading screen, mission intro/result/failure screens, notifications, key remapping, settings jo waqai kaam karti hain, accessibility.
- Tested: production build pass, koi console error nahi, 1280×720 se 3440×1440 tak layout theek, memory/listener leak check theek.
- Measured FPS (Intel UHD 730, 1366×768, driving): pehle 46–49, ab ~52.

## Abhi chal raha hai (In progress) — "AAA graphics / realism overhaul"

### Ho chuka is round mein
- **Gaariyon ka naya 3D model** (`src/game/vehicle/carBody.ts`, naya file):
  - Box/slab ki jagah lofted (curved) body shell: tucked sill, curved doors, rounded shoulders, crowned bonnet/roof, rounded corners, asli wheel arches.
  - Greenhouse: windscreen, side glass, roof, A/B/C pillars, rear glass, tumblehome.
  - Details: door aur bonnet seams, headlamps (dark housing ke saath), tail lamps, indicators, side repeaters, grille, bumpers, mirrors, door handles, wipers, exhaust, number plates, antenna, wheel-well liners.
  - Interior: seats, rear bench, dashboard, console, headliner, door trims.
  - Body shapes: kei (Mehran jaisi), hatch, sedan, suv, pickup (open bed ke saath), sports, van.
  - Player ki gaari LOD 0 (zyada detail), traffic LOD 1 (kam polygons).
- **Naye wheels** (`VehicleModel.ts` → `buildWheelGeoms`): lathe tyre (rounded shoulders, sidewall), steel wheel + hubcap, ya spoke alloys, brake disc.
- **Materials**: paint kam shiny (metalness 0.15), glass zyada glass jaisa, lamps reflector jaise.
- **CC0 PBR textures download ho gaye** (`public/textures/`, licence list `public/textures/manifest.json`, Poly Haven se):
  asphalt, worn road, footpath pavers, concrete, sandy ground, grass, plaster. **Abhi game mein lagaye nahi gaye** (neeche dekhein).
- Capture tool (test ke liye) screenshots leta hai: car close-ups, chase view, street, pedestrian.

### Audit mein mili problems (abhi fix karni hain)
1. **Bara safed/grey mesh**: footpath har road segment ke neeche ek bara flat slab hai (`src/game/world/ChunkBuilder.ts`, "sidewalk" wala hissa, `r.w / 2 + 2.3`). Curb nahi, aur jahan segments overlap karte hain wahan bari pale shapes banti hain. Junctions sirf gol discs hain.
2. **Pedestrians capsules hain** (`src/game/world/props.ts` → `pedestrianGeom`, `TrafficSystem.updatePedestrians`). Bike/rickshaw riders bhi capsules (`VehicleModel.ts` → `riderGeom`).
3. **Daylight overexposed / hazy**: `Environment.ts` (fog, lights) aur `PostFX.ts` (exposure, grade) check karne hain.
4. **Camera wide-angle**: chase FOV 62–76° aur car ke bohat qareeb (`src/game/camera/CameraRig.ts` line ~97 aur ~115). Target: ~55° FOV, distance car ki length ke hisaab se.
5. Buildings ek jaisi blue windows wali boxes (`src/game/render/facades.ts`, `shaderMods.ts` → `facadeMod`).
6. Traffic: har gaari ~15 alag meshes → zyada draw calls.

## Baqi kaam (TODO), isi tarteeb se

1. **Gaariyon ke 3D models (abhi chal raha hai)**: har car ke liye asli model download karke `npm run car:add -- <id> <file>` chalana (README → "Real 3D car models"). Model loader, optimiser script aur asli naam ho chuke hain. **12 cars ke models shamil hain** (Cheetah GT aur Indus Hyper ab bhi procedural). Baqi masle: Yaris ka model hatchback hai aur uske pahiye adhoore hain (behtar Yaris ATIV/Vios sedan model chahiye); Cultus aur Alto ka paint texture mein hai is liye garage colour nahi lagta (Cultus ki lights bhi control nahi hoti); Civic left-hand-drive model hai; Corolla aur Tucson ke licence non-commercial hain; Mehran, Sportage, Hilux, Fortuner ki traffic copies ~100–130k triangles hain (asli GPU par FPS check karna hai). Phir bus, truck, rickshaw, qingqi, bike ko bhi naye style mein banana (abhi purane box models hain).
2. **Footpath + curb + junctions** (`ChunkBuilder.ts`):
   - Road edge par 15 cm uncha curb, phir paver footpath strip (poori slab nahi).
   - Junction corners par curved curb, junction ka asphalt polygon (discs ki jagah).
   - One-way dual carriageway par andar ki taraf median curb.
   - Physics: `World.groundHeight` mein footpath ki height, taake gaari footpath mein na dhanse; pedestrians ki height footpath ke barabar.
3. **Textures lagana**: `public/textures/*` ko road/footpath/curb/ground/grass materials mein lagana (`World.ts` → `createMaterials`, `shaderMods.ts` → `roadMod`/`groundMod`), normal + roughness maps ke saath. Loading ke liye `TextureLoader`.
4. **Insaan (pedestrians)**: proper body (sar, chehra, torso, bazu, haath, taangein, joote), kapre: shalwar kameez, shirt + jeans, office, aurat with dupatta, topi. Skeleton animation (idle, walk, run, wait) vertex shader mein, ek InstancedMesh per variant (performance). Feet sliding nahi honi chahiye (stride length ke hisaab se phase).
5. **Lighting/exposure**: tone mapping exposure, fog density, sun/ambient balance; post-processing band karke bhi scene acha lagna chahiye.
6. **Camera**: FOV ~55°, distance ≈ 2.2 + 0.75 × car length, height ≈ 0.55 × car height + 1.0, smooth speed FOV.
7. **Street detail (vertical slice, Clifton)**: bijli ke khambe + taar, parked bikes/cars, dustbins, barriers, benches, signboards, chai stalls — sirf footpath/road edge par.
8. **Trees**: alpha-cutout patton wale trees (neem, gulmohar, palm, conocarpus) LOD ke saath.
9. **Buildings**: window patterns ki variety, kam blue glass, balconies, AC units, water tanks.
10. **Testing**: day/night/rain, cockpit, high speed, traffic, sab graphics presets; FPS, draw calls, triangles (pehle/baad); `npm run build`.
11. README update + final asset licence list.

## Kuch notes
- Test ke liye main dev server port 5180 par chalata tha (`npx vite --port 5180 --strictPort --bypass-lock`), taake aap ka 5173 wala server na ruke.
- Dev mode mein `window.__game` test hook hota hai (production build mein nahi).
- Settings, saves, keybindings `localStorage` mein hain (key `karachi-drive-save-v1`), isliye doosre PC par naya profile shuru hoga.
- Weapons, wanted level, paidal chalna, music: game mein nahi hain (README mein likha hai).
