import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Cloud management
export const CLOUD_CONFIG = {
    MAX_CLOUDS: 34,                     // Number of clouds in the scene
    REACH: 330,                         // Clouds farther away than this come back in front of the plane
    GROW_DISTANCE: 80,                  // Distance over which they grow in and shrink out
    HEIGHT: { min: 62, max: 100 },      // Height in the world, just above the highest peaks
    SIZE: { min: 0.8, max: 2.1 },
    WIND: { x: 1.1, z: 0.5 },           // Units per second
    SHAPES: 6                           // Number of different clouds
};

// All clouds share a few shapes and one material
let shapes = null;
const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    flatShading: true,
    // A bit of their own light, so the side in the shade isn't gray like a rock
    emissive: 0xffffff,
    emissiveIntensity: 0.34
});

let swelling = 1;
/** @type {Array} */ let clouds = [];  // Meshes. Their world position is in userData

// A cloud is a row of low-poly spheres, big in the middle, squashed flat at the bottom
function createShape() {
    const puffs = [];
    const count = 5 + Math.floor(Math.random() * 4);
    for (let i = 0; i < count; i++) {
        const along = (i / (count - 1) - 0.5) * 2;             // -1 to 1
        const radius = (1 - Math.abs(along) * 0.6) * (2.6 + Math.random() * 1.3);
        const puff = new THREE.IcosahedronGeometry(radius, 1);
        puff.rotateY(Math.random() * 6).rotateX(Math.random() * 6);
        puff.translate(along * count * 1.15, radius * 0.45 + Math.random() * 0.8, (Math.random() - 0.5) * 3.6);
        const corners = puff.attributes.position;
        for (let j = 0; j < corners.count; j++) {
            if (corners.getY(j) < 0) corners.setY(j, corners.getY(j) * 0.18);
        }
        puff.deleteAttribute('uv');
        puffs.push(puff);
    }
    return mergeGeometries(puffs);
}

function placeCloud(cloud, x, z) {
    const { HEIGHT, SIZE } = CLOUD_CONFIG;
    cloud.userData = {
        x, z,
        y: THREE.MathUtils.lerp(HEIGHT.min, HEIGHT.max, Math.random()),
        size: THREE.MathUtils.lerp(SIZE.min, SIZE.max, Math.random() ** 1.6),
        speed: 0.7 + Math.random() * 0.6
    };
    cloud.rotation.y = Math.random() * Math.PI * 2;
}

export function initializeClouds(scene) {
    shapes ??= Array.from({ length: CLOUD_CONFIG.SHAPES }, createShape);
    for (let i = 0; i < CLOUD_CONFIG.MAX_CLOUDS; i++) {
        const cloud = new THREE.Mesh(shapes[i % shapes.length], material);
        cloud.name = 'cloud';
        cloud.castShadow = true;
        scene.add(cloud);
        clouds.push(cloud);
    }
    resetClouds({ x: 0, z: 0 });
}

// Spread the clouds around a place in the world
export function resetClouds(noiseOffset) {
    for (const cloud of clouds) {
        const angle = Math.random() * Math.PI * 2;
        const distance = Math.sqrt(Math.random()) * CLOUD_CONFIG.REACH;
        placeCloud(cloud, noiseOffset.x + Math.cos(angle) * distance, noiseOffset.z + Math.sin(angle) * distance);
    }
}

export function updateClouds(noiseOffset, forward, deltaTime) {
    const { REACH, GROW_DISTANCE, WIND } = CLOUD_CONFIG;
    for (const cloud of clouds) {
        const place = cloud.userData;
        place.x += WIND.x * place.speed * deltaTime;
        place.z += WIND.z * place.speed * deltaTime;

        let distance = Math.hypot(place.x - noiseOffset.x, place.z - noiseOffset.z);
        if (distance > REACH) {
            const angle = Math.atan2(forward.x, forward.z) + (Math.random() - 0.5) * Math.PI * 1.2;
            placeCloud(cloud, noiseOffset.x + Math.sin(angle) * REACH * 0.99, noiseOffset.z + Math.cos(angle) * REACH * 0.99);
            distance = REACH * 0.99;
        }
        const grown = THREE.MathUtils.smoothstep(REACH - distance, 0, GROW_DISTANCE);
        cloud.scale.setScalar(Math.max(place.size * grown * swelling, 0.001));
        cloud.position.set(cloud.userData.x - noiseOffset.x, cloud.userData.y - noiseOffset.y, cloud.userData.z - noiseOffset.z);
    }
}

// Clouds glow a little in the color of the sky, and get darker and bigger before it rains
export function tintClouds(color, night, overcast) {
    material.color.setScalar(1 - overcast * 0.45);
    swelling = 1 + overcast * 0.5;
    material.emissive.copy(color);
    material.emissiveIntensity = THREE.MathUtils.lerp(0.34, 0.14, night);
}
