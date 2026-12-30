import * as THREE from 'three';
import { paint, box, ball, place, column } from './shapes.js';
import { companionMaterial, createFigure } from './figures.js';
import { SIDECAR } from './sidecar.js';
import { createNameTag } from './nameTag.js';

// Who rides along in the sidecar. Everything is compared to the middle of its floor, +Z is the front. Whatever is lower
// than its edge has to fit between its walls

//===============================================
// Configuration
//===============================================
const SAVE_KEY = 'planeGameCompanion';
const INK = 0x2a2230, PINK = 0xf2a9a0;
const FUR = 0xf6e7cf, PATCH = 0xa5643a, COLLAR = 0xe0523a, TONGUE = 0xf07f8c;                           // Dog
const BLACK = 0x34303f, CUSHION = 0xf6ead2, LASHES = 0xf3dfd0, BELL = 0xffd166;                         // Cat
const GOLD = 0xf0a63c, LIGHT_GOLD = 0xf9c56c, DARK_GOLD = 0xdf9230, CREAM = 0xfff1d8, STREAK = 0x8a5228, EAR = 0xb9763c;       // Hamster

//===============================================
// Models
//===============================================
// Sits up and likes the wind
function createDog() {
    const s = 0.15, neck = [0, 0.145, -0.055];
    const body = [
        paint(column([0, 0.016, -0.06], 0.062, neck, 0.076), FUR),
        paint(place(new THREE.TorusGeometry(0.074, 0.016, 4, 10).rotateX(Math.PI / 2), ...neck), COLLAR)
    ];
    // Front paws on the edge
    for (const side of [-1, 1]) body.push(paint(place(ball(0.028).scale(0.9, 0.8, 1.3), side * 0.112, SIDECAR.height + 0.026, 0.1), FUR));

    const head = [
        paint(ball(s, 2), FUR),
        paint(place(ball(s * 0.5).scale(1, 0.75, 1), 0, -s * 0.2, s * 0.8), FUR),
        paint(place(ball(s * 0.2), 0, s * 0.03, s * 1.22), INK),
        paint(box(s * 0.28, s * 0.09, s * 0.45, 0, -s * 0.52, s * 0.95).rotateX(0.1), TONGUE)
    ];
    for (const side of [-1, 1]) head.push(paint(place(ball(s * 0.15), side * s * 0.4, s * 0.28, s * 0.86), INK));
    const mesh = createFigure('dog head', head, companionMaterial, [0, 0.285, -0.05]);

    // The ears hang from their tops
    const ears = [-1, 1].map((side) => {
        const ear = createFigure('dog ear', [paint(place(ball(s * 0.6).scale(0.34, 1.05, 0.75), 0, -s * 0.55, 0), PATCH)], companionMaterial, [side * s * 0.8, s * 0.6, -s * 0.1]);
        mesh.add(ear);
        return ear;
    });
    return {
        parts: [createFigure('dog body', body, companionMaterial), mesh],
        update: ({ time, wind, turn, lean }) => {
            mesh.rotation.set(SIDECAR.tilt - 0.1 + 0.05 * Math.sin(time * 0.43), turn + 0.15 * Math.sin(time * 0.05), lean);
            ears.forEach((ear, i) => {
                ear.rotation.set(0.6 + 0.25 * wind + 0.2 * Math.sin(time * 1.1 + i), 0, (i ? 1 : -1) * (0.4 + 0.2 * Math.sin(time * 0.9 + i * 2)));
            });
        }
    };
}


// Bends a straight column along a line. getPlace(along) returns [middle, across, up, size] for a place from 0 to 1.
// corners: from startBending
function bend(geometry, corners, getPlace) {
    const { position } = geometry.attributes, places = new Map(), corner = new THREE.Vector3();
    corners.forEach(([along, x, y], i) => {
        if (!places.has(along)) places.set(along, getPlace(along));
        const [middle, across, up, size] = places.get(along);
        corner.copy(middle).addScaledVector(across, x * size).addScaledVector(up, y * size);
        position.setXYZ(i, corner.x, corner.y, corner.z);
    });
    position.needsUpdate = true;
    return geometry;
}

function startBending(parts, sides, color) {
    const geometry = paint(new THREE.CylinderGeometry(1, 1, 1, sides, parts), color), { position } = geometry.attributes;
    const corners = Array.from({ length: position.count }, (_, i) => [Math.round((position.getY(i) + 0.5) * parts) / parts, position.getX(i), position.getZ(i)]);
    return { geometry, corners };
}

