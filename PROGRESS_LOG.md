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

### Roads aur buildings (22 Dec 2026) — ho gaya
- **Footpath + curb** (`src/game/world/streets.ts`, naya file; `ChunkBuilder.ts`): har sadak ke dono taraf 20 cm oonchi footpath (main road 3.2 m, baqi 2.0–2.6 m), sadak ki taraf kerb. Main roads (t ≤ 3) par kerb peela-kaala painted.
- **Junctions**: gol discs ki jagah sadkon ke hisaab se asphalt ki shakal, kone gol (main road 5 m, baqi 3 m radius), konon par bhi footpath/kerb.
- **Physics**: `World.footpathAt` / `groundHeight` — gaari footpath par chadhe to 0.2 m oopar; junction ke asphalt par nahi. Pedestrians aur bijli ke khambe footpath ki unchai par.
- **Textures lag gaye**: asphalt (normal + roughness ke saath), footpath par concrete pavers, kerb par concrete (`World.ts` → `createMaterials`).
- **Buildings**: har type ke 3 style (pehle 2): purana bungalow (hari grille + jaali), purana apartment (balcony par kapre, AC units), Karachi plaza (tiles, grille). Neela glass hata kar grey-hara tinted glass. Glass curtain wall ab sirf 40 m+ towers par.
- Dukaan ke board ka ulta (mirror) text theek kiya.
- FPS (Intel UHD 730): Low ~105–110, High ~36 (traffic rok kar) — pehle jaisa.
- Baqi: corner kerbs physics mein flat hain; roundabout ke andar ke islands abhi bhi ret (sand) hain; median curb nahi bana.

### Pedestrians — asli 3D log (22 Dec 2026) — ho gaya
- Model pack: "20 NPC Characters Pack - Lowpoly" (Sketchfab, author ANTISEMITIC, **CC-BY-4.0** → Credits mein naam aur link zaroori, laga diya). Original file: `C:\Users\Ahmed Ali\Downloads\glb\20_npc_characters_pack_-_lowpoly.glb`.
- Pack mein skeleton/animation nahi hai, sab T-pose mein. Naya script `scripts/add-npcs.mjs` (`npm run people:add -- <pack.glb> --tris=3500`):
  bazu neeche kar deta hai (kandhe par ghuma kar), har character ~3.5k triangles, sab textures ka ek WebP atlas, `_LIMB` attribute (bazu/taang weight, kandha/hip height).
  Output: `public/models/people/people.glb` (1.65 MB) + `people.json` (credit/licence/source).
- Game: `src/game/world/people.ts` (loader + walk shader), `TrafficSystem.ts` (har character ka ek InstancedMesh). Chalne ka animation vertex shader mein: taangein hip par, bazu kandhe par ulti taraf jhoolte hain; walk phase instance matrix ki khaali neeche wali row mein jata hai. Shadow ke liye alag depth material.
- Pedestrians ab sirf footpath wali sadkon par spawn hote hain, footpath ke beech chalte hain, aur sirf footpath par rukte hain (junction ke beech khade nahi hote).
- Model load na ho to purana capsule figure fallback.
- FPS (Intel UHD 730, frame rok kar naapa): Low par log ~0.6–1.7 ms/frame lete hain (~120 → ~105 FPS); High par farq noise ke andar.
- Baqi: kapre Western hain (pack mein American police, "Los Santos" shirt waghera); Karachi ke liye shalwar kameez/dupatta wale models baad mein add karne hain. Chehre 256 px atlas mein thore dhundle.

