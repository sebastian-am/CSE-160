import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paint, box } from './shapes.js';
import { calculateNaturalHeight, WATER_LEVEL } from './regions.js';
import { getTownAt } from './towns.js';

// People who need help: a boat that broke down, or a camp high up in the mountains

//===============================================
// Models
//===============================================
const WOOD = 0x8a5f3c, DARK_WOOD = 0x6b4a33, ORANGE = 0xf0803c, CREAM = 0xf7f1e3, RED = 0xc8453a;

// Shape that looks the same all the way along Z, from its corners
function prism(outline, depth) {
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

function boat() {
    // A box with the front pulled together and a narrow bottom
    const hull = box(2.2, 1.1, 5, 0, 0.35, 0);
    const corners = hull.attributes.position;
    for (let i = 0; i < corners.count; i++) {
        if (corners.getZ(i) > 0) corners.setX(i, corners.getX(i) * 0.1);
        if (corners.getY(i) < 0) corners.setX(i, corners.getX(i) * 0.6);
    }
    hull.computeVertexNormals();
    return mergeGeometries([
        paint(hull, RED), paint(box(1.7, 0.1, 2.6, 0, 0.92, -1), WOOD),
        paint(box(1.2, 1.2, 1.2, 0, 1.45, -1.5), CREAM), paint(box(1.5, 0.16, 1.5, 0, 2.1, -1.5), 0x3f7fb5),
        paint(box(0.7, 0.45, 0.06, 0, 1.6, -0.88), 0x2c3b48),
        paint(box(0.12, 2.6, 0.12, 0, 2, 0.5), DARK_WOOD),
        // The life ring on the side of the cabin
        paint(new THREE.TorusGeometry(0.3, 0.11, 4, 8).rotateY(Math.PI / 2).translate(0.68, 1.4, -1.5), ORANGE),
        paint(new THREE.TorusGeometry(0.3, 0.11, 4, 8).rotateY(Math.PI / 2).translate(-0.68, 1.4, -1.5), ORANGE)
    ]);
}

function camp() {
    const tent = (x, z, turn, color) => {
        const place = new THREE.Matrix4().makeRotationY(turn).setPosition(x, -0.1, z);
        return [
            paint(prism([[-1.5, 0], [1.5, 0], [0, 1.9]], 2.7), color, place),
            paint(prism([[-0.5, 0], [0.5, 0], [0, 1.25]], 2.76), 0x4a3a34, place)
        ];
    };
    const logs = [0, 1, 2].map(i => paint(box(0.16, 0.16, 1.1, 0, 0.1, 0).rotateY(i * Math.PI / 3).translate(0, 0, 1.9), DARK_WOOD));
    return mergeGeometries([
        ...tent(-2.1, -0.4, 0.5, ORANGE), ...tent(2, -0.8, -0.6, 0xf0c04a), ...logs,
        paint(new THREE.ConeGeometry(0.34, 0.95, 5).translate(0, 0.6, 1.9), 0xffb347), paint(new THREE.ConeGeometry(0.17, 0.55, 5).translate(0.05, 0.5, 2), 0xfff0a0),
        paint(box(0.1, 3.6, 0.1, 0, 1.7, -2.2), DARK_WOOD), paint(box(1.2, 0.7, 0.06, 0.6, 3.1, -2.2), RED),
        paint(box(0.7, 0.55, 0.7, 3.4, 0.25, 1.1), WOOD)
    ]);
}

// Someone with both arms up
function person(shirt) {
    const arm = side => paint(box(0.13, 0.62, 0.13, 0, 0.31, 0).rotateZ(-side * 0.45).translate(side * 0.2, 0.95, 0), shirt);
    return mergeGeometries([
        paint(box(0.36, 0.55, 0.24, 0, 0.27, 0), 0x3d4657), paint(box(0.42, 0.55, 0.28, 0, 0.8, 0), shirt), arm(-1), arm(1),
        paint(new THREE.IcosahedronGeometry(0.23, 0).translate(0, 1.33, 0), 0xe8b98f), paint(new THREE.ConeGeometry(0.25, 0.26, 6).translate(0, 1.58, 0), 0x5a4030)
    ]);
}

export const RESCUE_MODELS = { boat: boat(), camp: camp(), person: person(0xf0c04a), otherPerson: person(0x3f9a7a) };
const PEOPLE = { boat: [[0.1, 0.95, -0.15], [0.35, 0.95, -2.5]], camp: [[-0.9, 0, 2.7], [1.1, 0, 2.6]] };

const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
const PUFFS = 9, SMOKE_TIME = 7;  // Seconds until a puff of the smoke signal is gone
const scenes = {};
let shown = null, time = 0;

// Adds both of them to the scene, where they stay hidden until they're needed
export function createRescue(world) {
    const puff = new THREE.IcosahedronGeometry(1, 0), smokeMaterial = new THREE.MeshBasicMaterial({ color: 0xff6a4a, transparent: true, opacity: 0.8 });
    for (const kind of ['boat', 'camp']) {
        const group = new THREE.Group(), smoke = [], people = [];
        const add = (geometry, itsMaterial, place) => {
            const mesh = new THREE.Mesh(geometry, itsMaterial);
            mesh.position.set(...place);
            group.add(mesh);
            return mesh;
        };
        add(RESCUE_MODELS[kind], material, [0, 0, 0]).castShadow = true;
        PEOPLE[kind].forEach((place, i) => people.push(add(i ? RESCUE_MODELS.otherPerson : RESCUE_MODELS.person, material, place)));
        for (let i = 0; i < PUFFS; i++) {
            const mesh = add(puff, smokeMaterial, [0, 0, 0]);
            mesh.userData.noOutline = true;
            smoke.push(mesh);
        }
        scenes[kind] = { group, smoke, people };
        world.add(group);
    }
}

// place: see findRescue
export function showRescue(place) {
    shown = place;
    for (const [kind, { group }] of Object.entries(scenes)) {
        group.visible = place?.kind === kind;
        if (!group.visible) continue;
        group.position.set(place.x, place.height, place.z);
        group.rotation.set(0, place.angle, 0);
        if (kind === 'camp') group.quaternion.premultiply(slope.setFromUnitVectors(UP, getNormal(place)));
    }
}

// Which way is up on the ground there, so the tents stand on it with both sides
const UP = new THREE.Vector3(0, 1, 0), normal = new THREE.Vector3(), slope = new THREE.Quaternion();
function getNormal({ x, z }, reach = 3) {
    const rise = (dx, dz) => calculateNaturalHeight(x + dx, z + dz) - calculateNaturalHeight(x - dx, z - dz);
    return normal.set(-rise(reach, 0), reach * 2, -rise(0, reach)).normalize();
}

// The smoke stops once they're safe
export function updateRescue(deltaTime, isSafe) {
    if (!shown) return;
    time += deltaTime;
    const { group, smoke, people } = scenes[shown.kind];
    if (shown.kind === 'boat') {
        group.rotation.set(Math.sin(time * 0.9) * 0.07, shown.angle, Math.sin(time * 1.3) * 0.09);
        group.position.y = shown.height + Math.sin(time * 1.1) * 0.2;
    }
    people.forEach((person, i) => {
        person.position.y = PEOPLE[shown.kind][i][1] + Math.abs(Math.sin(time * (isSafe ? 6 : 3.4) + i * 1.7)) * (isSafe ? 0.5 : 0.16);
    });
    smoke.forEach((puff, i) => {
        const age = (time / SMOKE_TIME + i / PUFFS) % 1;
        puff.position.set(Math.sin(age * 5 + i) * 0.5 + age * 3, 2.4 + age * 17, (shown.kind === 'boat' ? 0.5 : 1.9) + Math.cos(age * 4 + i) * 0.4);
        puff.scale.setScalar(Math.max(isSafe ? 0 : (0.35 + age * 1.5) * Math.min(1, (1 - age) * 3), 0.001));
        puff.rotation.set(i, age * 3, 0);
    });
}

//===============================================
// Finding a place for them
//===============================================
const CAMP_HEIGHT = 33;  // Above the water

// Is everything around this point like this? A few points on a circle are enough
function isAround(x, z, radius, check) {
    for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        if (!check(calculateNaturalHeight(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius))) return false;
    }
    return true;
}

// Is this a good place for a boat or a camp? Returns { kind, x, z, height, angle, name } or null
export function findRescue(x, z) {
    const height = calculateNaturalHeight(x, z);
    const place = { x, z, angle: Math.random() * Math.PI * 2 };
    if (height < WATER_LEVEL - 2.5) {
        if (!isAround(x, z, 12, other => other < WATER_LEVEL - 1.2)) return null;
        return { ...place, id: 'boat', kind: 'boat', height: WATER_LEVEL, name: 'Broken Boat' };
    }
    if (height > WATER_LEVEL + CAMP_HEIGHT) {
        const town = getTownAt(x, z);
        if (town && Math.hypot(town.x - x, town.z - z) < town.blend + 20) return null;
        if (!isAround(x, z, 3.5, other => Math.abs(other - height) < 1.3)) return null;
        return { ...place, id: 'camp', kind: 'camp', height, name: 'Mountain Camp' };
    }
    return null;
}