// Curled up on a cushion and asleep, with its face to the back, where the camera is. Its tail is happy
function createCat() {
    const s = 0.086, HEAD = [0.03, 0.216, -0.1], UP = new THREE.Vector3(0, 1, 0), floor = 0.11;
    const cushion = [paint(place(ball(1, 2).scale(0.106, 0.042, 0.146), 0, 0.102, 0), CUSHION)];

    // From the neck around to the back, in a ring that's so small that there's no hole in it. It lies between the walls,
    // so it's longer than wide
    const start = -0.6, end = 3.75, ring = new THREE.Vector3(0.05, 1, 0.072);
    const getBody = (along) => {
        const angle = start + (end - start) * along, across = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
        const roundEnd = Math.sqrt(Math.max(1 - Math.max((along - 0.8) / 0.2, 0) ** 2, 0));
        return [across.clone().multiply(ring).setY(0.172 - floor), across, UP.clone().multiplyScalar(0.95), (0.058 + 0.014 * Math.sin(along * 2.6)) * roundEnd];
    };
    const { geometry, corners } = startBending(16, 9, BLACK);
    bend(geometry, corners, getBody).computeVertexNormals();
    const body = createFigure('cat body', [geometry], companionMaterial, [0, floor, 0]);

    const face = [paint(ball(s, 2).scale(1.08, 0.94, 1), BLACK), paint(place(ball(s * 0.42).scale(1.15, 0.75, 0.8), 0, -s * 0.28, s * 0.72), BLACK)];
    face.push(paint(place(ball(s * 0.12).scale(1.2, 0.8, 1), 0, -s * 0.14, s * 1.05), PINK));
    for (const side of [-1, 1]) {
        const ear = (size, z, color) => paint(new THREE.ConeGeometry(s * 0.42 * size, s * 0.8 * size, 4).scale(1, 1, 0.6).rotateZ(-side * 0.28).translate(side * s * 0.6, s * (0.95 - (1 - size) * 0.15), z), color);
        face.push(ear(1, 0, BLACK), ear(0.62, s * 0.11, PINK));
        // Closed eyes that smile
        face.push(paint(place(new THREE.TorusGeometry(s * 0.17, s * 0.045, 4, 8, Math.PI).scale(1, 0.85, 1).rotateX(-0.2).rotateY(side * 0.42), side * s * 0.45, s * 0.08, s * 0.955), LASHES));
    }
    const head = createFigure('cat head', face, companionMaterial, HEAD);
    head.rotation.set(0.12, Math.PI - 0.2, 0.14, 'YXZ');

    const collar = [
        paint(new THREE.TorusGeometry(0.058, 0.013, 5, 10), COLLAR),
        paint(place(ball(0.02), 0.028, -0.05, 0.022), BELL)
    ];
    const ribbon = createFigure('cat collar', collar, companionMaterial, [0.045, 0.188, -0.055]);
    ribbon.rotation.y = 0.75;

    // The tail reaches over the edge to the outside. Its tip follows a bit later
    const PARTS = 9, LENGTH = 0.39, outside = new THREE.Vector3(-1, 0, -0.35).normalize(), beside = new THREE.Vector3().crossVectors(UP, outside);
    const tail = startBending(PARTS, 6, BLACK), tailMesh = createFigure('cat tail', [tail.geometry], companionMaterial);
    tailMesh.frustumCulled = false;
    const wag = (seconds) => {
        const line = [new THREE.Vector3(-0.075, 0.192, -0.02)], ups = [];
        for (let i = 0; i <= PARTS; i++) {
            const along = i / PARTS, angle = 0.3 + along * 0.5 + (0.25 + along * 0.45) * Math.sin(seconds * 1.9 - along * 1.3);
            const direction = outside.clone().multiplyScalar(Math.cos(angle)).addScaledVector(UP, Math.sin(angle));
            ups.push(new THREE.Vector3().crossVectors(direction, beside));
            line.push(line[i].clone().addScaledVector(direction, LENGTH / PARTS));
        }
        bend(tailMesh.geometry, tail.corners, (along) => {
            const i = Math.round(along * PARTS);
            return [line[i], beside, ups[i], i === PARTS ? 0.012 : 0.027 - along * 0.005];
        });
    };

    return {
        parts: [createFigure('cat cushion', cushion, companionMaterial), body, head, ribbon, tailMesh],
        update: ({ seconds }) => {
            const breath = Math.sin(seconds * 1.5);
            body.scale.y = 1 + breath * 0.03;
            head.position.y = HEAD[1] + breath * 0.003;
            wag(seconds);
        }
    };
}

