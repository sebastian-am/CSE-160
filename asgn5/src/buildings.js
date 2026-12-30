import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MOUNTAINS, PLAINS, DESERT, AUTUMN, FROZEN, ISLANDS } from './regions.js';
import { paint, paintStripes, box, gableRoof, pyramidRoof, palmTrunk, palmLeaves } from './shapes.js';

// The models that towns are made of. Each one is a single geometry that is drawn many times, with a
// different wall and roof color for every building

//===============================================
// Materials
//===============================================
// Says for each part of a model where its color comes from
const FIXED = 0, WALL = 1, ROOF = 2;

function part(geometry, role, color = 0xffffff) {
    const painted = paint(geometry, color);
    painted.setAttribute('part', new THREE.BufferAttribute(new Float32Array(painted.attributes.position.count).fill(role), 1));
    return painted;
}

const materials = new Map();

// Walls use the color of the instance. Roofs pick one of the five roof colors of the region, based on
// where the house stands
export function townMaterial(region) {
    if (!materials.has(region)) {
        const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
        const roofs = { value: STYLES[region].roofs.map(hex => new THREE.Color(hex)) };
        material.onBeforeCompile = (shader) => {
            shader.uniforms.roofs = roofs;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nattribute float part;\nuniform vec3 roofs[5];')
                .replace('#include <color_vertex>', `#include <color_vertex>
                    #ifdef USE_INSTANCING_COLOR
                        float roofPick = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
                        vColor.rgb = part < 0.5 ? color.rgb : part < 1.5 ? color.rgb * instanceColor.rgb : color.rgb * roofs[int(roofPick * 4.99)];
                    #endif`);
        };
        materials.set(region, material);
    }
    return materials.get(region);
}

export const roadMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8
});

