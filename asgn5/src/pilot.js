import * as THREE from 'three';
import { paint, ball, place, column, rod } from './shapes.js';
import { pilotMaterial, createFigure } from './figures.js';
import { createSidecar, createMount } from './sidecar.js';
import { addCompanion, updateCompanion } from './companions.js';

// The one who flies the plane, a small blob with a flying cap. The companion sits in a sidecar on the lower wing, see
// companions.js. They're made of simple shapes. +Z is the front, like for the airplane.
//
// Everything is measured on plane.obj, so nothing goes through it. The seat of the cockpit has room for 0.18 between its
// armrests, from the backrest at z = -0.28 to the steering wheel at z = -0.11. The windshield is in front of z = -0.13.
// The body fits into that and never moves. The head is above it, and turns around its own middle

//===============================================
// Configuration
//===============================================
// From far away they're only a few pixels, so every color is far from its neighbors and from the red of the plane
const BLOB = 0x74ecce, CAP = 0x2f3b66, LINING = 0xf3e3c0, STRAP = 0x6b4630, LENS = 0xaee6f5, SCARF = 0xffd166, INK = 0x2a2230, CHEEK = 0xf2a3a0;

const PILOT = {
    head: [0, 0.378, -0.305], size: 0.168,
    seat: [0, 0.035, -0.192], hips: 0.07, waist: [0, 0.122, -0.213], shoulders: [0, 0.164, -0.262], neck: [0, 0.195, -0.305]
};
// Of the cap, compared to the head. Angles are measured from its top. It sits a bit toward the back
const CAPSIZE = 1.08, CAP_EDGE = 1.32, CAP_TILT = -0.12, GOGGLES = 0.9;
const RIBBON = { parts: 6, start: [0.1, 0.175, -0.33], length: 0.4, width: 0.1, drift: 0.12 };  // The end of the scarf in the wind
const LEAN = 0.16, LOOK = 0.4;                              // Into a turn, compared to the plane
const CALM = 4;                                             // How quickly they follow it

//===============================================
// Models
//===============================================
function createPilot() {
    const { seat, hips, waist, shoulders, neck, size: s } = PILOT;
    const body = [
        paint(column(seat, hips, waist, hips * 1.2), BLOB),
        paint(place(ball(0.118, 2).scale(1.05, 0.356, 1), ...shoulders), BLOB),
        // The scarf is right under the middle of the head, so the head rests on it however it turns
        paint(place(new THREE.TorusGeometry(0.085, 0.034, 8, 12).rotateX(Math.PI / 2), ...neck), SCARF)
    ];
    for (const side of [-1, 1]) {
        // Arms that reach for the steering wheel
        const hand = [side * 0.085, 0.222, -0.127];
        body.push(paint(rod([side * 0.108, 0.172, -0.215], hand, 0.022), BLOB), paint(place(ball(0.026), ...hand), BLOB));
    }

    const head = [paint(ball(s, 2), BLOB)];
    for (const side of [-1, 1]) {
        // Eyes with a bit of light in them, and cheeks
        head.push(paint(place(ball(s * 0.15).scale(1, 1.15, 0.8), side * s * 0.36, s * 0.04, s * 0.92), INK));
        head.push(paint(place(ball(s * 0.05).scale(1, 1, 0.35), side * s * 0.36 - s * 0.05, s * 0.12, s * 1.015), LINING));
        head.push(paint(place(ball(s * 0.14).scale(1.1, 0.7, 0.4).rotateY(side * 0.7), side * s * 0.62, -s * 0.22, s * 0.74), CHEEK));
    }
    head.push(paint(place(new THREE.TorusGeometry(s * 0.12, s * 0.032, 4, 7, Math.PI).rotateZ(Math.PI), 0, -s * 0.12, s * 0.985), INK));

    // The cap is a part of a ball that's a bit bigger than the head, with a soft edge that covers where they meet
    const big = s * CAPSIZE, around = (angle, size) =>
        place(new THREE.TorusGeometry(big * Math.sin(angle), size, 5, 16).rotateX(Math.PI / 2), 0, big * Math.cos(angle), 0);
    const cap = [
        paint(new THREE.SphereGeometry(big, 16, 6, 0, Math.PI * 2, 0, CAP_EDGE), CAP),
        paint(around(CAP_EDGE, s * 0.09), LINING),
        paint(around(GOGGLES, s * 0.045), STRAP)
    ];
    for (const side of [-1, 1]) {
        // Flat on the cap, so they look away from its middle
        const onCap = (geometry, color) => paint(geometry.rotateX(GOGGLES).rotateY(side * 0.42), color);
        cap.push(onCap(place(new THREE.CylinderGeometry(s * 0.25, s * 0.27, s * 0.16, 10), 0, big + s * 0.03, 0), LINING));
        cap.push(onCap(place(new THREE.CylinderGeometry(s * 0.17, s * 0.17, s * 0.04, 10), 0, big + s * 0.13, 0), LENS));
    }
    head.push(...cap.map(part => part.rotateX(CAP_TILT)));
    const mesh = createFigure('pilot head', head, pilotMaterial, PILOT.head);

    // Flaps over the ears, a bit loose
    const flaps = [-1, 1].map((side) => {
        const flap = createFigure('pilot flap', [paint(place(ball(s * 0.42).scale(0.32, 1, 0.8), 0, -s * 0.36, 0), CAP)], pilotMaterial, [side * s * 1.14, s * 0.2, -s * 0.05]);
        mesh.add(flap);
        return flap;
    });
    return { body: createFigure('pilot body', body, pilotMaterial), head: mesh, flaps };
}

