import * as THREE from 'three';
import { calculateTerrainHeight } from './terrain.js';
import { WATER_LEVEL } from './regions.js';

//===============================================
// Configuration (sizes in world units, times in seconds)
//===============================================
const MAX_VOXELS = 700;

const EXPLOSION_CONFIG = {
    FIREBALL: { COUNT: 60, SPEED: [5, 14], SIZE: [0.5, 1.35], COOL: [0.5, 1.1], LIFE: [2.2, 4.2], DRAG: 4 },
    // Smaller blasts that go off just after the main one
    SECONDARY: { DELAYS: [0.16, 0.34, 0.6], COUNT: 14, OFFSET: 1.8, SPEED: [3, 9], SIZE: [0.4, 1.0] },
    SPARKS: { COUNT: 45, SPEED: [12, 30], SIZE: [0.08, 0.18], LIFE: [0.4, 1.1], GRAVITY: 16 },
    DEBRIS: { COUNT: 22, BURNING: 9, SPEED: [7, 17], GRAVITY: 15, SPIN: 14, BOUNCE: 0.35, BURN_TIME: 1.6 },
    DUST: { COUNT: 30, SPEED: [11, 16], SIZE: [0.35, 0.8], LIFE: [0.7, 1.4], DRAG: 3 },
    WRECK_FIRE_INTERVAL: 0.07,  // Time between flames from the burning wreck
    LIGHT: { FLASH: 800, FLASH_FADE: 7, FIRE: 70, HEIGHT: 2.5 },
    SHAKE: { AMOUNT: 0.45, FADE: 5 }
};

// Crashing into water
const SPLASH_CONFIG = {
    // Walls of water that shoot up and fall back. RADIUS: at the start and at the end. LEAN: how far
    // the top is pushed outward
    SHEETS: [
        { SPIKES: 13, RADIUS: [0.9, 5.2], HEIGHT: 4.6, LEAN: 1.55, TIME: 1.15 },
        { SPIKES: 9, RADIUS: [0.7, 2.2], HEIGHT: 9.5, LEAN: 0.75, TIME: 1.5 }
    ],
    COLUMN: { COUNT: 170, SPEED: [9, 23], SPREAD: 3.4, SIZE: [0.1, 0.3] },    // Straight up
    CROWN: { COUNT: 210, SPEED: [6, 14], RISE: [5, 13], SIZE: [0.07, 0.24] }, // A ring that flies outward
    MIST: { COUNT: 60, SPEED: [2, 8], SIZE: [0.2, 0.5], LIFE: [0.8, 1.9] },
    FOAM: { COUNT: 70, SPEED: [1.5, 9], SIZE: [0.2, 0.6], LIFE: [2.5, 6] },   // Stays on the water
    GRAVITY: 17,
    WRECKAGE: 13,
    BUBBLE_TIME: 6,        // Seconds that bubbles come up
    RIPPLES: { COUNT: 4, DELAY: 0.45, SPEED: 9, LIFE: 3.2 },
    SHAKE: 0.6             // Compared to an explosion
};
// Brighter than white, so the side in the shade isn't gray
const WATER_COLORS = [0xffffff, 0xf2faff, 0xd5eefa, 0xaedcf2].map(c => new THREE.Color(c).multiplyScalar(1.5));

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
/** @type {Array} */ let ripples = [];   // Rings that spread on the water
/** @type {Array} */ let sheets = [];    // Walls of water
/** @type {boolean} */ let isSplash = false;
const push = new THREE.Vector3();      // Speed of the plane when it hit the water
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

