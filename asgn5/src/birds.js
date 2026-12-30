import * as THREE from 'three';
import { calculateTerrainHeight } from './terrain.js';

// Small flocks that circle over the land and follow no one
const FLOCKS = 4;
const BIRDS_PER_FLOCK = 9;
const REACH = 260;           // Flocks farther away than this move to a new place ahead of the plane
const SPEED = 9;

const flapTime = { value: 0 };
let mesh = null;
const flocks = [];

export function createBirds(scene) {
    // Two triangles for the wings and one for the tail. x is how far out on the wing
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
        0, 0, 0.35, 0, 0, -0.25, 1, 0, -0.15,
        0, 0, 0.35, -1, 0, -0.15, 0, 0, -0.25,
        0, 0, -0.1, -0.16, 0, -0.55, 0.16, 0, -0.55
    ]), 3));
    geometry.computeVertexNormals();

    const material = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, side: THREE.DoubleSide, roughness: 1 });
    material.onBeforeCompile = (shader) => {
        shader.uniforms.flapTime = flapTime;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float flapTime;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
                transformed.y += abs(position.x) * (0.15 + 0.6 * sin(flapTime * 9.0 + float(gl_InstanceID) * 1.7));`);
    };
    mesh = new THREE.InstancedMesh(geometry, material, FLOCKS * BIRDS_PER_FLOCK);
    mesh.name = 'birds';
    mesh.frustumCulled = false;
    mesh.userData.noOutline = true;
    scene.add(mesh);

    for (let i = 0; i < FLOCKS; i++) flocks.push({ x: Infinity, y: 0, z: 0, heading: 0, turn: 0 });
}

// The next update gives flocks without a position a new one
export function resetBirds() {
    for (const flock of flocks) flock.x = Infinity;
}

const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), rotation = new THREE.Quaternion();
const scale = new THREE.Vector3(0.75, 0.75, 0.75), euler = new THREE.Euler(0, 0, 0, 'YXZ');

export function updateBirds(noiseOffset, forward, deltaTime) {
    if (!mesh) return;
    flapTime.value += deltaTime;

    flocks.forEach((flock, i) => {
        if (Math.hypot(flock.x - noiseOffset.x, flock.z - noiseOffset.z) > REACH) {
            const isFirst = !Number.isFinite(flock.x);
            const angle = Math.atan2(forward.x, forward.z) + (Math.random() - 0.5) * (isFirst ? 5 : 2);
            const distance = REACH * (isFirst ? 0.3 + Math.random() * 0.6 : 0.95);
            flock.x = noiseOffset.x + Math.sin(angle) * distance;
            flock.z = noiseOffset.z + Math.cos(angle) * distance;
            flock.y = calculateTerrainHeight(flock.x, flock.z, { x: 0, z: 0 }) + 22;
            flock.heading = Math.random() * Math.PI * 2;
            flock.turn = (Math.random() - 0.5) * 0.35;
        }
        flock.heading += flock.turn * deltaTime;
        flock.x += Math.sin(flock.heading) * SPEED * deltaTime;
        flock.z += Math.cos(flock.heading) * SPEED * deltaTime;
        const goal = calculateTerrainHeight(flock.x + Math.sin(flock.heading) * 25, flock.z + Math.cos(flock.heading) * 25, { x: 0, z: 0 }) + 16 + i * 4;
        flock.y = THREE.MathUtils.lerp(flock.y, goal, 1 - Math.exp(-0.7 * deltaTime));

        rotation.setFromEuler(euler.set(0, flock.heading, -flock.turn * 1.5));
        for (let bird = 0; bird < BIRDS_PER_FLOCK; bird++) {
            // V formation, a little uneven
            const side = bird % 2 ? 1 : -1, row = Math.ceil(bird / 2);
            position.set(side * row * 1.7, Math.sin(flapTime.value * 0.9 + bird * 2) * 0.5, -row * 1.6 + Math.sin(bird * 5) * 0.5);
            position.applyQuaternion(rotation);
            position.x += flock.x - noiseOffset.x;
            position.y += flock.y - noiseOffset.y;
            position.z += flock.z - noiseOffset.z;
            mesh.setMatrixAt(i * BIRDS_PER_FLOCK + bird, matrix.compose(position, rotation, scale));
        }
    });
    mesh.instanceMatrix.needsUpdate = true;
}
