import * as THREE from 'three';
import { createNoise2D } from 'https://cdn.skypack.dev/simplex-noise';
import { camera } from './camera.js';

//===============================================
// Global Variables
//===============================================
/** @type {Array<THREE.Mesh>} */ let trailParticles = [];  // Array to track active trail particles
/** @type {THREE.Group} */ const trailGroup = new THREE.Group();
trailGroup.name = 'trail';
trailGroup.userData.noOutline = true;
/** @type {number} */ let currentTime = 0;      // Milliseconds of flying, stands still while paused
/** @type {number} */ let lastSpawnTime = 0;    // Track last spawn time
/** @type {Object} */ let lastNoiseOffset = { x: 0, z: 0 };  // Track last offset for smooth movement
/** @type {boolean} */ let isFadingOut = false;  // True after a crash: no new puffs, the rest age out

// Constants and Configuration
const TRAIL_CONFIG = {
    MAX_PARTICLES: 100,            // Maximum number of trail particles (doubled from 50)
    SPAWN_INTERVAL: 33,            // Milliseconds between spawns
    LIFETIME: 2000,               // How long each particle lives (ms)
    SIZE: { min: 0.3, max: 0.5 }, // Size range for trail particles
    COLOR: 0xE0E0E0,              // Light grey color
    FADE_START: 0.7,              // When to start fading (percentage of lifetime)
    CAMERA_FADE: { CLOSE: 5, FAR: 14 },  // Distance from the camera where it's gone, and where it's normal again
    SPAWN_DISTANCE: -1.2,         // Distance behind airplane to spawn particles (closer to tail)
    SPAWN_OFFSET: { y: -0.5 },    // Vertical offset relative to spawn position
    POSITION_VARIANCE: 0.3,       // How much to vary x,y position
    MOVE_SPEED: 1.0 * (1/2)       // Match terrain speed normalization
};

// Helper Functions
const noise2D = createNoise2D();
const createNoiseTexture = () => {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    
    // randomize offset
    const offsetX = Math.random() * 1000;
    const offsetY = Math.random() * 1000;
    
    for (let i = 0; i < size; i++) {
        for (let j = 0; j < size; j++) {
            const index = (i * size + j) * 4;
            const noise = (noise2D((i + offsetX) * 0.05, (j + offsetY) * 0.05) + 1) * 0.5;
            data[index] = 255;     // R
            data[index + 1] = 255; // G
            data[index + 2] = 255; // B
            data[index + 3] = noise * 255; // A - opacity
        }
    }
    
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.needsUpdate = true;
    return texture;
};
// Shared by every particle: making new ones per puff was slow and filled up GPU memory
const particleGeometry = new THREE.BoxGeometry(1, 1, 1);
const noiseTextures = Array.from({ length: 8 }, createNoiseTexture);
const randomNoiseTexture = () => noiseTextures[Math.floor(Math.random() * noiseTextures.length)];

function createTrailParticle(x, y, z) {
    const size = Math.random() * (TRAIL_CONFIG.SIZE.max - TRAIL_CONFIG.SIZE.min) + TRAIL_CONFIG.SIZE.min;
    const material = new THREE.MeshStandardMaterial({
        color: TRAIL_CONFIG.COLOR,
        transparent: true,
        opacity: 0.8,
        roughness: 0.7,
        metalness: 0.2,
        depthWrite: false,
        map: randomNoiseTexture(),
        alphaMap: randomNoiseTexture()
    });

    const particle = new THREE.Mesh(particleGeometry, material);
    particle.position.set(x, y, z);
    particle.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    particle.userData = { createdAt: currentTime, size };
    return particle;
}

