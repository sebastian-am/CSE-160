import * as THREE from 'three';
import { calculateTerrainHeight } from './terrain.js';

//===============================================
// Configuration (sizes in world units, times in seconds)
//===============================================
const MAX_VOXELS = 600;

const EXPLOSION_CONFIG = {
    FIREBALL: { COUNT: 60, SPEED: [5, 14], SIZE: [0.5, 1.35], COOL: [0.5, 1.1], LIFE: [2.2, 4.2], DRAG: 4 },
    // Smaller blasts that go off just after the main one
    SECONDARY: { DELAYS: [0.16, 0.34, 0.6], COUNT: 14, OFFSET: 1.8, SPEED: [3, 9], SIZE: [0.4, 1.0] },
    SPARKS: { COUNT: 45, SPEED: [12, 30], SIZE: [0.08, 0.18], LIFE: [0.4, 1.1], GRAVITY: 16 },
    DEBRIS: { COUNT: 22, BURNING: 9, SPEED: [7, 17], GRAVITY: 15, SPIN: 14, BOUNCE: 0.35, BURN_TIME: 1.6 },
    DUST: { COUNT: 30, SPEED: [11, 16], SIZE: [0.35, 0.8], LIFE: [0.7, 1.4], DRAG: 3 },
    WRECK_FIRE_INTERVAL: 0.07,  // Time between flames from the burning wreck
    LIGHT: { FLASH: 2600, FLASH_FADE: 7, FIRE: 160, HEIGHT: 2.5 },
    SHAKE: { AMOUNT: 0.45, FADE: 5 }
};

// Fire cools through these colors, then turns into smoke. Values above 1 are what makes
// it glow, since the scene lights are dim
const FIRE_COLORS = [
    { at: 0.0, color: new THREE.Color(14, 12, 8) },     // White hot
    { at: 0.15, color: new THREE.Color(12, 7, 1.2) },   // Yellow
    { at: 0.45, color: new THREE.Color(8, 2.2, 0.2) },  // Orange
    { at: 0.8, color: new THREE.Color(2.4, 0.3, 0.06) } // Red
];
const DUST_COLOR = new THREE.Color(0.42, 0.38, 0.33);
const DEBRIS_COLORS = [0xc8421a, 0xc8421a, 0xa03012, 0x2b2b2b, 0xd8d2c4].map(c => new THREE.Color(c));

//===============================================
// State
//===============================================
/** @type {Array} */ let voxels = [];  // Every live piece: fire, smoke, sparks, dust and debris
/** @type {THREE.InstancedMesh} */ let voxelMesh = null;  // Draws all of them in one call
/** @type {THREE.PointLight} */ let blastLight = null;
/** @type {boolean} */ let hasExploded = false;
/** @type {number} */ let explosionTime = 0;
/** @type {number} */ let nextWreckFlame = 0;
const origin = new THREE.Vector3();
const groundNormal = new THREE.Vector3(0, 1, 0);
const worldOffset = { x: 0, y: 0, z: 0 };
const shakeOffset = new THREE.Vector3();

// Reused every frame
const dummy = new THREE.Object3D();
const color = new THREE.Color();
const normal = new THREE.Vector3();

//===============================================
// Helpers
//===============================================
const random = ([min, max]) => min + Math.random() * (max - min);
const spread = (amount) => (Math.random() - 0.5) * 2 * amount;

// Terrain height as it appears in the scene, where the plane sits at the origin
function groundHeight(x, z) {
    return calculateTerrainHeight(x + worldOffset.x, z + worldOffset.z, { x: 0, z: 0 }) - worldOffset.y;
}

function getGroundNormal(x, z, target) {
    const step = 1;
    return target.set(
        groundHeight(x - step, z) - groundHeight(x + step, z),
        step * 2,
        groundHeight(x, z - step) - groundHeight(x, z + step)
    ).normalize();
}

// Random direction pointing away from the ground, so nothing launches into a mountainside
function blastDirection() {
    const direction = new THREE.Vector3().randomDirection();
    const facing = direction.dot(groundNormal);
    if (facing < 0) direction.addScaledVector(groundNormal, -2 * facing);
    return direction;
}