function spawnDebris(count, burning, power) {
    const { SPEED, GRAVITY, SPIN } = EXPLOSION_CONFIG.DEBRIS;
    for (let i = 0; i < count; i++) {
        const velocity = blastDirection().multiplyScalar(random(SPEED) * power);
        velocity.y += 4;
        addVoxel({
            kind: 'debris',
            position: origin.clone(),
            velocity,
            // Flat planks and chunks, like broken wings and fuselage
            size: new THREE.Vector3(random([0.2, 0.9]), random([0.06, 0.22]), random([0.15, 0.45])),
            spin: new THREE.Vector3(spread(SPIN), spread(SPIN), spread(SPIN)),
            color: DEBRIS_COLORS[Math.floor(Math.random() * DEBRIS_COLORS.length)],
            burning: i < burning,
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
    spawnDebris(EXPLOSION_CONFIG.DEBRIS.COUNT, EXPLOSION_CONFIG.DEBRIS.BURNING, 1);
    spawnDust();
}

function addWater(kind, position, velocity, sizeRange, options = {}) {
    const size = random(sizeRange);
    addVoxel({
        kind, position, velocity,
        size: new THREE.Vector3(size, size, size),
        color: WATER_COLORS[Math.floor(Math.random() * WATER_COLORS.length)],
        ...options
    });
}

// Crash into water: a column and a crown of water, mist, foam, ripples, and what's left of the plane
// floating on top. velocity: how fast the plane was
export function createSplash(noiseOffset, velocity) {
    if (hasExploded) return;
    hasExploded = isSplash = true;
    voxelMesh.userData.noOutline = true;  // Outlines make drops look like ice cubes
    explosionTime = 0;
    nextWreckFlame = 0.8;
    Object.assign(worldOffset, noiseOffset);
    origin.set(0, WATER_LEVEL - noiseOffset.y, 0);
    groundNormal.set(0, 1, 0);
    push.set(velocity.x, 0, velocity.z);

    const { COLUMN, CROWN, MIST, FOAM, GRAVITY, WRECKAGE } = SPLASH_CONFIG;
    const around = (radius) => {
        const angle = Math.random() * Math.PI * 2;
        return new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    };
    for (let i = 0; i < COLUMN.COUNT; i++) {
        const speed = around(Math.random() * COLUMN.SPREAD).addScaledVector(push, 0.12);
        speed.y = random(COLUMN.SPEED);
        addWater('water', origin.clone().add(around(Math.random() * 0.8)), speed, COLUMN.SIZE, { life: 5, gravity: GRAVITY, drag: 0.25, age: -Math.random() * 0.12 });
    }
    for (let i = 0; i < CROWN.COUNT; i++) {
        const direction = around(1);
        const speed = direction.clone().multiplyScalar(random(CROWN.SPEED)).addScaledVector(push, 0.3);
        speed.y = random(CROWN.RISE);
        addWater('water', origin.clone().addScaledVector(direction, 0.8), speed, CROWN.SIZE, { life: 5, gravity: GRAVITY, drag: 0.35 });
    }
    for (let i = 0; i < MIST.COUNT; i++) {
        const speed = around(random(MIST.SPEED)).addScaledVector(push, 0.2);
        speed.y = 2 + Math.random() * 7;
        addWater('mist', origin.clone().add(around(Math.random() * 1.5)), speed, MIST.SIZE, { life: random(MIST.LIFE), gravity: 3, drag: 2.2, color: WATER_COLORS[0] });
    }
    for (let i = 0; i < FOAM.COUNT; i++) {
        addWater('foam', origin.clone().add(around(Math.random())), around(random(FOAM.SPEED)).addScaledVector(push, 0.25), FOAM.SIZE, { life: random(FOAM.LIFE), drag: 1.5, age: -Math.random() * 0.3 });
    }
    spawnDebris(WRECKAGE, 0, 0.55);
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

    const waterLevel = WATER_LEVEL - worldOffset.y;
    if (voxel.kind === 'water') {
        // Falls back in and leaves a bit of foam
        if (voxel.position.y < waterLevel && voxel.velocity.y < 0) {
            voxel.life = 0;
            if (Math.random() < 0.3) {
                addWater('foam', voxel.position.clone(), voxel.velocity.clone().multiplyScalar(0.12).setY(0), [0.15, 0.45], { life: random([0.8, 2.2]), drag: 1.5 });
            }
        }
    } else if (voxel.kind === 'foam') {
        voxel.position.y = waterLevel + 0.1 + Math.sin(voxel.age * 1.8 + voxel.position.x) * 0.12;
        voxel.rotation.set(0, voxel.rotation.y, 0);
    } else if (voxel.isFloating || voxel.kind === 'debris' && groundHeight(voxel.position.x, voxel.position.z) <= waterLevel + 0.01) {
        float(voxel, waterLevel, deltaTime);
    } else if (voxel.kind === 'dust') {
        voxel.position.y = groundHeight(voxel.position.x, voxel.position.z) + voxel.size.y * 0.4;
    } else if (voxel.kind === 'debris') {
        bounceDebris(voxel);
    }
}

// Wreckage pops back up and bobs on the waves
function float(voxel, waterLevel, deltaTime) {
    const depth = waterLevel + 0.1 - voxel.position.y;
    if (depth <= 0 && !voxel.isFloating) return;
    voxel.isFloating = true;
    voxel.gravity = 0;
    voxel.velocity.y += (depth * 9 + Math.sin(explosionTime * 1.7 + voxel.position.x * 3) * 0.7) * deltaTime;
    voxel.velocity.multiplyScalar(Math.exp(-1.6 * deltaTime));
    voxel.spin.multiplyScalar(Math.exp(-1.8 * deltaTime));
    // Turns until it lies flat
    const flat = 1 - Math.exp(-1.5 * deltaTime);
    voxel.rotation.x += (Math.round(voxel.rotation.x / Math.PI) * Math.PI + Math.sin(explosionTime * 1.3 + voxel.position.z) * 0.12 - voxel.rotation.x) * flat;
    voxel.rotation.z += (Math.round(voxel.rotation.z / Math.PI) * Math.PI + Math.cos(explosionTime * 1.1 + voxel.position.x) * 0.12 - voxel.rotation.z) * flat;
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

// Air keeps coming up where the plane went down
function bubble() {
    while (explosionTime > nextWreckFlame && explosionTime < SPLASH_CONFIG.BUBBLE_TIME) {
        nextWreckFlame += 0.05;
        const position = origin.clone();
        position.x += spread(1.2);
        position.z += spread(1.2);
        addWater('foam', position, new THREE.Vector3(spread(1), 0, spread(1)), [0.12, 0.4], { life: random([0.5, 1.4]), drag: 1 });
    }
}

// A round wall with a spiky top. Its radius at the bottom and its height are 1
function createSheet({ SPIKES, LEAN }) {
    const corners = [];
    const corner = (i, isTop) => {
        const angle = i / (SPIKES * 2) * Math.PI * 2;
        const height = isTop ? (i % 2 ? 0.42 : 0.8 + 0.2 * Math.sin(i * 2.3)) : 0;
        const radius = 1 + (LEAN - 1) * height;
        return [Math.cos(angle) * radius, height, Math.sin(angle) * radius];
    };
    for (let i = 0; i < SPIKES * 2; i++) {
        corners.push(...corner(i, false), ...corner(i, true), ...corner(i + 1, true));
        corners.push(...corner(i, false), ...corner(i + 1, true), ...corner(i + 1, false));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(corners), 3));
    geometry.computeVertexNormals();
    const sheet = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
        color: 0xe4f5fd, emissive: 0x9fd0e6, emissiveIntensity: 0.35, side: THREE.DoubleSide, transparent: true, opacity: 0
    }));
    sheet.frustumCulled = false;
    return sheet;
}

