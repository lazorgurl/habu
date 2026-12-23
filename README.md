# HABU

**[Play it in your browser](https://lazorgurl.github.io/habu/)** (desktop with a keyboard and a real graphics card; about 30 MB to load)

![SR-71 at cruise](public/preview.jpg)

An original SR-71 flight simulator that runs entirely in the browser: real global elevation, streamed satellite imagery, physically based sky, volumetric weather and a modelled Groom Lake. Keyboard only.

## Run

    npm install
    npm run dev        # http://localhost:5199
    npm run build      # static site in dist/
    npm run preview    # http://localhost:5198

Needs a WebGL 2 browser with hardware acceleration and an internet connection (terrain and imagery stream in as you fly). The live site is the contents of `dist/` on the `gh-pages` branch.

## Fly

Enter, Enter starts at Groom Lake. Press `0` for full afterburner, hold `S` at 180 knots, then `G` for the gear. `Y` flies the climb to Mach 3.2 at 80,000 ft; `U` flies an approach and landing. `H` lists every key.

## Layout

`src/core` geodesy, floating origin, shared state · `src/globe` streamed planet · `src/sky` atmosphere, clouds, weather, post-processing · `src/aircraft` model and effects · `src/airfield` Groom Lake and other fields · `src/flight` physics, autopilot, keys · `src/audio` synthesised sound · `src/cockpit`, `src/ui`. Module contracts are in `CONTRACTS.md`. Flight tests: `node src/flight/test.mjs`.

## Data and credits

Elevation: Terrain Tiles by Mapzen on AWS (SRTM, USGS 3DEP, GMTED2010, ETOPO1 and others). Imagery: USGS The National Map (public domain); Sentinel-2 cloudless 2016 by EOX, CC BY 4.0, contains modified Copernicus Sentinel data 2016; NASA GIBS / Blue Marble / Black Marble. Airfield geometry: (c) OpenStreetMap contributors, ODbL. Coastlines: Natural Earth. Atmosphere and clouds: @takram/three-atmosphere and three-clouds, MIT. Dimensional reference: NASA EG-0075 drawings. Performance data: SR-71A-1 Flight Manual (declassified) and Col. Buz Carpenter's published figures. Fonts: Routed Gothic, Barlow Condensed, Big Shoulders Stencil, SIL OFL 1.1. Stars: Yale Bright Star Catalog, version 5. Full licence texts: [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).

Not affiliated with Lockheed Martin, the US Air Force or NASA.