function addVoxel(options) {
    if (voxels.length >= MAX_VOXELS) return;
    voxels.push({
        kind: 'fire',
        velocity: new THREE.Vector3(),
        rotation: new THREE.Vector3(spread(Math.PI), spread(Math.PI), spread(Math.PI)),
        spin: new THREE.Vector3(spread(2), spread(2), spread(2)),
        size: new THREE.Vector3(1, 1, 1),
        age: 0,       // Negative age = waiting to go off
        life: 1,
        drag: 0,
        gravity: 0,   // Negative = rises
        ...options
    });
}

// startHeat skips ahead in FIRE_COLORS: 0 is a white-hot blast, higher is an ordinary flame
function addFire(position, velocity, { size, cool, life, drag = 3, rise = 5, delay = 0, startHeat = 0 }) {
    const smokeShade = 0.1 + Math.random() * 0.14;
    addVoxel({
        position, velocity, cool, life, drag, startHeat,
        gravity: -rise,
        age: -delay,
        size: new THREE.Vector3(size, size, size),
        smoke: new THREE.Color(smokeShade, smokeShade * 0.96, smokeShade * 0.93)
    });
}

//===============================================
// Spawning
//===============================================
function spawnFireball(center, count, speed, size, delay = 0) {
    const { COOL, LIFE, DRAG } = EXPLOSION_CONFIG.FIREBALL;
    for (let i = 0; i < count; i++) {
        const direction = blastDirection();
        // Slower pieces stay in the middle, so make those the biggest and hottest
        const push = Math.random();
        addFire(
            center.clone().addScaledVector(direction, 0.3),
            direction.multiplyScalar(speed[0] + push * (speed[1] - speed[0])),
            {
                size: size[1] - push * (size[1] - size[0]),
                cool: random(COOL) * (1.2 - push * 0.4),
                life: random(LIFE),
                drag: DRAG,
                rise: 5 + Math.random() * 5,
                delay
            }
        );
    }
}

function spawnSparks() {
    const { COUNT, SPEED, SIZE, LIFE, GRAVITY } = EXPLOSION_CONFIG.SPARKS;
    for (let i = 0; i < COUNT; i++) {
        const size = random(SIZE);
        addVoxel({
            kind: 'spark',
            position: origin.clone(),
            velocity: blastDirection().multiplyScalar(random(SPEED)),
            size: new THREE.Vector3(size, size, size * 6),  // Long streaks along the flight path
            life: random(LIFE),
            drag: 1.2,
            gravity: GRAVITY
        });
    }
}

function spawnDebris() {
    const { COUNT, BURNING, SPEED, GRAVITY, SPIN } = EXPLOSION_CONFIG.DEBRIS;
    for (let i = 0; i < COUNT; i++) {
        const velocity = blastDirection().multiplyScalar(random(SPEED));
        velocity.y += 4;
        addVoxel({
            kind: 'debris',
            position: origin.clone(),
            velocity,
            // Flat planks and chunks, like broken wings and fuselage
            size: new THREE.Vector3(random([0.2, 0.9]), random([0.06, 0.22]), random([0.15, 0.45])),
            spin: new THREE.Vector3(spread(SPIN), spread(SPIN), spread(SPIN)),
            color: DEBRIS_COLORS[Math.floor(Math.random() * DEBRIS_COLORS.length)],
            burning: i < BURNING,
            nextFlame: 0,
            life: Infinity,
            drag: 0.25,
            gravity: GRAVITY
        });
    }
}

// Ring of dust racing outward along the ground
function spawnDust() {
    const { COUNT, SPEED, SIZE, LIFE, DRAG } = EXPLOSION_CONFIG.DUST;
    for (let i = 0; i < COUNT; i++) {
        const angle = (i / COUNT) * Math.PI * 2 + spread(0.1);
        const speed = random(SPEED);
        const size = random(SIZE);
        addVoxel({
            kind: 'dust',
            position: origin.clone(),
            velocity: new THREE.Vector3(Math.cos(angle) * speed, 0, Math.sin(angle) * speed),
            size: new THREE.Vector3(size, size, size),
            life: random(LIFE),
            drag: DRAG
        });
    }
}