function createRibbon() {
    const geometry = paint(new THREE.PlaneGeometry(1, 1, RIBBON.parts, 1), SCARF);
    const mesh = new THREE.Mesh(geometry, pilotMaterial);
    mesh.name = 'scarf';
    mesh.position.set(...RIBBON.start);
    mesh.frustumCulled = false;
    // Which place along the ribbon every corner has, from 0 to 1, and which side it's on
    mesh.userData.corners = Array.from({ length: geometry.attributes.position.count }, (_, i) => [geometry.attributes.position.getX(i) + 0.5, Math.sign(geometry.attributes.position.getY(i))]);
    return mesh;
}

//===============================================
// Every frame
//===============================================
let pilot = null, ribbon = null;
let seconds = 0, time = 0, turn = 0, tilt = 0;     // time runs faster in more wind

export function addPilot(airplane) {
    pilot = createPilot();
    ribbon = createRibbon();
    const sidecar = createSidecar();
    airplane.add(pilot.body, pilot.head, sidecar, ribbon, ...createMount(airplane.children.find(child => child.isMesh).material));
    addCompanion(airplane, sidecar);
    updatePilot(1, 0, 0, 0);
}

// roll: of the plane. yawRate: how fast it turns. speed: compared to 1x
export function updatePilot(speed, roll, yawRate, deltaTime) {
    if (!pilot) return;
    const wind = Math.min(0.6 + speed * 0.2, 2), share = 1 - Math.exp(-CALM * deltaTime);
    seconds += deltaTime;
    time += deltaTime * (5 + wind * 5);
    turn += (yawRate - turn) * share;
    tilt += (roll - tilt) * share;

    // It looks where it's going, and keeps its head up in a turn
    pilot.head.rotation.set(0.03 * Math.sin(time * 0.31), turn * LOOK, -tilt * LEAN);
    pilot.flaps.forEach((flap, i) => {
        flap.rotation.set(0.2 + 0.12 * wind + 0.08 * Math.sin(time * 0.9 + i * 2), 0, (i ? 1 : -1) * (0.2 + 0.07 * Math.sin(time * 0.8 + i)));
    });

    // Waves run along the scarf, and the end of it swings to the outside. It stays left of the fin
    const { position } = ribbon.geometry.attributes;
    ribbon.userData.corners.forEach(([along, side], i) => {
        const wave = Math.sin(time - along * 5.5) * 0.04 * along, swing = RIBBON.drift * along + Math.sin(time * 0.37 - along * 2) * 0.03 * along - turn * 0.03 * along * along;
        position.setXYZ(i, swing + side * RIBBON.width / 2 * (0.75 + along * 0.35), wave + along * 0.05 * wind + side * 0.018 * Math.sin(time * 0.7 - along * 4), -along * RIBBON.length);
    });
    position.needsUpdate = true;

    updateCompanion({ seconds, time, wind, turn: turn * LOOK, lean: -tilt * LEAN });
}
