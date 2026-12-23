// Start points. Ground starts are resolved against the baked runways so they always sit on the paint.
import { greatCircle } from '../core/geo.js'

const FT = 0.3048
const offset = (lat, lon, brg, d) => { // short distances only
  const b = brg * Math.PI / 180, R = 6371000
  return { lat: lat + d * Math.cos(b) / R * 57.29578, lon: lon + d * Math.sin(b) / (R * Math.cos(lat / 57.29578)) * 57.29578 }
}

export function buildSpawns(runways, fields) {
  const rw = id => runways.find(r => r.id === id)
  const line = (id, rid, name, description, extra) => {
    const r = rw(rid), p = offset(r.threshold.lat, r.threshold.lon, r.heading, 45)
    return { id, name, description, airport: r.airport, lat: p.lat, lon: p.lon, altitude: fields.heightAt(r.field, p.lat, p.lon), heading: r.heading, speed: 0, onGround: true, gear: true, ...extra }
  }
  const final = (id, rid, dist, name, description, extra) => {
    const r = rw(rid), p = offset(r.threshold.lat, r.threshold.lon, r.heading + 180, dist)
    return { id, name, description, airport: r.airport, lat: p.lat, lon: p.lon, altitude: r.elevation + (dist + 330) * Math.tan(3 * Math.PI / 180), heading: r.heading, speed: 108, pathAngle: -3, onGround: false, gear: true, fuel: 9000, ...extra }
  }
  const air = (id, name, description, lat, lon, altitude, heading, speed, extra) => ({ id, name, description, lat, lon, altitude, heading, speed, onGround: false, gear: false, ...extra })
  const ramp = fields.ramp
  return [
    line('groom-14L', 'KXTA-14L', 'Groom Lake, runway 14L', 'Lined up on 12,000 ft of runway at the edge of the dry lake. Morning light, light wind.', { utc: '2026-05-14T15:20:00Z', weather: 'scattered' }),
    line('groom-32R', 'KXTA-32R', 'Groom Lake, runway 32R', 'Departure over the lakebed, towards Bald Mountain.', { utc: '2026-05-14T23:40:00Z', weather: 'clear' }),
    { id: 'groom-ramp', name: 'Groom Lake, south hangars', description: 'On the taxi line outside the Oxcart-era hangars. Hangar 11 is open; the runway is a long taxi east.', airport: 'KXTA', ...ramp, speed: 0, onGround: true, gear: true, utc: '2026-05-14T14:30:00Z', weather: 'clear' },
    final('groom-final', 'KXTA-32R', 10000, 'Groom Lake, 10 km final', 'On the glideslope for 32R with the gear down.', { utc: '2026-05-15T01:20:00Z', weather: 'scattered' }),
    final('groom-night', 'KXTA-32R', 10000, 'Groom Lake, night approach', 'Same approach in the dark. Two white, two red.', { utc: '2026-05-30T05:30:00Z', weather: 'clear' }),
    air('cruise', 'Mach 3.2 over Nevada', 'Level at 80,000 ft in full cruise.', 38.6, -117.4, 80000 * FT, 118, 945, { fuel: 24000, utc: '2026-05-14T18:30:00Z', weather: 'scattered' }),
    line('beale', 'KBAB-15', 'Beale AFB, runway 15', 'Home of the 9th Strategic Reconnaissance Wing.', { utc: '2026-04-20T16:00:00Z', weather: 'scattered' }),
    line('edwards', 'KEDW-05R', 'Edwards AFB, main runway', '15,000 ft of concrete beside Rogers Dry Lake.', { utc: '2026-06-10T14:00:00Z', weather: 'clear' }),
    line('palmdale', 'KPMD-25', 'Palmdale Plant 42, runway 25', 'Where the Blackbirds were assembled.', { utc: '2026-06-10T15:30:00Z', weather: 'clear' }),
    line('kadena', 'RODN-05R', 'Kadena AB, runway 05R', 'Detachment 1, Okinawa: the original Habu nest.', { utc: '2026-07-03T22:30:00Z', weather: 'broken' }),
    line('mildenhall', 'EGUN-10', 'RAF Mildenhall, runway 10', 'Detachment 4 on a grey East Anglian morning.', { utc: '2026-10-08T08:30:00Z', weather: 'overcast' }),
    line('eielson', 'PAEI-14', 'Eielson AFB, runway 14', 'Low winter sun in the Tanana valley.', { utc: '2026-02-20T21:00:00Z', weather: 'clear' }),
    air('canyon', 'Grand Canyon, low pass', 'Below the rim, following the Colorado west.', 36.105, -112.09, 1750, 292, 245, { fuel: 14000, utc: '2026-05-14T00:30:00Z', weather: 'scattered' }),
    air('alps', 'The Alps', 'Past Mont Blanc towards the Matterhorn.', 45.80, 6.70, 5200, 78, 270, { fuel: 15000, utc: '2026-02-12T08:30:00Z', weather: 'clear' }),
    air('himalaya', 'Himalaya', 'Level with the summits, Everest ahead.', 27.72, 86.62, 9400, 28, 290, { fuel: 15000, utc: '2026-11-02T03:00:00Z', weather: 'clear' }),
    air('tokyo', 'Night over Tokyo', 'City lights from Sagami Bay to the Kanto plain.', 35.30, 139.45, 7600, 38, 280, { fuel: 15000, utc: '2026-11-14T11:00:00Z', weather: 'clear' }),
    air('fuji', 'Mount Fuji at dawn', 'Climbing out past the summit at first light.', 35.17, 138.60, 5200, 40, 260, { fuel: 15000, utc: '2026-01-06T22:10:00Z', weather: 'cirrus' }),
    air('norway', 'Norwegian fjords', 'Down the Geirangerfjord under a low sun.', 62.17, 6.75, 2300, 128, 250, { fuel: 14000, utc: '2026-04-18T16:30:00Z', weather: 'scattered' }),
    air('barents', 'Barents Sea run', 'The Kola Peninsula off the right wing at Mach 3.', 71.6, 28.0, 79000 * FT, 105, 900, { fuel: 24000, utc: '2026-06-21T20:00:00Z', weather: 'broken' })
  ]
}
export { greatCircle, offset }