### Poora Karachi map (23 Dec 2026)
- Naya region `karachi` (scripts/regions.mjs): ek seamless map, 7 districts — dha-clifton, shahrah-e-faisal, saddar, gulshan, north-nazimabad, korangi, keamari (~22 × 20 km). Game `karachi` load karta hai agar `public/map/karachi` ho, warna `dha-clifton`.
- Public Overpass servers overloaded the (502/504), is liye naya `scripts/osm-extract.mjs` (`npm run map:extract -- data/osm/pakistan-latest.osm.pbf karachi`): Geofabrik ki Pakistan file (159 MB, `data/osm/`, git-ignored) se har district ka raw data 11 s mein. Phir `npm run map:build -- karachi` (6 s). `osm-pbf-parser` devDependency.
- `fetch-osm.mjs` ab district-wise, chhote tiles, 4 mirrors, `--build` se har district ke baad rebuild. `build-map.mjs` sirf finished districts (done.json) leta hai; DHA-Clifton zaroori.
- Result: 45.5k roads, 168k nodes, 106k buildings, 199 signals, 11.5k POIs, 2870 chunks (21 MB) + index 8.9 MB. Naye landmarks: Mazar-e-Quaid, Empress Market, Frere Hall, Merewether Tower, Port Grand, Karsaz, Millennium Mall, Lucky One Mall (OSM match), Tariq Road / Hill Park / National Stadium / Airport waghera approximate.
- Perf fix: global areas (bade parks) ke darakht poore shehar par ek InstancedMesh the, kabhi cull nahi hote the → 400 m tiles + wahi vegetation LOD. Teen Talwar par 26 → 33–35 FPS (High, UHD 730); 8 teleports ke baad bhi heap ~420–455 MB (GC ke baad), koi leak nahi. Load ~12–15 s (zyadatar shader compile + car models).
- Location menu: "Not in this build" sirf map se bahar wale areas (Malir, Landhi, Orangi...). Overview map raster ~8 MP tak cap.
- Baqi: `public/map/dha-clifton` (5 MB) ab fallback hai, hataya ja sakta hai. dist ~95 MB (car models ~40 MB) — Vercel ke liye car models halke karna behtar.

### Player ka mocap character (23 Dec 2026)
- Quaternius Universal Animation Library (CC0) lagayi. Naya `scripts/add-rig.mjs` (`npm run people:rig -- <npc pack.glb> <UAL1_Standard.glb>`): har NPC par library ka 65-bone skeleton fit (height, baazu ki line, taangon ka faasla), skin weights body ke hisse se (baazu/taang/dhad, joints par blend). Output `public/models/people/rig/`: `anims.glb` (198 KB: idle, walk, jog, sprint, jump), `npc01..20.glb` (~7000 tris, apna 1024 texture, 160–350 KB), `rig.json`.
- `src/game/player/rig.ts` load karta hai; `OnFoot.ts` mein AnimationMixer: walk↔jog speed se blend, ek hi cycle distance se aage barhta hai (paon nahi phisalte), dono loops left-foot-forward par synced. Idle ka wide "ready stance" 60% seedha kiya (`relaxStance`). WALK 1.35 m/s, RUN 5.4 m/s.
- Jump: Space (handbrake key) / gamepad X, ~0.65 m, hawa mein Jump_Loop, utarne par Jump_Land; ledge par jump karke chadh sakta hai; 0.5 m se zyada oonchai se girna = fall.
- Rig na mile to purana shader-walk fallback. Street NPCs abhi bhi shader walk par hain (sainkron skinned meshes mehnge).
- Credits mein "Animations" row, README mein section.

### Chaal realistic (23 Dec 2026)
- NPC pack mein rig/animation nahi hai, is liye walk vertex shader mein hi hai (`people.ts` `patchWalk`): ab kohni (elbow) mudti hai, ghutna (knee) swing ke waqt zyada mudta hai, kandhe/kamar ka twist, torso ka lean, idle par saans (breathing).
- Run mode (instance matrix `[11]` = run 0..1): lambe qadam, arms 90° mude, aage jhukna, pair peeche kick. `[15]` = 1 + breath*0.5.
- `OnFoot.ts`: run blend speed se (2→4.2 m/s), stride 1.45→2.9 m, walk mein hip drop + side sway, run mein bounce, turn par halka bank; rukne par qadam poora karke paon jodta hai.
- Asli mocap ke liye: Quaternius Universal Animation Library (CC0) — rigged character chahiye, user ko itch.io se download karna hoga.

