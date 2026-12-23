// Single source of truth shared by every module. flight/ writes it; everyone else reads it.
import { Quaternion, Vector3 } from 'three'

export function createAircraftState() {
  return {
    // kinematics (double precision ECEF)
    position: new Vector3(), velocity: new Vector3(), quaternion: new Quaternion(), angularVelocity: new Vector3(), // body rad/s
    lat: 0, lon: 0, altitude: 0, agl: 0,           // metres MSL / above ground
    heading: 0, pitch: 0, bank: 0,                 // degrees
    alpha: 0, beta: 0, gLoad: 1, verticalSpeed: 0, // deg, deg, g, m/s
    tas: 0, keas: 0, mach: 0, groundSpeed: 0, dynamicPressure: 0, // m/s, KEAS knots, -, m/s, Pa
    oat: 288, tit: 288, skinTemp: 288,             // K: ambient, total, representative skin
    // controls, all smoothed actuator positions
    elevon: { left: 0, right: 0 },                 // -1..1, + = trailing edge up
    rudder: 0,                                     // -1..1, + = nose right
    throttle: 0,                                   // 0..1 dry range 0..0.8, >0.8 afterburner
    engines: [0, 1].map(() => ({ running: true, n1: 0, burner: 0, egt: 0, fuelFlow: 0, spike: 0, bypass: 0, unstart: 0 })), // burner/spike(0 fwd..1 aft)/unstart 0..1
    gear: 1, gearTarget: 1, gearCompression: [0, 0, 0], wheelSpeed: 0, brakes: 0, chute: 0, // gear 0 up..1 down; [nose,left,right] metres
    fuel: 36000, mass: 60000, cg: 0.2,             // kg, kg, fraction MAC
    canopy: 0, lights: { nav: true, strobe: true, landing: false },
    onGround: true, crashed: false, crashReason: '', stalled: false,
    autopilot: { enabled: false, mode: '', altitude: 0, heading: 0, mach: 0 },
    warnings: [],                                  // strings, most important first
    timeScale: 1
  }
}
