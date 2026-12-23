# HABU: SR-71 simulator, module contracts

Browser-only WebGL2, plain ES modules, three r187, postprocessing 6.39, @takram/three-{geospatial,atmosphere,clouds}. No React, no TypeScript, no new npm deps without a strong reason. Quality bar: this must look like a modern commercial flight sim, not a tech demo, and hold 60 fps on an Apple M5 at ~1600x900.

## Conventions (read src/core/*.js first; do not edit core)
- Units SI, metres, radians internally unless a name says degrees. World axes == ECEF axes; `world = ecef - world.origin` (floating origin, core/world.js, rebases every ~8 km). "Up" is NOT +Y globally. Anything placed on Earth: keep an ECEF anchor in doubles, set `object.position = world.toWorld(anchor)` in update()/onRebase, orient with `mapFrameQuaternion(lat,lon)` (local +X east, +Y up, -Z north).
- Aircraft body frame: nose -Z, right wing +X, up +Y, origin at the CG, metres.
- Shared state object: core/state.js. flight/ writes, everyone else only reads.
- Renderer: `logarithmicDepthBuffer: true`, near 0.3, far 5e7, camera in world space. EVERY custom ShaderMaterial must include the `logdepthbuf_pars_vertex/logdepthbuf_vertex/logdepthbuf_pars_fragment/logdepthbuf_fragment` chunks and `#include <common>`, or it will sort wrongly. Beware float32: build geometry relative to a nearby centre.
- Rendering is forward HDR, linear, then post (sky module) does clouds, aerial perspective, bloom, lens, AgX, SMAA. Materials output radiance in takram "scene units": outgoing = albedo/PI * irradiance. Emissive must be HDR (runway lights, burners) but remember exposure is ~10 (a white sunlit wall is ~0.05-0.1 linear before exposure).
- Lighting: `src/sky/lighting.js` (currently a stub with FINAL signatures, swapped for the real one). MeshStandard/PhysicalMaterials: pass through `patchMaterial(mat)`; they are lit by one sun DirectionalLight + scene.environment. Custom shaders: include LIGHTING_PARS_GLSL + spread lightingUniforms. Casters set `castShadow = true`. Do not add your own lights except small local ones, and avoid PointLight/SpotLight where an emissive + sprite would do (landing light: one SpotLight max).
- Transparent effects (plume, contrail, glow): additive or premultiplied, depthWrite false.
- Every module exposes `dispose`-free simple objects: `{ group|scene objects, update(dt, ctx) }`. `ctx = { dt, time, state, world, camera, renderer, scene, globe, sky, view }`.
- No per-frame allocation in hot paths. Merge/instance static geometry: total draw calls budget: aircraft <= 60, airfield <= 60, globe <= 250.

## Module APIs (exact names)
- `src/globe/index.js`: `createGlobe({ renderer, world, scene }) -> { group, update(ctx), heightAt(lat, lon) -> metres (best loaded LOD, sync), preload(lat, lon, radiusM) -> Promise, addFlatten({ polygon:[[lat,lon],...], height, blend }) , addMask({polygon}) , stats, progress }`. addFlatten forces terrain height inside the polygon with a smooth `blend`-metre skirt outside.
- `src/sky/index.js`: `await createSky({ renderer, scene, camera, world }) -> { update(ctx), render(dt), setSize(w,h), setTime(Date), advanceTime(sec), setWeather(presetName), weather, presets, setQuality('low'|'medium'|'high'|'ultra'), sunDirection (ECEF unit), sunElevation, exposure, windAt(altitudeM)->{east,north} m/s, turbulence 0..1, flash }`. `render()` runs the full composer.
- `src/aircraft/index.js`: `createAircraft({ renderer }) -> { group, update(ctx), cockpitEye:Vector3 (body frame), setCockpitView(bool), effects (group in WORLD space for contrail/shock) , contactPoints:[nose,left,right] Vector3 body frame at full extension }`.
- `src/airfield/index.js`: `createAirfields({ world, globe, renderer }) -> { group, update(ctx), runways:[{ id, airport, name, lat, lon, heading, length, width, elevation, threshold:{lat,lon} }], spawns }`. Calls globe.addFlatten at construction.
- `src/flight/index.js`: `createFlight({ state, globe, airfields, sky }) -> { update(dt), reset(spawn), controls, input, autopilot }`; `src/flight/input.js` keyboard map is the only place keys are bound: exports `KEYMAP` ([{code,label,action,group}]) used by the UI for help.
- `src/ui/index.js`: `createUI({ root, state, flight, sky, airfields, onAction }) -> { update(ctx), showMenu(), hideMenu(), setLoading(p,text), toast(msg) }`.
- `src/cockpit/index.js`: `createCockpit({ renderer }) -> { group (body frame), update(ctx) }`, visible only in cockpit view.
- `src/audio/index.js`: `createAudio() -> { start(), update(ctx), setMuted(b), cue(name) }`, all WebAudio-synthesised.

