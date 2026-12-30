import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paint, palmTrunk, palmLeaves } from './shapes.js';

//===============================================
// Trees, rocks, and other things that grow. One instanced mesh per kind and terrain chunk
//===============================================
export const sceneryMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 });

const trunk = (bottom, top, height, color) => paint(new THREE.CylinderGeometry(top, bottom, height, 5, 1, true).translate(0, height / 2 - 0.25, 0), color);

function pine() {
    return mergeGeometries([
        trunk(0.2, 0.13, 1, 0x6a4a35),
        paint(new THREE.ConeGeometry(1.1, 1.9, 6).translate(0, 1.6, 0), 0x2f6b3f),
        paint(new THREE.ConeGeometry(0.8, 1.7, 6).rotateY(0.5).translate(0, 2.7, 0), 0x3a7a47)
    ]);
}

function snowyPine() {
    const cones = [[1.15, 1.7, 1.4], [0.9, 1.6, 2.4], [0.6, 1.5, 3.3]].map(([radius, height, y], i) =>
        [
            paint(new THREE.ConeGeometry(radius, height, 6).rotateY(i * 0.5).translate(0, y, 0), 0x3d6b62),
            // Snow that covers the upper part of each layer
            paint(new THREE.ConeGeometry(radius * 0.68, height * 0.66, 6, 1, true).rotateY(i * 0.5).translate(0, y + height * 0.2, 0), 0xeef4fb)
        ]);
    return mergeGeometries([trunk(0.2, 0.13, 1, 0x5a4538), ...cones.flat()]);
}

function roundTree() {
    return mergeGeometries([
        trunk(0.2, 0.14, 1.4, 0x7a5a40),
        paint(new THREE.IcosahedronGeometry(1.15, 0).scale(1, 1.1, 1).translate(0, 2.1, 0), 0x5f9a45)
    ]);
}

// White crown, so the tints decide its autumn color
function autumnTree() {
    return mergeGeometries([
        trunk(0.22, 0.14, 1.5, 0x5f4433),
        paint(new THREE.IcosahedronGeometry(1.1, 0).scale(1.1, 1, 1.1).translate(0.1, 2.2, 0), 0xffffff),
        paint(new THREE.IcosahedronGeometry(0.75, 0).translate(-0.5, 2.9, 0.3), 0xf2ece0)
    ]);
}

function birch() {
    return mergeGeometries([
        trunk(0.12, 0.08, 2.4, 0xe9e6de),
        paint(new THREE.IcosahedronGeometry(0.8, 0).scale(1, 1.6, 1).translate(0, 2.9, 0), 0xe5b93c)
    ]);
}

function poplar() {
    return mergeGeometries([
        trunk(0.16, 0.12, 1, 0x6f5540),
        paint(new THREE.IcosahedronGeometry(0.75, 0).scale(1, 2.7, 1).translate(0, 2.6, 0), 0x558f3e)
    ]);
}

function palm() {
    const { pieces, top } = palmTrunk(2.9, 0.7);
    return mergeGeometries([
        ...pieces.map((piece, i) => paint(piece, i % 2 ? 0x8f6b48 : 0xa9835a)),
        ...palmLeaves(8, 1.7).map((leaf, i) => paint(leaf.translate(...top), [0x4c9c48, 0x63b24f, 0x3f8c45][i % 3])),
        ...[0.4, 2.5, 4.6].map(angle => paint(new THREE.OctahedronGeometry(0.19, 0).translate(top[0] + Math.cos(angle) * 0.17, top[1] - 0.14, Math.sin(angle) * 0.17), 0x6f4527))
    ]);
}

function cactus() {
    const arm = (x, y, height) => [
        paint(new THREE.CylinderGeometry(0.15, 0.15, Math.abs(x) * 1.1, 5).rotateZ(Math.PI / 2).translate(x / 2, y, 0), 0x4c8a4f),
        paint(new THREE.CylinderGeometry(0.13, 0.15, height, 5).translate(x, y + height / 2 - 0.1, 0), 0x569659)
    ];
    return mergeGeometries([
        paint(new THREE.CylinderGeometry(0.2, 0.25, 2.5, 6).translate(0, 1, 0), 0x4f8f52),
        ...arm(0.65, 1.05, 0.9), ...arm(-0.6, 0.75, 0.75)
    ]);
}