//===============================================
// Main Functions
//===============================================
export function updateTrail(airplane, noiseOffset, deltaTime) {
    if (!airplane) return;

    currentTime += deltaTime * 1000;
    
    // Calculate the change in offset
    const deltaX = noiseOffset.x - lastNoiseOffset.x;
    const deltaZ = noiseOffset.z - lastNoiseOffset.z;
    const deltaY = (noiseOffset.y || 0) - (lastNoiseOffset.y || 0);
    lastNoiseOffset.x = noiseOffset.x;
    lastNoiseOffset.z = noiseOffset.z;
    lastNoiseOffset.y = noiseOffset.y || 0;

    // Don't spawn new particles if fading out
    if (!isFadingOut) {
        // Spawn new particle if enough time has passed
        if (currentTime - lastSpawnTime > TRAIL_CONFIG.SPAWN_INTERVAL && 
            trailParticles.length < TRAIL_CONFIG.MAX_PARTICLES) {
        
        // Get airplane's position and rotation
        const airplanePos = new THREE.Vector3();
        airplane.getWorldPosition(airplanePos);
        
        // Calculate spawn position behind the airplane with random variation
        // Use local space: behind is negative Z, then transform to world space
        const spawnOffset = new THREE.Vector3(
            (Math.random() - 0.5) * TRAIL_CONFIG.POSITION_VARIANCE,
            TRAIL_CONFIG.SPAWN_OFFSET.y,
            TRAIL_CONFIG.SPAWN_DISTANCE  // Negative Z = behind the airplane
        );
        // Transform to world space using airplane's rotation
        spawnOffset.applyQuaternion(airplane.quaternion);
        
        // Calculate spawn position (airplane is at origin, so just use the offset)
        const spawnPos = airplanePos.clone().add(spawnOffset);
        
        const particle = createTrailParticle(
            spawnPos.x,
            spawnPos.y,
            spawnPos.z
        );
        
            trailGroup.add(particle);
            trailParticles.push(particle);
            lastSpawnTime = currentTime;
        }
    }

    // Update existing particles (iterate backwards to safely remove items)
    for (let index = trailParticles.length - 1; index >= 0; index--) {
        const particle = trailParticles[index];
        
        // Calculate age and lifetime ratio (works for both normal and fade-out)
        const age = currentTime - particle.userData.createdAt;
        const lifetimeRatio = age / TRAIL_CONFIG.LIFETIME;
        
        // Get smaller with age
        particle.scale.setScalar(particle.userData.size * (1 - lifetimeRatio * 0.6));

        // Fade at the end of its life, and close to the camera, which flies right through the trail
        const fade = Math.min((1 - lifetimeRatio) / (1 - TRAIL_CONFIG.FADE_START), 1);
        const { CLOSE, FAR } = TRAIL_CONFIG.CAMERA_FADE;
        const nearCamera = THREE.MathUtils.smoothstep(particle.position.distanceTo(camera.position), CLOSE, FAR);
        particle.material.opacity = 0.8 * fade * nearCamera;
        
        // Remove old particles based on normal lifetime
        if (age > TRAIL_CONFIG.LIFETIME) {
            trailGroup.remove(particle);
            particle.material.dispose();
            trailParticles.splice(index, 1);
            continue; // Skip movement updates for removed particles
        }
        
        // Move particles in sync with terrain chunk group (same as clouds)
        // This happens regardless of fade-out state, but movement may be zero when crashed
        // Chunk group moves at -noiseOffset, so particles should move at -deltaX, -deltaZ, -deltaY
        particle.position.x -= deltaX;  // Same as clouds
        particle.position.z -= deltaZ;  // Same as clouds
        particle.position.y -= deltaY;   // Same as clouds
    }
}

// Stop the trail (called when plane crashes). The puffs already in the air keep their real
// ages, so they disappear one by one from the oldest to the newest, same as when flying
export function fadeOutTrail() {
    isFadingOut = true;
}

export function clearTrail(scene) {
    trailParticles.forEach((particle) => {
        trailGroup.remove(particle);
        particle.material.dispose();
    });
    scene.add(trailGroup);
    trailParticles = [];
    isFadingOut = false;
} 