// Create explosion at position
export function createExplosion(scene, x, y, z, noiseOffset) {
    if (hasExploded) return; // Prevent multiple explosions
    hasExploded = true;
    explosionTime = 0;
    nextWreckFlame = 0.5;
    Object.assign(worldOffset, noiseOffset);

    origin.set(x, Math.max(y, groundHeight(x, z) + 0.3), z);
    getGroundNormal(x, z, groundNormal);
    blastLight.position.copy(origin).addScaledVector(groundNormal, EXPLOSION_CONFIG.LIGHT.HEIGHT);

    const { FIREBALL, SECONDARY } = EXPLOSION_CONFIG;
    spawnFireball(origin, FIREBALL.COUNT, FIREBALL.SPEED, FIREBALL.SIZE);
    SECONDARY.DELAYS.forEach(delay => {
        const center = origin.clone().addScaledVector(blastDirection(), SECONDARY.OFFSET);
        spawnFireball(center, SECONDARY.COUNT, SECONDARY.SPEED, SECONDARY.SIZE, delay);
    });
    spawnSparks();
    spawnDebris();
    spawnDust();
}

//===============================================
// Updating
//===============================================
function moveVoxel(voxel, deltaTime) {
    if (voxel.settled) return;

    voxel.velocity.y -= voxel.gravity * deltaTime;
    voxel.velocity.multiplyScalar(Math.exp(-voxel.drag * deltaTime));
    voxel.position.addScaledVector(voxel.velocity, deltaTime);
    voxel.rotation.addScaledVector(voxel.spin, deltaTime);

    if (voxel.kind === 'dust') {
        voxel.position.y = groundHeight(voxel.position.x, voxel.position.z) + voxel.size.y * 0.4;
    } else if (voxel.kind === 'debris') {
        bounceDebris(voxel);
    }
}

function bounceDebris(voxel) {
    const ground = groundHeight(voxel.position.x, voxel.position.z) + voxel.size.y / 2;
    if (voxel.position.y > ground) return;

    voxel.position.y = ground;
    getGroundNormal(voxel.position.x, voxel.position.z, normal);
    const impact = voxel.velocity.dot(normal);
    if (impact < 0) {
        voxel.velocity.addScaledVector(normal, -(1 + EXPLOSION_CONFIG.DEBRIS.BOUNCE) * impact);
        voxel.velocity.multiplyScalar(0.65);
        voxel.spin.multiplyScalar(0.55);
    }
    voxel.settled = voxel.velocity.length() < 1;
}

// Burning debris leaves a streak of fire that turns to smoke behind it
function trailFire(voxel) {
    if (!voxel.burning || voxel.age < voxel.nextFlame || voxel.age > EXPLOSION_CONFIG.DEBRIS.BURN_TIME) return;
    voxel.nextFlame = voxel.age + 0.04;
    addFire(voxel.position.clone(), voxel.velocity.clone().multiplyScalar(0.15), {
        size: random([0.18, 0.42]), cool: random([0.2, 0.4]), life: random([0.6, 1.2]), rise: 4, startHeat: 0.15
    });
}

// The wreck keeps burning until the player respawns
function burnWreck() {
    while (explosionTime > nextWreckFlame) {
        nextWreckFlame += EXPLOSION_CONFIG.WRECK_FIRE_INTERVAL;
        const position = origin.clone();
        position.x += spread(0.6);
        position.z += spread(0.6);
        position.y = groundHeight(position.x, position.z) + 0.1;
        addFire(position, new THREE.Vector3(spread(0.6), 1.5, spread(0.6)), {
            size: random([0.35, 0.85]), cool: random([0.5, 0.9]), life: random([1.8, 3.2]), drag: 2, rise: random([4, 7]),
            startHeat: 0.25
        });
    }
}

// How big a piece is at its current age: pops up fast, shrinks away at the end
function getScale(voxel) {
    if (voxel.kind === 'debris') return 1;
    const progress = voxel.age / voxel.life;
    if (voxel.kind === 'spark') return 1 - progress;
    const grow = Math.min(voxel.age / 0.12, 1);
    const shrink = Math.min((1 - progress) / 0.55, 1);
    return (0.25 + 0.75 * grow) * shrink;
}