## Ownership and working rules
- Touch only your own directory, `dev/<yours>.html|js`, and `public/<yours>/`. Never edit core, another module, package.json or vite.config.js; report a needed change instead. No git.
- A Vite dev server already runs at http://localhost:5199 (no HMR). Do not start another. Make a harness page `dev/<module>.html` with its own renderer (logarithmicDepthBuffer, AgX tone mapping, exposure 10) that sets `window.__ready = true`, and takes URL params for camera angles.
- LOOK at your work: `node tools/shot.mjs "http://localhost:5199/dev/<module>.html?..." .shots/<module>/<name>.png --profile <module>` then Read the PNG. Iterate on what you see until it is genuinely good from several angles. Fix every console error.
- Research real reference data (WebSearch / web-fetch) where accuracy matters. Use only data/assets that are public domain or permissively licensed, keep the attribution text, and do not download 3D models or textures of the aircraft: model it procedurally.
- Final report: under 250 words. What exists, deviations from the contract, known weaknesses, attribution strings.

## Actions (integration contract, final)
`src/flight/input.js` exports KEYMAP and a singleton-style `createInput(target=window) -> { on(action, fn), axis(name), enabled, attach(), detach(), releaseAll() }`; `flight.input` is that object. The integrator listens to these named actions (edge-triggered): `view.next view.chase view.cockpit view.orbit view.flyby view.wing view.tail view.recenter weather.next time.forward time.back menu map help pause reset hud.toggle mute`. Continuous camera axes (-1..1): `camX camY camZoom`. Everything about flying (gear, brakes, chute, lights, autopilot, warp -> state.timeScale) is handled inside flight/.
While a menu is open the integrator sets `flight.input.enabled = false`; the UI's `handleKey(event)` is always offered the event first and returns true if consumed.

`createUI({... onAction})` calls `onAction(a)` with one of:
`{type:'start', spawn, utc?, weather?}` `{type:'resume'}` `{type:'restart'}` `{type:'menu'}` `{type:'weather', name}` `{type:'time', utc}` (Date) `{type:'quality', value}` `{type:'assists', value:boolean}` `{type:'mute', value:boolean}` `{type:'teleport', lat, lon, altitude, heading, speed}`.
UI object: `{ update(ctx), showMenu(), hideMenu(), showPause(), showHelp(), toggleHelp(), toggleMap(), toggleHud(), showCrash(reason, stats), setLoading(p,text), toast(msg), handleKey(e), isOpen (boolean: any overlay that should stop flight input), pausesSim (boolean) }`.
`flight` also has: `assists` (boolean, settable), `nav`, `objectives`, `stats {topMach, topAltitude, distance, time}`, `on(event, fn)` for `touchdown{verticalSpeed} crash{reason} unstart{side} objective{id} liftoff`.

## addFlatten slope extension (approved)
`globe.addFlatten({ polygon, height, blend, plane?: { lat, lon, east, north } })`. With `plane`, target height = `height + east*E + north*N`, where `E = (lon-plane.lon)*DEG*cos(plane.lat)*6378137`, `N = (lat-plane.lat)*DEG*6378137`, and east/north are dimensionless slopes. Without it, constant height as before. The globe sets `globe.supportsFlattenPlane = true`. heightAt() and the rendered mesh must both follow the plane. Overlapping flattens: later calls win inside their polygon, skirts blend from the already-flattened surface.