function bush() {
    return paint(new THREE.IcosahedronGeometry(0.6, 0).scale(1.2, 0.75, 1).translate(0, 0.25, 0), 0xffffff);
}

function rock() {
    return paint(new THREE.DodecahedronGeometry(0.8, 0).scale(1.2, 0.8, 1), 0x8d8378);
}

function iceSpikes() {
    return mergeGeometries([[0, 0, 2.6, 0], [0.55, 0.2, 1.6, 0.35], [-0.45, 0.35, 1.3, -0.4]].map(([x, z, height, tilt]) =>
        paint(new THREE.ConeGeometry(0.42, height, 5).translate(0, height / 2 - 0.3, 0).rotateZ(-tilt).translate(x, 0, z), 0xa9dcf0)));
}

function hayBale() {
    return paint(new THREE.CylinderGeometry(0.62, 0.62, 0.95, 9).rotateZ(Math.PI / 2).translate(0, 0.5, 0), 0xdcb654);
}

const WHITE = [0xffffff];
const KINDS = {
    pine: { geometry: pine(), size: [0.85, 1.6], tints: [0xffffff, 0xdfeedd, 0xc9e6c9, 0xf0f5d8] },
    snowyPine: { geometry: snowyPine(), size: [0.8, 1.5], tints: [0xffffff, 0xe6f0ff] },
    round: { geometry: roundTree(), size: [0.75, 1.35], tints: [0xffffff, 0xf3f0c4, 0xe2f2cf, 0xffe0b0] },
    autumn: { geometry: autumnTree(), size: [0.8, 1.5], tints: [0xd9632b, 0xc8442a, 0xe89a35, 0xe3b53c, 0xa93a2c, 0xcf7a2e] },
    birch: { geometry: birch(), size: [0.8, 1.4], tints: [0xffffff, 0xffe2b8, 0xf6ffc8] },
    poplar: { geometry: poplar(), size: [0.9, 1.4], tints: [0xffffff, 0xeaf5cc] },
    palm: { geometry: palm(), size: [0.8, 1.45], tints: [0xffffff, 0xf4ffd9] },
    cactus: { geometry: cactus(), size: [0.6, 1.3], tints: [0xffffff, 0xe8f5c8] },
    bush: { geometry: bush(), size: [0.6, 1.2], tints: [0x7f8f4a, 0x9a8a4c, 0x6f8a45] },
    rock: { geometry: rock(), size: [0.5, 1.7], tints: [0xffffff, 0xe6e0da, 0xd6d6de] },
    redRock: { geometry: rock(), size: [0.5, 2.2], tints: [0xffb087, 0xf09a72, 0xffc29a] },
    ice: { geometry: iceSpikes(), size: [0.6, 1.8], tints: WHITE },
    hay: { geometry: hayBale(), size: [0.9, 1.2], tints: WHITE }
};
// The models on their own, for the stamps
export const PLANTS = Object.fromEntries(Object.entries(KINDS).map(([kind, { geometry }]) => [kind, geometry]));

export const createSpots = () => Object.fromEntries(Object.keys(KINDS).map(kind => [kind, []]));

const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();

// spots: { pine: [x, y, z, random, size, ...], round: [...], ... }, relative to the chunk
export const SPOT_SIZE = 5;  // Numbers per plant

export function createScenery(spots) {
    const group = new THREE.Group();
    group.name = 'scenery';
    for (const [name, list] of Object.entries(spots)) {
        const count = list.length / SPOT_SIZE;
        if (!count) continue;
        const { geometry, size, tints } = KINDS[name];
        const mesh = new THREE.InstancedMesh(geometry, sceneryMaterial, count);
        for (let i = 0; i < count; i++) {
            const random = list[i * SPOT_SIZE + 3];
            const other = (random * 97.31) % 1;
            position.fromArray(list, i * SPOT_SIZE);
            rotation.setFromAxisAngle(up, random * 50);
            const height = THREE.MathUtils.lerp(size[0], size[1], other) * list[i * SPOT_SIZE + 4];
            scale.set(height * (0.85 + 0.3 * random), height, height * (0.85 + 0.3 * random));
            mesh.setMatrixAt(i, matrix.compose(position, rotation, scale));
            mesh.setColorAt(i, tint.set(tints[Math.floor((random * 53.7) % 1 * tints.length)]));
        }
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        group.add(mesh);
    }
    return group;
}