function getColor(voxel, target) {
    if (voxel.kind === 'debris') return target.copy(voxel.color);
    if (voxel.kind === 'dust') return target.copy(DUST_COLOR);
    if (voxel.kind === 'spark') return target.copy(FIRE_COLORS[1].color);

    const heat = voxel.startHeat + voxel.age / voxel.cool;
    if (heat >= 1) return target.copy(voxel.smoke);
    for (let i = FIRE_COLORS.length - 1; i >= 0; i--) {
        const from = FIRE_COLORS[i];
        if (heat < from.at) continue;
        const to = FIRE_COLORS[i + 1] || { at: 1, color: voxel.smoke };
        return target.lerpColors(from.color, to.color, (heat - from.at) / (to.at - from.at));
    }
    return target;
}

function drawVoxels() {
    let count = 0;
    for (const voxel of voxels) {
        if (voxel.age < 0) continue;
        dummy.position.copy(voxel.position);
        if (voxel.kind === 'spark') {
            dummy.lookAt(normal.copy(voxel.position).add(voxel.velocity));
        } else {
            dummy.rotation.set(voxel.rotation.x, voxel.rotation.y, voxel.rotation.z);
        }
        dummy.scale.copy(voxel.size).multiplyScalar(Math.max(getScale(voxel), 0.001));
        dummy.updateMatrix();
        voxelMesh.setMatrixAt(count, dummy.matrix);
        voxelMesh.setColorAt(count, getColor(voxel, color));
        count++;
    }
    voxelMesh.count = count;
    voxelMesh.instanceMatrix.needsUpdate = true;
    voxelMesh.instanceColor.needsUpdate = true;
}

function updateLightAndShake() {
    const { LIGHT, SHAKE } = EXPLOSION_CONFIG;
    const flash = LIGHT.FLASH * Math.exp(-LIGHT.FLASH_FADE * explosionTime);
    const flicker = 0.75 + 0.25 * Math.sin(explosionTime * 23) * Math.sin(explosionTime * 9.7);
    blastLight.intensity = flash + LIGHT.FIRE * flicker;

    const shake = SHAKE.AMOUNT * Math.exp(-SHAKE.FADE * explosionTime);
    shakeOffset.set(spread(shake), spread(shake), spread(shake));
}

// Update explosion particles
export function updateExplosion(deltaTime) {
    if (!hasExploded) return;
    explosionTime += deltaTime;

    burnWreck();
    for (const voxel of [...voxels]) {
        voxel.age += deltaTime;
        if (voxel.age < 0) continue;
        moveVoxel(voxel, deltaTime);
        trailFire(voxel);
    }
    voxels = voxels.filter(voxel => voxel.age < voxel.life);

    drawVoxels();
    updateLightAndShake();
}

// Camera offset for this frame, zero when nothing has exploded
export function getExplosionShake() {
    return shakeOffset;
}

// Clear explosion particles. Also builds the mesh and light up front, so the game doesn't
// stall on compiling them at the moment of the crash
export function clearExplosion(scene) {
    if (!voxelMesh) {
        voxelMesh = new THREE.InstancedMesh(
            new THREE.BoxGeometry(1, 1, 1),
            new THREE.MeshLambertMaterial(),
            MAX_VOXELS
        );
        voxelMesh.name = 'explosion';
        voxelMesh.frustumCulled = false;
        voxelMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        voxelMesh.setColorAt(0, color.set(0xffffff));
        blastLight = new THREE.PointLight(0xff9a40, 0, 70, 2);
        scene.add(voxelMesh, blastLight);
    }
    voxels = [];
    // Keep one invisible voxel: the GPU only finishes preparing a mesh once it draws something
    voxelMesh.setMatrixAt(0, dummy.matrix.makeScale(0, 0, 0));
    voxelMesh.instanceMatrix.needsUpdate = true;
    voxelMesh.count = 1;
    blastLight.intensity = 0;
    shakeOffset.set(0, 0, 0);
    hasExploded = false;
}