// Windows and lamps. At night, most of them are lit
const nightLight = { value: 0 };
export const windowMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
windowMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.nightLight = nightLight;
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float pane;\nvarying float isLit;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
            // Lamps have a pane number below 0 and are always on at night
            float litPick = fract(sin(dot(instanceMatrix[3].xz, vec2(39.346, 11.135)) + pane * 7.31) * 24634.6345);
            isLit = pane < 0.0 || litPick > 0.35 ? 1.0 : 0.0;`);
    shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float nightLight;\nvarying float isLit;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(vec3(0.047, 0.091, 0.133), vec3(1.6, 0.92, 0.2), nightLight * step(0.5, isLit));');
};

export function updateTownLights(night) {
    nightLight.value = THREE.MathUtils.smoothstep(night, 0.25, 0.7);
}

//===============================================
// Parts
//===============================================
let paneCount = 0;

function pane(x, y, z, turn, width = 0.4, height = 0.46, isLamp = false) {
    const geometry = new THREE.PlaneGeometry(width, height).rotateY(turn).translate(x, y, z).toNonIndexed();
    geometry.deleteAttribute('uv');
    geometry.setAttribute('pane', new THREE.BufferAttribute(new Float32Array(6).fill(isLamp ? -1 : ++paneCount), 1));
    return geometry;
}

const cylinder = (top, bottom, height, sides, x, y, z) => new THREE.CylinderGeometry(top, bottom, height, sides).translate(x, y, z);
const dome = (radius, x, y, z) => new THREE.SphereGeometry(radius, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, y, z);

const FLOOR = 1.35;

// Rows of windows on all sides of a house
function addWindows(panes, width, depth, floors, base = 0) {
    for (let floor = 0; floor < floors; floor++) {
        const y = base + floor * FLOOR + 0.82;
        for (const side of [-1, 1]) {
            panes.push(pane(side * width * 0.29, y, depth / 2 + 0.03, 0), pane(side * width * 0.24, y, -depth / 2 - 0.03, Math.PI));
            panes.push(pane(side * (width / 2 + 0.03), y, depth * 0.24, side * Math.PI / 2), pane(side * (width / 2 + 0.03), y, -depth * 0.24, side * Math.PI / 2));
        }
    }
}

// roof: gable, steep, pyramid, flat, or dome. The front is at +Z
function house(floors, roof, trim = 0x6b4a33, width = 2.2, depth = 2.6) {
    const wall = floors * FLOOR + 0.1;
    // The walls go into the ground a bit, which hides small gaps on uneven ground
    const solid = [part(box(width, wall + 0.7, depth, 0, wall / 2 - 0.35, 0), WALL), part(box(0.5, 0.95, 0.08, 0, 0.47, depth / 2 + 0.02), FIXED, trim)];
    const panes = [];
    addWindows(panes, width, depth, floors);
    let top = wall;

    if (roof === 'gable' || roof === 'steep') {
        const height = roof === 'steep' ? 1.9 : 1.15;
        solid.push(part(gableRoof(width, height, depth, wall), ROOF));
        solid.push(part(box(0.32, 0.95, 0.32, width * 0.25, wall + height * 0.7, -depth * 0.2), FIXED, 0x8a6a5c));
        top += height;
    } else if (roof === 'pyramid') {
        solid.push(part(pyramidRoof(width, 1.15, depth, wall, 0.25), ROOF));
        top += 1.15;
    } else if (roof !== 'none') {
        // Low walls around a flat roof, a little room on top, and an awning over the door
        for (const side of [-1, 1]) {
            solid.push(part(box(0.16, 0.3, depth, side * (width / 2 - 0.08), wall + 0.15, 0), WALL));
            solid.push(part(box(width, 0.3, 0.16, 0, wall + 0.15, side * (depth / 2 - 0.08)), WALL));
        }
        if (roof === 'dome') solid.push(part(dome(0.85, 0, wall, 0), ROOF));
        else if (floors > 1) solid.push(part(box(0.95, 0.8, 1, -0.45, wall + 0.4, -0.6), WALL));
        solid.push(part(new THREE.BoxGeometry(1.3, 0.06, 0.7).rotateX(0.35).translate(0, 1.15, depth / 2 + 0.3), ROOF));
        top += 0.8;
    }
    return { solid, panes, size: [width, depth], top };
}

// For the middle of big cities: a wide lower part, and a narrow upper one with a pointed roof, a
// dome, or a terrace
function tower(lowerFloors, upperFloors, roof, trim) {
    const lower = house(lowerFloors, 'none', trim, 3.3, 3.3), upper = house(upperFloors, 'none', trim, 2.3, 2.3);
    const base = lowerFloors * FLOOR + 0.1, wall = upperFloors * FLOOR + 0.1;
    const solid = [...lower.solid, upper.solid[0].translate(0, base, 0), part(box(3.6, 0.22, 3.6, 0, base, 0), WALL)];
    if (roof === 'dome') solid.push(part(dome(1.1, 0, base + wall, 0), ROOF), part(box(2.6, 0.22, 2.6, 0, base + wall, 0), WALL));
    else solid.push(part(pyramidRoof(2.3, roof === 'steep' ? 3.4 : 1.7, 2.3, base + wall, 0.2), ROOF));
    return { solid, panes: [...lower.panes, ...upper.panes.map(p => p.translate(0, base, 0))], size: [3.5, 3.5], top: base + wall + 1.2 };
}

function church() {
    const solid = [
        part(box(2.6, 3.1, 4.6, 0, 1.2, -0.6), WALL), part(gableRoof(2.6, 1.8, 4.6, 2.75).translate(0, 0, -0.6), ROOF),
        part(box(1.6, 6, 1.6, 0, 2.7, 2.2), WALL), part(pyramidRoof(1.6, 3, 1.6, 5.7, 0.12).translate(0, 0, 2.2), ROOF),
        part(box(0.7, 1.4, 0.1, 0, 0.7, 3.02), FIXED, 0x5a3d2b)
    ];
    const panes = [pane(0, 3.9, 3.03, 0, 0.6, 0.6)];
    for (const side of [-1, 1]) {
        for (const z of [-2, -0.7, 0.6]) panes.push(pane(side * 1.33, 1.5, z, side * Math.PI / 2, 0.42, 1.2));
        panes.push(pane(side * 0.83, 4.6, 2.2, side * Math.PI / 2, 0.5, 0.8));
    }
    return { solid, panes, size: [2.8, 6], top: 6.5 };
}

function townHall() {
    const solid = [
        part(box(5, 3.6, 2.8, 0, 1.45, 0), WALL), part(pyramidRoof(5, 1.3, 2.8, 3.25, 0.2), ROOF),
        part(box(1.4, 6.6, 1.4, 0, 3, 0.9), WALL), part(pyramidRoof(1.4, 1.7, 1.4, 6.3, 0.2).translate(0, 0, 0.9), ROOF),
        part(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 10).rotateX(Math.PI / 2).translate(0, 5.4, 1.63), FIXED, 0xf7f1e3),
        part(box(0.06, 0.38, 0.05, 0, 5.55, 1.7), FIXED, 0x2b2b2b), part(box(0.28, 0.06, 0.05, 0.12, 5.4, 1.7), FIXED, 0x2b2b2b),
        part(box(0.8, 1.3, 0.1, 0, 0.65, 1.63), FIXED, 0x5a3d2b)
    ];
    const panes = [];
    for (const x of [-2, -1.25, 1.25, 2]) for (const y of [0.95, 2.35]) panes.push(pane(x, y, 1.43, 0, 0.42, 0.7), pane(x, y, -1.43, Math.PI, 0.42, 0.7));
    return { solid, panes, size: [5.2, 3.4], top: 6.5 };
}

// Big dome between two slim towers
function palace() {
    const solid = [part(box(4.2, 2.8, 3.6, 0, 1.05, 0), WALL), part(dome(1.55, 0, 2.45, 0), ROOF), part(box(0.9, 1.5, 0.1, 0, 0.75, 1.82), FIXED, 0x4a3526)];
    for (const x of [-2.4, 2.4]) {
        solid.push(part(cylinder(0.34, 0.42, 6.2, 7, x, 2.7, 1.5), WALL), part(cylinder(0.52, 0.52, 0.2, 7, x, 4.9, 1.5), WALL), part(new THREE.ConeGeometry(0.44, 1.1, 7).translate(x, 6.3, 1.5), ROOF));
    }
    const panes = [];
    for (const x of [-1.4, 1.4]) panes.push(pane(x, 1.3, 1.83, 0, 0.42, 0.9), pane(x, 1.3, -1.83, Math.PI, 0.42, 0.9));
    return { solid, panes, size: [5.6, 3.8], top: 5 };
}

function windmill() {
    return {
        solid: [part(cylinder(0.95, 1.5, 6, 6, 0, 2.7, 0), WALL), part(new THREE.ConeGeometry(1.25, 1.3, 6).translate(0, 6.3, 0), ROOF)],
        panes: [pane(0, 2.6, 1.2, 0)], size: [3, 3], top: 6.8
    };
}

function lighthouse() {
    const solid = [0, 1, 2, 3].map(i => part(cylinder(1.05 - i * 0.12 - 0.12, 1.05 - i * 0.12, 1.7, 8, 0, 0.7 + i * 1.7, 0), i % 2 ? FIXED : WALL, i % 2 ? 0xc8453a : 0xffffff));
    solid.push(part(cylinder(0.85, 0.85, 0.15, 8, 0, 6.7, 0), FIXED, 0x3a3f47), part(new THREE.ConeGeometry(0.7, 0.8, 8).translate(0, 8, 0), FIXED, 0xc8453a));
    const panes = [0, 1, 2, 3].map(i => pane(Math.sin(i * Math.PI / 2) * 0.4, 7.2, Math.cos(i * Math.PI / 2) * 0.4, i * Math.PI / 2, 0.8, 0.85, true));
    return { solid, panes, size: [2.2, 2.2], top: 8 };
}

// Shape that looks the same all the way along Z
function prism(outline, depth) {
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

function barn() {
    const solid = [
        part(prism([[-1.7, -0.6], [1.7, -0.6], [1.7, 1.8], [1.1, 2.9], [0, 3.5], [-1.1, 2.9], [-1.7, 1.8]], 4.6), WALL),
        part(box(1.5, 1.7, 0.08, 0, 0.85, 2.32), FIXED, 0xf3ece0), part(box(1.2, 1.42, 0.1, 0, 0.78, 2.34), FIXED, 0x7a3a2c),
        part(box(0.6, 0.6, 0.08, 0, 2.55, 2.32), FIXED, 0xf3ece0)
    ];
    // The roof has two slopes on each side
    for (const side of [-1, 1]) {
        for (const [x1, y1, x2, y2] of [[1.85, 1.62, 1.12, 2.98], [1.16, 2.93, -0.04, 3.6]]) {
            const length = Math.hypot(x2 - x1, y2 - y1);
            const slope = new THREE.BoxGeometry(length, 0.14, 5).rotateZ(Math.atan2(y1 - y2, x1 - x2));
            solid.push(part(slope.translate((x1 + x2) / 2, (y1 + y2) / 2 + 0.05, 0).rotateY(side > 0 ? 0 : Math.PI), FIXED, 0x5c4c48));
        }
    }
    return { solid, panes: [pane(1.72, 1, 1, Math.PI / 2), pane(-1.72, 1, -1, -Math.PI / 2)], size: [3.6, 4.8], top: 3.3 };
}

function silo() {
    return { solid: [part(cylinder(0.85, 0.85, 4.8, 9, 0, 2.1, 0), FIXED, 0xc4c8c6), part(dome(0.9, 0, 4.5, 0), FIXED, 0x8d5a4a)], size: [1.8, 1.8], top: 5.2 };
}

function stall() {
    const solid = [part(box(1.3, 0.55, 0.6, 0, 0.28, 0), FIXED, 0x8a6242), part(new THREE.BoxGeometry(1.6, 0.07, 1.15).rotateX(0.2).translate(0, 1.35, 0), WALL)];
    for (const x of [-0.7, 0.7]) solid.push(part(box(0.07, 1.35, 0.07, x, 0.67, 0.4), FIXED, 0x6b4a33));
    for (const [x, color] of [[-0.4, 0xe0903a], [0, 0x6fae45], [0.4, 0xd8473a]]) solid.push(part(box(0.3, 0.16, 0.4, x, 0.62, 0), FIXED, color));
    return { solid, size: [1.6, 1.2], top: 1.4 };
}

function lamp() {
    return {
        solid: [part(box(0.09, 1.5, 0.09, 0, 0.75, 0), FIXED, 0x33383f)],
        panes: [0, 1].map(i => pane(0, 1.6, 0, i * Math.PI / 2, 0.3, 0.3, true)), size: [0.2, 0.2], top: 1.7
    };
}

function car() {
    const solid = [part(box(0.62, 0.3, 1.25, 0, 0.3, 0), WALL), part(box(0.54, 0.26, 0.62, 0, 0.57, -0.08), WALL), part(box(0.56, 0.17, 0.5, 0, 0.58, -0.08), FIXED, 0x2c3b48)];
    for (const x of [-0.3, 0.3]) for (const z of [-0.4, 0.4]) solid.push(part(box(0.12, 0.24, 0.26, x, 0.14, z), FIXED, 0x22252a));
    return { solid, panes: [-0.2, 0.2].map(x => pane(x, 0.32, 0.64, 0, 0.16, 0.13, true)), size: [0.7, 1.3], top: 0.8 };
}

function boat() {
    // A box with the front pulled together
    const hull = box(0.95, 0.5, 2.5, 0, 0.12, 0);
    const corners = hull.attributes.position;
    for (let i = 0; i < corners.count; i++) {
        if (corners.getZ(i) > 0) corners.setX(i, corners.getX(i) * 0.12);
        if (corners.getY(i) < 0) corners.setX(i, corners.getX(i) * 0.6);
    }
    const sail = new THREE.BufferGeometry();
    sail.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
        0, 0.7, -1.05, 0, 0.7, 0.1, 0, 3, 0.1, 0, 0.7, 0.1, 0, 0.7, -1.05, 0, 3, 0.1,
        0, 0.6, 0.25, 0, 0.6, 1.1, 0, 2.5, 0.25, 0, 0.6, 1.1, 0, 0.6, 0.25, 0, 2.5, 0.25
    ]), 3));
    sail.computeVertexNormals();
    return { solid: [part(hull, WALL), part(box(0.08, 3, 0.08, 0, 1.6, 0.17), FIXED, 0x6b4a33), part(sail, FIXED, 0xf7f1e3)], size: [1, 2.5], top: 2 };
}

function pier() {
    const solid = [part(box(1.7, 0.14, 13, 0, 0, 5), FIXED, 0x9a7650)];
    for (let i = 0; i < 5; i++) for (const x of [-0.75, 0.75]) solid.push(part(box(0.18, 4, 0.18, x, -1.6, i * 2.8 - 0.4), FIXED, 0x6b4f38));
    return { solid, size: [1.7, 13], top: 0.3 };
}

function balloon() {
    const envelope = new THREE.SphereGeometry(2.6, 10, 8);
    // Pull the bottom together
    const position = envelope.attributes.position;
    for (let i = 0; i < position.count; i++) {
        if (position.getY(i) < 0) {
            const squeeze = 1 + position.getY(i) * 0.24;
            position.setXYZ(i, position.getX(i) * squeeze, position.getY(i) * 1.35, position.getZ(i) * squeeze);
        }
    }
    envelope.computeVertexNormals();
    // Every second strip has the color of the balloon, the others stay white
    const striped = paintStripes(envelope, 0xffffff, 0xf7f1e3, 10);
    const roles = new Float32Array(striped.attributes.position.count).map((_, i) => striped.attributes.color.getZ(i) > 0.99 ? WALL : FIXED);
    striped.setAttribute('part', new THREE.BufferAttribute(roles, 1));
    return {
        solid: [striped, part(box(0.9, 0.7, 0.9, 0, -4.9, 0), FIXED, 0x8a5f3c),
            ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => part(box(0.05, 1.5, 0.05, x * 0.4, -4, z * 0.4), FIXED, 0x5a4030))],
        size: [5, 5], top: 3
    };
}

const crown = (radius, height, y) => part(new THREE.IcosahedronGeometry(radius, 0).scale(1, height, 1).translate(0, y, 0), WALL);
const treeTrunk = (height, color = 0x7a5a40) => part(cylinder(0.12, 0.17, height, 5, 0, height / 2 - 0.2, 0), FIXED, color);

function gardenTree() {
    return { solid: [treeTrunk(1.2), crown(0.95, 1.1, 1.75)], size: [1.5, 1.5], top: 2.6 };
}

function gardenPine() {
    const layers = [[0.95, 1.5, 1.3], [0.7, 1.4, 2.1]].flatMap(([radius, height, y]) => [
        part(new THREE.ConeGeometry(radius, height, 6).translate(0, y, 0), FIXED, 0x3d6b62),
        part(new THREE.ConeGeometry(radius * 0.68, height * 0.66, 6).translate(0, y + height * 0.2, 0), WALL)
    ]);
    return { solid: [treeTrunk(0.9), ...layers], size: [1.5, 1.5], top: 2.6 };
}

function gardenPalm() {
    const { pieces, top } = palmTrunk(2.7, 0.45, 4);
    return {
        solid: [...pieces.map((piece, i) => part(piece, FIXED, i % 2 ? 0x8f6b48 : 0xa9835a)), ...palmLeaves(7, 1.45).map(leaf => part(leaf.translate(...top), WALL))],
        size: [1.3, 1.3], top: 3
    };
}

//===============================================
// All models
//===============================================
const MODELS = {
    cottage1: house(1, 'gable'), cottage2: house(2, 'gable'), cottage3: house(3, 'gable'), cottage4: house(4, 'pyramid'),
    steep1: house(1, 'steep'), steep2: house(2, 'steep'), steep3: house(3, 'steep'), steep4: house(4, 'steep'),
    adobe1: house(1, 'flat'), adobe2: house(2, 'flat'), adobe3: house(2, 'dome'), adobe4: house(3, 'flat'),
    beach1: house(1, 'pyramid', 0xf7f1e3), beach2: house(2, 'pyramid', 0xf7f1e3), beach3: house(3, 'pyramid', 0xf7f1e3), beach4: house(4, 'pyramid', 0xf7f1e3),
    church: church(), townHall: townHall(), palace: palace(), windmill: windmill(), lighthouse: lighthouse(),
    cottage5: house(6, 'pyramid', undefined, 2.8, 2.9), cottage6: tower(6, 3, 'pyramid'),
    steep5: house(6, 'steep', undefined, 2.7, 2.9), steep6: tower(5, 4, 'steep'),
    adobe5: house(5, 'flat', undefined, 2.9, 2.9), adobe6: tower(5, 3, 'dome'),
    beach5: house(6, 'pyramid', 0xf7f1e3, 2.9, 2.9), beach6: tower(6, 3, 'pyramid', 0xf7f1e3),
    // Bridges are made of short pieces that are stretched to fit
    bridgeDeck: { solid: [part(box(1, 0.4, 1, 0, -0.15, 0), WALL)], size: [1, 1], top: 0 },
    bridgeRail: { solid: [part(box(0.26, 0.95, 1, 0, 0.12, 0), WALL)], size: [1, 1], top: 0 },
    bridgePillar: { solid: [part(box(1, 1, 0.9, 0, -0.5, 0), WALL)], size: [1, 1], top: 0 },
    barn: barn(), silo: silo(), stall: stall(), lamp: lamp(), car: car(), boat: boat(), pier: pier(), balloon: balloon(),
    gardenTree: gardenTree(), gardenPine: gardenPine(), gardenPalm: gardenPalm()
};
// size: [width, depth], top: height that can be crashed into
export const BUILDINGS = Object.fromEntries(Object.entries(MODELS).map(([name, { solid, panes, size, top }]) =>
    [name, { solid: mergeGeometries(solid), panes: panes ? mergeGeometries(panes) : null, size, top }]));

// Floors of the houses in STYLES, from the smallest to the tallest
export const HOUSE_FLOORS = [1, 2, 3, 4, 6, 9];

// The blades of a windmill turn, so they are separate
export const bladesGeometry = mergeGeometries([0, 1, 2, 3].flatMap((i) => {
    const turn = i * Math.PI / 2;
    return [part(box(0.14, 3.2, 0.1, 0, 1.6, 0).rotateZ(turn), FIXED, 0x6b4a33), part(box(0.75, 2.3, 0.05, 0.42, 1.95, 0).rotateZ(turn), FIXED, 0xf5efe0)];
}));

// Landing pad: a target on the ground
export const padGeometry = mergeGeometries([[1, 0xf2e6d0], [0.72, 0xb5493a], [0.44, 0xf2e6d0], [0.18, 0xb5493a]].map(([size, color], i) =>
    part(cylinder(5 * size, 5 * size, 0.3, 16, 0, 0.05 + i * 0.05, 0), FIXED, color)));

//===============================================
// What towns look like in each region
//===============================================
const GREENS = [0x5f9a45, 0x6fa84a, 0x528c3f];
const NATURE = ['Maple', 'Otter', 'Willow', 'Juniper', 'Heron', 'Clover', 'Bramble', 'Thistle', 'Cedar', 'Honey', 'Lantern', 'Marble', 'Sparrow', 'Velvet'];

// street: paved ones. path: dirt. balloons: how likely each of three hot air balloons is
export const STYLES = {
    [MOUNTAINS]: {
        houses: ['cottage1', 'cottage2', 'cottage3', 'cottage4', 'cottage5', 'cottage6'], landmarks: ['church', 'townHall'], tree: 'gardenTree', treeColors: GREENS,
        walls: [0xf2e6d0, 0xe8d5b5, 0xdfe3e0, 0xe9c9a8], roofs: [0xb5493a, 0x9c3f38, 0x3f6f86, 0xc27a3a, 0x5d6e4a], street: 0xa89a86, path: 0x9b8060, shed: 0x8a6a4c, bridge: 0xa39888,
        windmills: false, balloons: 0.2, firstNames: [...NATURE, 'Granite', 'Copper', 'Pebble', 'Falcon'], lastNames: ['Hollow', 'Falls', 'Ridge', 'Crossing', 'Peak', 'Pass']
    },
    [PLAINS]: {
        houses: ['cottage1', 'cottage2', 'cottage3', 'cottage4', 'cottage5', 'cottage6'], landmarks: ['church', 'townHall'], tree: 'gardenTree', treeColors: GREENS,
        walls: [0xf5ead6, 0xeed9b4, 0xf0c9a0, 0xe4e2d4, 0xe8b9a0, 0xc9d8d6], roofs: [0xc2523f, 0xb5493a, 0xa8433a, 0xd0783f, 0x4a7288], street: 0xb0a48e, path: 0xa88d62, shed: 0x9a7850, bridge: 0xb3a690,
        windmills: true, balloons: 0.25, firstNames: [...NATURE, 'Barley', 'Lark', 'Harvest', 'Butter'], lastNames: ['Meadow', 'Bend', 'Crossing', 'Fields', 'Bridge', 'Market']
    },
    [DESERT]: {
        houses: ['adobe1', 'adobe2', 'adobe3', 'adobe4', 'adobe5', 'adobe6'], landmarks: ['palace', 'palace'], tree: 'gardenPalm', treeColors: [0x55a84c, 0x4a9a50],
        walls: [0xe6c08e, 0xdcae78, 0xefd3a8, 0xd9a273, 0xf2e2c4], roofs: [0x2f9a94, 0xd8653a, 0xe9b44a, 0x3f7fa8, 0xb8483f], street: 0xb98d5c, path: 0xc4935a, shed: 0xb88a5c, bridge: 0xcf9d68,
        windmills: false, balloons: 0.55, firstNames: ['Saffron', 'Amber', 'Copper', 'Scorpion', 'Dusty', 'Cinnamon', 'Lizard', 'Mirage', 'Sandstone', 'Fig'], lastNames: ['Oasis', 'Bazaar', 'Wells', 'Gate', 'Dune', 'Springs']
    },
    [AUTUMN]: {
        houses: ['steep1', 'steep2', 'steep3', 'steep4', 'steep5', 'steep6'], landmarks: ['church', 'townHall'], tree: 'gardenTree', treeColors: [0xd9632b, 0xe89a35, 0xc8442a, 0xe3b53c],
        walls: [0xf0e2c8, 0xe6d2ae, 0xd8bfa0, 0xefe6d8], roofs: [0x6b3f38, 0x7d4a3a, 0x59443f, 0x8f5636, 0x4f5a52], street: 0x9c8c78, path: 0x8c6f4e, shed: 0x7a5a42, bridge: 0x94826f,
        windmills: true, balloons: 0.2, firstNames: ['Russet', 'Maple', 'Pumpkin', 'Fox', 'Acorn', 'Cider', 'Ember', 'Chestnut', 'Rowan', 'Badger'], lastNames: ['Hollow', 'Glen', 'Wood', 'Orchard', 'Hill', 'Mill']
    },
    [FROZEN]: {
        houses: ['steep1', 'steep2', 'steep3', 'steep4', 'steep5', 'steep6'], landmarks: ['church', 'townHall'], tree: 'gardenPine', treeColors: [0xf3f7ff, 0xe4edf8],
        walls: [0x8a5f48, 0xa5533f, 0x5f7f92, 0xc9a24f, 0x7d6a5a], roofs: [0xf3f7ff, 0xe9f0fa, 0xf3f7ff, 0xdfe9f5, 0xf7faff], street: 0xc3cdd8, path: 0xb9c0cb, shed: 0x6e5444, bridge: 0x8a6a52,
        windmills: false, balloons: 0, firstNames: ['Frost', 'Winter', 'Snowy', 'Seal', 'Glacier', 'Silver', 'Candle', 'Reindeer', 'Owl', 'North'], lastNames: ['Haven', 'Lodge', 'Fjord', 'Landing', 'Hearth', 'Point']
    },
    [ISLANDS]: {
        houses: ['beach1', 'beach2', 'beach3', 'beach4', 'beach5', 'beach6'], landmarks: ['townHall', 'church'], tree: 'gardenPalm', treeColors: [0x55a84c, 0x63b356],
        walls: [0xfbf6ea, 0xf7e9c8, 0xf5c9b0, 0xbfe3e0, 0xf9dd98], roofs: [0x2a9d9a, 0xe8705a, 0x3f86b5, 0xf0a04a, 0x36796f], street: 0xe2d0a4, path: 0xe0c892, shed: 0xb08a5e, bridge: 0xa67c50,
        windmills: false, balloons: 0.15, firstNames: ['Coral', 'Parrot', 'Coconut', 'Turtle', 'Pearl', 'Mango', 'Pelican', 'Starfish', 'Sunny', 'Salty'], lastNames: ['Bay', 'Cove', 'Harbor', 'Beach', 'Landing', 'Shore']
    }
};