### Paidal character (23 Dec 2026) — basic version ho gaya
- Naya `src/game/player/OnFoot.ts`: player ka apna character (people pack ke 20 models mein se, pause menu → Game → Character). WASD camera ke hisaab se chalna (1.6 m/s), Shift se bhaagna (5.4 m/s, lambi stride, aage jhukna), kerb par chadhna, buildings/poles/trees/cars se takkar (deewar ke saath phisalta hai), samundar mein nahi jata.
- F: car ruki ho (< 9 km/h) to driver ke darwaze (RHD, daayan) se utarna; jagah na ho to doosri taraf/peeche/aage. Car handbrake par khari rehti hai, engine band. Car ke paas F se wapas baithna. Petrol pump par F pehle refuel karta hai (agar kuch lena ho).
- Camera: over-the-shoulder third person (`CameraRig.updateFoot`), mouse se ghoomta hai, wheel se door/qareeb, deewar se andar aata hai, 1.5 s mouse na hile to chalne ki taraf ghoom jata hai.
- Traffic paidal player ke liye rukta hai; minimap par khari car ka safed nishan; HUD par speedometer chhup jata hai, "Get in" prompt aata hai.
- Abhi nahi: traffic ki gaari cheen-na, darwaza kholne ki animation, koodna, NPCs se baat.

### Raat, traffic turning, cursor (23 Dec 2026) — ho gaya
- **Raat**: Low par streetlamps ki real lights 0 hoti hain, is liye sadak kaali thi. Ab har lamp ke neeche ek instanced "light pool" (additive glow disc, 1 draw call, 200 tak; jin lamps par real light hai unhein chhor kar). Raat ko asphalt ka rang 2.3x (`World.setNight`), hemi fill zyada aur kam neela, headlights lambi/chauri.
- **Traffic turning**: gaariyan pehle seedhi lines par chalti thin aur node par jump/jhatke se murti thin. Ab har node par cubic Bezier curve (lane se lane), curve agli edge tak chalti hai (`pf/cr1/cr2`), curve mein lane change band, lane change aahista shuru/khatam (`latV`), corner ki tezi se speed (40 m aage tak dekh kar brake), pahiye asal yaw rate se murte hain. Test: 1200 frames mein position jump max 3.4 m → ~0 (noise), heading spike 214 → ~8 rad/s.
- **Cursor**: gameplay mein cursor chhupa (`body.playing`), click par pointer lock (mouse se look around), Esc lock chhorta hai aur pause menu kholta hai.

### Pedestrians ka chalna (22 Dec 2026) — ho gaya
- Naya `src/game/traffic/pedestrians.ts` (`FootpathNav`): log bilkul usi footpath geometry par chalte hain jo ChunkBuilder banata hai (mitred edges, kerb se fixed doori).
- Junction par: corner ke footpath se mur kar agli sadak par (~40%), junction ke munh par seedha sadak paar (~45%, kerb se utar kar/chadh kar, traffic rukta hai), ya wapas. Seedhi chalti sadak par aage, dead end par wapas.
- Khare sirf footpath par hote hain; gaari aaye to kerb se peeche hat-te hain, ya sadak paar karte waqt tez chalte hain. Mur-ne par smooth turn.
- Animation: ghutna (knee) mudta hai jab taang aage jhoolti hai (pair zameen se uthta hai); hips taangein phailne par neeche aate hain (pair zameen par rehte hain).
- Test (90 s simulation, 2 jagah): seedhe chalte waqt kabhi sadak par nahi; corner route par ~1% (map data mein sadak corner ke upar se shuru hoti hai).

