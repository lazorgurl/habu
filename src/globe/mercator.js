// Web-mercator tile maths + WGS84 constants. No three.js here: also imported by the workers.
export const DEG = Math.PI / 180
export const WGS_A = 6378137.0
export const WGS_F = 1 / 298.257223563
export const WGS_E2 = WGS_F * (2 - WGS_F)
export const CIRC = 2 * Math.PI * WGS_A
export const MAX_LAT = 85.0511287798066
export const GRID = 64                 // quads per tile side
export const NV1 = GRID + 1
export const NVERT = NV1 * NV1 + 4 * NV1 // surface + skirts
export const NRM = 128                 // normal/height texels per tile side
export const IMG = 256

export const lonOf = (x, n) => x / n * 360 - 180
export const latOf = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / DEG
export const mercX = lon => (lon + 180) / 360
export const mercY = lat => {
  const s = Math.sin(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG)
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)
}

// Land below sea level that must not be flooded: [latS, latN, lonW, lonE, waterLevel | null].
// Inside a box the height field alone never makes water; only blue imagery on dead-flat ground does.
export const DEPRESSIONS = [
  [35.4, 37.2, -117.6, -116.2, null],  // Death Valley
  [32.3, 34.0, -116.6, -115.0, null],  // Salton Sea / Imperial Valley
  [28.5, 33.6, 34.9, 36.2, null],      // Dead Sea / Jordan rift (Gulf of Aqaba north end is < 0.2 deg of it)
  [28.3, 30.8, 25.0, 30.6, null],      // Qattara
  [11.0, 15.2, 39.8, 41.4, null],      // Danakil
  [11.4, 11.9, 42.2, 42.7, null],      // Lac Assal
  [42.0, 43.5, 88.0, 90.6, null],      // Turpan
  [36.4, 49.5, 46.4, 55.2, -28],       // Caspian and its depression
  [51.4, 53.4, 4.6, 7.2, null],        // Dutch polders
  [52.3, 53.1, -0.3, 0.4, null],       // Fens
  [-29.8, -27.2, 136.2, 138.6, null],  // Kati Thanda-Lake Eyre
  [33.4, 34.8, 5.8, 8.4, null],        // Chotts
  [-50.0, -49.2, -68.8, -67.9, null],  // Laguna del Carbon
  [-42.8, -42.2, -64.4, -63.7, null],  // Valdes salinas
  [22.8, 24.6, -15.4, -14.0, null]     // Sebkha Tah
]