function updateSheets() {
    sheets.forEach((sheet, i) => {
        const { RADIUS, HEIGHT, TIME } = SPLASH_CONFIG.SHEETS[i];
        const progress = explosionTime / TIME;
        const isVisible = isSplash && progress > 0 && progress < 1;
        sheet.position.copy(origin).addScaledVector(push, isVisible ? 0.12 * explosionTime : 0);
        const radius = THREE.MathUtils.lerp(RADIUS[0], RADIUS[1], 1 - (1 - progress) ** 2);
        // Up fast, down slower, like something thrown into the air
        const height = HEIGHT * Math.sin(Math.min(progress, 1) ** 0.7 * Math.PI);
        if (isVisible) sheet.scale.set(radius, Math.max(height, 0.01), radius);
        else sheet.scale.setScalar(0.0001);
        sheet.material.opacity = isVisible ? 0.85 * (1 - progress ** 3) : 0;
    });
}

function updateRipples() {
    const { DELAY, SPEED, LIFE } = SPLASH_CONFIG.RIPPLES;
    ripples.forEach((ripple, i) => {
        const age = explosionTime - i * DELAY;
        const isVisible = isSplash && age > 0 && age < LIFE;
        ripple.position.copy(origin).setY(origin.y + 0.55);
        ripple.scale.setScalar(isVisible ? 1 + age * SPEED * (1 - age / LIFE * 0.35) : 0.0001);
        ripple.material.opacity = isVisible ? 0.6 * (1 - age / LIFE) : 0;
    });
}