### Dust, sun glare, raat (22 Dec 2026) — ho gaya
- **Dust/smoke**: tyre smoke har aam mor par nikalta tha (saamne ke pahiyon ka slip bhi gina jata tha), aur puff har frame compound hokar ~60x bara (~50 m) ho jata tha. Ab `VehiclePhysics.smoke` sirf asli sliding (drift, wheelspin, handbrake) par, aur puff seedha ~2.5x tak barhta hai (`PlayerVehicle.ts` → `Smoke`).
- **Sun saamne**: Sky shader ka sun disc HDR mein bohot roshan tha, bloom poori screen safed kar deta tha. Ab sky ki roshni 2.5 par cap (`Environment.ts` → `tameSky`).
- **Raat**: hemisphere light, chaand, night exposure aur fog colour barhaye; headlights zyada roshan aur door tak (`PlayerVehicle.ts`). Low par street lamps ki asli lights ab bhi nahi hain (performance), sirf ambient se.

### Audit mein mili problems (abhi fix karni hain)
1. ~~**Bara safed/grey mesh** / junction discs~~ — theek ho gaya (upar dekhein).
2. ~~**Pedestrians capsules hain**~~ — asli 3D log lag gaye (upar dekhein). Bike/rickshaw riders abhi bhi capsules (`VehicleModel.ts` → `riderGeom`).
3. **Daylight overexposed / hazy**: `Environment.ts` (fog, lights) aur `PostFX.ts` (exposure, grade) check karne hain.
4. **Camera wide-angle**: chase FOV 62–76° aur car ke bohat qareeb (`src/game/camera/CameraRig.ts` line ~97 aur ~115). Target: ~55° FOV, distance car ki length ke hisaab se.
5. ~~Buildings ek jaisi blue windows wali boxes~~ — 9 facade styles, tinted glass (upar dekhein). Shakal abhi bhi seedhe dabbe hain (balconies/setbacks geometry mein nahi).
6. Traffic: har gaari ~15 alag meshes → zyada draw calls.

## Baqi kaam (TODO), isi tarteeb se

1. **Gaariyon ke 3D models (abhi chal raha hai)**: har car ke liye asli model download karke `npm run car:add -- <id> <file>` chalana (README → "Real 3D car models"). Model loader, optimiser script aur asli naam ho chuke hain. **12 cars ke models shamil hain** (Cheetah GT aur Indus Hyper ab bhi procedural). Baqi masle: Yaris ka model hatchback hai aur uske pahiye adhoore hain (behtar Yaris ATIV/Vios sedan model chahiye); Cultus aur Alto ka paint texture mein hai is liye garage colour nahi lagta (Cultus ki lights bhi control nahi hoti); Civic left-hand-drive model hai; Corolla aur Tucson ke licence non-commercial hain; Mehran, Sportage, Hilux, Fortuner ki traffic copies ~100–130k triangles hain (asli GPU par FPS check karna hai). Phir bus, truck, rickshaw, qingqi, bike ko bhi naye style mein banana (abhi purane box models hain).
2. ~~**Footpath + curb + junctions**~~ — ho gaya, sirf median curb baqi (`ChunkBuilder.ts`):
   - Road edge par 15 cm uncha curb, phir paver footpath strip (poori slab nahi).
   - Junction corners par curved curb, junction ka asphalt polygon (discs ki jagah).
   - One-way dual carriageway par andar ki taraf median curb.
   - Physics: `World.groundHeight` mein footpath ki height, taake gaari footpath mein na dhanse; pedestrians ki height footpath ke barabar.
3. ~~**Textures lagana**~~ — road/footpath/kerb par lag gaye; ground aur grass abhi baqi: `public/textures/*` ko road/footpath/curb/ground/grass materials mein lagana (`World.ts` → `createMaterials`, `shaderMods.ts` → `roadMod`/`groundMod`), normal + roughness maps ke saath. Loading ke liye `TextureLoader`.
4. **Insaan (pedestrians)** — zyada-tar ho gaya (3D models + walk animation). Baqi: Pakistani kapron wale models. Purana plan: proper body (sar, chehra, torso, bazu, haath, taangein, joote), kapre: shalwar kameez, shirt + jeans, office, aurat with dupatta, topi. Skeleton animation (idle, walk, run, wait) vertex shader mein, ek InstancedMesh per variant (performance). Feet sliding nahi honi chahiye (stride length ke hisaab se phase).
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