// Bibi, a golden Syrian hamster with long hair
function createHamster() {
    const s = 0.113;
    const body = [paint(place(ball(0.13, 2).scale(1, 1.05, 1.05), 0, 0.195, -0.04), GOLD), paint(place(ball(0.1, 2).scale(0.95, 1.1, 0.7), 0, 0.2, 0.045), CREAM)];
    for (const side of [-1, 1]) body.push(paint(place(ball(0.026).scale(0.9, 0.8, 1.3), side * 0.085, SIDECAR.height + 0.026, 0.125), PINK));

    // Long hair that falls over the back, in layers that lie on each other: height, distance from the middle, how steep,
    // length, and how many. All of it stays above the edge of the sidecar
    const layers = [[0.232, 0.085, 0.42, 0.115, 11], [0.268, 0.07, 0.62, 0.115, 10], [0.302, 0.045, 0.75, 0.11, 8]].map(([y, reach, drop, longest, count], layer) => {
        const hair = Array.from({ length: count }, (_, i) => {
            const angle = Math.PI * (0.42 + 1.16 * (i + 0.5) / count), length = longest * (1 + 0.35 * Math.max(-Math.cos(angle), 0));
            const direction = new THREE.Vector3(Math.sin(angle) * Math.cos(drop), -Math.sin(drop), Math.cos(angle) * Math.cos(drop));
            const tuft = new THREE.ConeGeometry(0.052, length, 6).scale(1, 1, 0.45).translate(0, length / 2, 0);
            // The flat side is up
            const side = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0, 1, 0)).normalize();
            tuft.applyMatrix4(new THREE.Matrix4().makeBasis(side, direction, new THREE.Vector3().crossVectors(side, direction)));
            return paint(tuft.translate(Math.sin(angle) * reach, 0, Math.cos(angle) * reach), [GOLD, LIGHT_GOLD, GOLD, DARK_GOLD][(i * 3 + layer) % 4]);
        });
        return createFigure('hamster hair', hair, companionMaterial, [0, y, -0.04]);
    });

    const head = [
        paint(ball(s, 2).scale(1.1, 0.95, 1), GOLD),
        paint(place(ball(s * 0.42).scale(1.1, 0.85, 0.9), 0, -s * 0.26, s * 0.78), CREAM),
        paint(place(ball(s * 0.12), 0, -s * 0.1, s * 1.16), PINK)
    ];
    for (const side of [-1, 1]) {
        head.push(paint(place(ball(s * 0.52, 2), side * s * 0.52, -s * 0.36, s * 0.42), CREAM));                                        // Full cheeks
        head.push(paint(place(ball(s * 0.34).scale(0.45, 1, 0.8), side * s * 0.98, -s * 0.12, s * 0.12), STREAK));
        head.push(paint(place(ball(s * 0.19), side * s * 0.5, s * 0.2, s * 0.84), INK));
        head.push(paint(place(ball(s * 0.06).scale(1, 1, 0.4), side * s * 0.5 - s * 0.05, s * 0.28, s * 1.01), CREAM));
        head.push(paint(place(ball(s * 0.34).scale(1, 1, 0.4), side * s * 0.72, s * 0.82, -s * 0.05), EAR));
        head.push(paint(place(ball(s * 0.22).scale(1, 1, 0.3), side * s * 0.72, s * 0.82, s * 0.07), PINK));
    }
    // A tuft between the ears
    for (const [x, turn] of [[-0.12, 0.35], [0.12, -0.35], [0, 0]]) head.push(paint(new THREE.ConeGeometry(s * 0.16, s * 0.5, 4).rotateX(-0.7).rotateZ(turn).translate(x * s, s * 1.02, -s * 0.1), DARK_GOLD));
    const mesh = createFigure('hamster head', head, companionMaterial, [0, 0.318, -0.005]);

    return {
        parts: [createFigure('hamster body', body, companionMaterial), ...layers, mesh], tag: 'Bibi',
        update: ({ seconds, time, wind, turn, lean }) => {
            // Sniffs every now and then
            const sniff = Math.max(Math.sin(seconds * 0.8), 0) ** 4 * Math.sin(seconds * 22) * 0.035;
            mesh.rotation.set(SIDECAR.tilt - 0.06 + 0.04 * Math.sin(time * 0.31) + sniff, turn + 0.2 * Math.sin(time * 0.06), lean);
            layers.forEach((hair, i) => hair.rotation.set(0.03 * wind * Math.sin(time * 0.9 + i * 1.7), 0.05 * Math.sin(time * 0.6 + i), 0.03 * Math.sin(time * 0.8 + i * 2.2)));
        }
    };
}

//===============================================
// Which one it is
//===============================================
const COMPANIONS = { dog: ['Dog', createDog], cat: ['Cat', createCat], hamster: ['Bibi', createHamster] };
export const COMPANION_NAMES = Object.keys(COMPANIONS);
export const getCompanionLabel = () => COMPANIONS[current][0];
export const getNextCompanion = () => COMPANION_NAMES[(COMPANION_NAMES.indexOf(current) + 1) % COMPANION_NAMES.length];

const models = {};
let current = localStorage.getItem(SAVE_KEY);
if (!COMPANION_NAMES.includes(current)) current = COMPANION_NAMES[0];
let seat = null, plane = null;

function showCompanion(isShown) {
    models[current] ??= COMPANIONS[current][1]();
    const { parts, tag } = models[current];
    if (tag) models[current].sign ??= createNameTag(tag);
    for (const part of parts) isShown ? seat.add(part) : part.removeFromParent();
    if (tag) isShown ? plane.add(models[current].sign) : models[current].sign.removeFromParent();
}

export function addCompanion(airplane, sidecar) {
    [plane, seat] = [airplane, sidecar];
    showCompanion(true);
}

export function chooseCompanion(name) {
    if (plane) showCompanion(false);
    current = name;
    localStorage.setItem(SAVE_KEY, name);
    if (plane) showCompanion(true);
}

// moment: { seconds, time: faster in more wind, wind, turn and lean: of the heads }
export function updateCompanion(moment) {
    const { sign, update } = models[current];
    update(moment);
    // The wind pushes it back
    if (sign) sign.rotation.x = 0.1 + 0.1 * moment.wind + 0.05 * Math.sin(moment.time * 0.35);
}