// How big a piece is at its current age: pops up fast, shrinks away at the end
function getScale(voxel) {
    if (voxel.kind === 'debris') return 1;
    const progress = voxel.age / voxel.life;
    if (voxel.kind === 'spark') return 1 - progress;
    const grow = Math.min(voxel.age / 0.12, 1);
    const shrink = Math.max(Math.min((1 - progress) / 0.55, 1), 0);
    return (0.25 + 0.75 * grow) * shrink;
}

function getColor(voxel, target) {
    if (voxel.color) return target.copy(voxel.color);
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
        if (voxel.kind === 'spark' || voxel.kind === 'water') {
            dummy.lookAt(normal.copy(voxel.position).add(voxel.velocity));
        } else {
            dummy.rotation.set(voxel.rotation.x, voxel.rotation.y, voxel.rotation.z);
        }
        dummy.scale.copy(voxel.size).multiplyScalar(Math.max(getScale(voxel), 0.001));
        if (voxel.kind === 'water') dummy.scale.z *= 1 + voxel.velocity.length() * 0.16;  // Fast drops are long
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
    blastLight.intensity = isSplash ? 0 : flash + LIGHT.FIRE * flicker;

    const shake = SHAKE.AMOUNT * (isSplash ? SPLASH_CONFIG.SHAKE : 1) * Math.exp(-SHAKE.FADE * explosionTime);
    shakeOffset.set(spread(shake), spread(shake), spread(shake));
}

// Update explosion particles
export function updateExplosion(deltaTime) {
    if (!hasExploded) return;
    explosionTime += deltaTime;

    if (isSplash) bubble();
    else burnWreck();
    updateRipples();
    updateSheets();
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

        const ring = new THREE.RingGeometry(0.92, 1, 32).rotateX(-Math.PI / 2);
        for (let i = 0; i < SPLASH_CONFIG.RIPPLES.COUNT; i++) {
            const ripple = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: 0, depthWrite: false }));
            ripple.userData.noOutline = true;
            ripples.push(ripple);
        }
        sheets = SPLASH_CONFIG.SHEETS.map(createSheet);
        scene.add(...ripples, ...sheets);
    }
    voxels = [];
    // Keep one invisible voxel: the GPU only finishes preparing a mesh once it draws something
    voxelMesh.setMatrixAt(0, dummy.matrix.makeScale(0, 0, 0));
    voxelMesh.instanceMatrix.needsUpdate = true;
    voxelMesh.count = 1;
    blastLight.intensity = 0;
    shakeOffset.set(0, 0, 0);
    hasExploded = isSplash = false;
    voxelMesh.userData.noOutline = false;
    updateRipples();
    updateSheets();
}
