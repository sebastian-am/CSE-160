import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { calculateTerrainHeight, TERRAIN_CONFIG } from './terrain.js';
import { paint, paintStripes } from './shapes.js';
import { playSound } from './sound.js';
import { createJobs, updateJobs, resetJobs, takeFocusedJob, getAimPoint, isOnTarget, judgeDrop, noteDrop, getJob, glowing } from './jobs.js';
import { showToast, setText } from './hud.js';
import { earnStamp, countNewStamps, forgetNewStamps } from './stamps.js';

// Packages, and the points for them. What there is to deliver is in jobs.js

//===============================================
// Configuration
//===============================================
const PACKAGE = {
    GRAVITY: 14,
    FALL_SPEED: 9,          // With the parachute open
    DRAG: 0.55,              // How fast the parachute stops it from drifting forward
    CHUTE_DELAY: 0.55       // Seconds until the parachute opens
};
const AIM_DISTANCE = { start: 190, full: 95 };  // The camera starts to look down this close to it
const SIGHT_DISTANCE = 300;   // The landing marker shows up this close to the place
const LONG_HAUL = 10;         // Jobs in one flight for a stamp
const BEST_KEY = 'planeGameBestScore';

//===============================================
// State
//===============================================
let world = null;            // Moves with the terrain, so everything in it uses world positions
let sight = null;
let packages = [];
let jobsDone = 0, score = 0;
let best = Number(localStorage.getItem(BEST_KEY)) || 0;
let time = 0;
const hud = {};

//===============================================
// Setup
//===============================================
const packageMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide });
const boxGeometry = mergeGeometries([
    paint(new THREE.BoxGeometry(0.8, 0.65, 0.8), 0xc89a62),
    paint(new THREE.BoxGeometry(0.83, 0.67, 0.18), 0xb5493a),
    paint(new THREE.BoxGeometry(0.18, 0.67, 0.83), 0xb5493a)
]);
const chuteGeometry = (() => {
    const parts = [paintStripes(new THREE.SphereGeometry(1.3, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2.3).translate(0, 1.2, 0), 0xf7f1e3, 0xe0763a, 8)];
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const from = new THREE.Vector3(x * 0.35, 0.3, z * 0.35), to = new THREE.Vector3(x * 0.85, 1.5, z * 0.85);
        const string = new THREE.CylinderGeometry(0.02, 0.02, from.distanceTo(to), 3);
        const place = new THREE.Matrix4().compose(
            from.clone().lerp(to, 0.5),
            new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()),
            new THREE.Vector3(1, 1, 1)
        );
        parts.push(paint(string, 0x6b5a4a, place));
    }
    return mergeGeometries(parts);
})();

export const PACKAGE_MODELS = { crate: boxGeometry, chute: chuteGeometry };  // For the stamps

export function createDeliveries(scene) {
    world = new THREE.Group();
    world.name = 'deliveries';
    scene.add(world);

    createJobs(world);

    // Shows where a package would land if it was dropped right now
    const cross = [new THREE.RingGeometry(1.5, 1.95, 20)];
    for (let i = 0; i < 4; i++) cross.push(new THREE.PlaneGeometry(0.35, 1.3).translate(0, 2.3, 0).rotateZ(i * Math.PI / 2));
    sight = new THREE.Mesh(mergeGeometries(cross).rotateX(-Math.PI / 2), glowing(0xffffff, 0.9));
    sight.material.depthTest = false;
    sight.renderOrder = 10;
    sight.userData.noOutline = true;
    world.add(sight);

    // A package too small to see, so the first drop doesn't have to prepare the material
    const sample = new THREE.Mesh(chuteGeometry, packageMaterial);
    sample.scale.setScalar(0.0001);
    sample.castShadow = true;
    scene.add(sample);

    for (const id of ['hud', 'jobCount', 'score', 'best']) {
        hud[id] = document.getElementById(id);
    }
    showScore();
}

// Start a new flight. The best score and the stamps stay
export function resetDeliveries() {
    for (const item of packages) world.remove(item.group);
    packages = [];
    jobsDone = 0;
    score = 0;
    resetJobs();
    forgetNewStamps();
    showScore();
}

// How much the camera should look at the ground: 1 = about to drop a package, 0 = just flying
let aim = 0;
export function getAim() {
    return aim;
}

function showScore() {
    setText(hud.jobCount, `${jobsDone}`);
    setText(hud.score, `${score}`);
    setText(hud.best, `${best}`);
}

//===============================================
// Packages
//===============================================
function movePackage(item, deltaTime) {
    item.age += deltaTime;
    item.velocity.y -= PACKAGE.GRAVITY * deltaTime;
    if (item.age > PACKAGE.CHUTE_DELAY) {
        const slowdown = Math.exp(-PACKAGE.DRAG * deltaTime);
        item.velocity.x *= slowdown;
        item.velocity.z *= slowdown;
        if (item.velocity.y < -PACKAGE.FALL_SPEED) {
            item.velocity.y = THREE.MathUtils.lerp(-PACKAGE.FALL_SPEED, item.velocity.y, Math.exp(-5 * deltaTime));
        }
    }
    item.position.addScaledVector(item.velocity, deltaTime);
}

function startOfDrop(noiseOffset, forward, speed) {
    return {
        age: 0,
        position: new THREE.Vector3(noiseOffset.x, noiseOffset.y - 0.9, noiseOffset.z),
        velocity: forward.clone().multiplyScalar(speed)
    };
}

// For the Space key: takes the job that the plane is flying toward, or drops a package
export function dropPackage(noiseOffset, forward, speed) {
    if (!world || takeFocusedJob(noiseOffset) || packages.filter(item => !item.landed).length >= 3) return;
    updateSight(noiseOffset, forward, speed);
    noteDrop(sight.position.x, sight.position.z);
    const item = startOfDrop(noiseOffset, forward, speed);
    item.job = getJob();
    item.group = new THREE.Group();
    const crate = new THREE.Mesh(boxGeometry, packageMaterial);
    item.chute = new THREE.Mesh(chuteGeometry, packageMaterial);
    crate.castShadow = item.chute.castShadow = true;
    item.chute.scale.setScalar(0.01);
    item.group.add(crate, item.chute);
    item.group.position.copy(item.position);
    world.add(item.group);
    packages.push(item);
    playSound('drop');
}

function landPackage(item) {
    const { x, z } = item.position;
    const isInWater = item.position.y <= TERRAIN_CONFIG.WATER_LEVEL + 0.1;
    // One that was still in the air when its job was finished. Nothing to say about it
    if (item.job !== getJob()) {
        Object.assign(item, { landed: true, age: 0, sinks: isInWater });
        return;
    }
    const { points, text, sound, isHit, isFinished } = judgeDrop(x, z);
    Object.assign(item, { landed: true, age: 0, floats: isInWater && isHit, sinks: isInWater && !isHit });
    score += points;
    if (isFinished && ++jobsDone === LONG_HAUL) earnStamp('haul');
    if (score > best) {
        best = score;
        localStorage.setItem(BEST_KEY, best);
    }
    showScore();
    showToast(item.sinks ? 'Splash! The package is gone' : text);
    playSound(sound);
}

const guess = { age: 0, position: new THREE.Vector3(), velocity: new THREE.Vector3() };
function updateSight(noiseOffset, forward, speed) {
    Object.assign(guess, startOfDrop(noiseOffset, forward, speed));
    for (let i = 0; i < 160; i++) {
        movePackage(guess, 0.1);
        const ground = calculateTerrainHeight(guess.position.x, guess.position.z, { x: 0, z: 0 });
        if (guess.position.y <= ground) {
            sight.position.set(guess.position.x, ground + 0.6, guess.position.z);
            break;
        }
    }
    const isGood = isOnTarget(sight.position.x, sight.position.z);
    sight.material.color.set(isGood ? 0x9dff8a : 0xffffff);
    sight.scale.setScalar(isGood ? 1.25 + Math.sin(time * 12) * 0.12 : 1);
}

//===============================================
// Main Functions
//===============================================
// motion: see updateJobs in jobs.js
export function updateDeliveries(noiseOffset, forward, speed, motion, deltaTime, isFlying) {
    if (!world) return;
    time += deltaTime;
    world.position.set(-noiseOffset.x, -noiseOffset.y, -noiseOffset.z);
    updateJobs(noiseOffset, forward, motion, deltaTime, isFlying);

    // The camera looks down when it's time to drop something
    const target = getAimPoint(noiseOffset, forward);
    const distance = target ? Math.hypot(target.x - noiseOffset.x, target.z - noiseOffset.z) : Infinity;
    aim = 0;
    if (target) {
        const ahead = ((target.x - noiseOffset.x) * forward.x + (target.z - noiseOffset.z) * forward.z) / Math.max(distance, 1);
        aim = THREE.MathUtils.smoothstep(-distance, -AIM_DISTANCE.start, -AIM_DISTANCE.full) * THREE.MathUtils.smoothstep(ahead, 0.2, 0.7);
    }
    sight.visible = isFlying && distance < SIGHT_DISTANCE;
    if (sight.visible) updateSight(noiseOffset, forward, speed);
    hud.hud.classList.toggle('visible', isFlying);

    for (const item of packages) {
        if (!item.landed) {
            movePackage(item, deltaTime);
            const ground = calculateTerrainHeight(item.position.x, item.position.z, { x: 0, z: 0 });
            const open = THREE.MathUtils.smoothstep(item.age, PACKAGE.CHUTE_DELAY, PACKAGE.CHUTE_DELAY + 0.35);
            item.chute.scale.setScalar(Math.max(open, 0.01));
            item.group.rotation.set(Math.sin(item.age * 2.1) * 0.16, item.age * 0.5, Math.cos(item.age * 1.7) * 0.16);
            if (item.position.y <= ground + 0.3) {
                item.position.y = ground;
                landPackage(item);
                item.group.rotation.set(0, item.group.rotation.y, 0);
            }
            item.group.position.copy(item.position).setY(item.position.y + 0.3);
        } else {
            // The parachute collapses, and the package stays there for a while
            item.age += deltaTime;
            item.chute.scale.setScalar(Math.max(1 - item.age * 2.5, 0.01));
            if (item.sinks) item.group.position.y -= deltaTime * 0.6;
            if (item.floats) item.group.position.y = item.position.y + 0.15 + Math.sin(item.age * 1.6) * 0.15;
        }
    }
    packages = packages.filter((item) => {
        const isDone = item.landed && item.age > (item.sinks ? 3 : 40);
        if (isDone) world.remove(item.group);
        return !isDone;
    });
}

export function getDeliverySummary() {
    const parts = [];
    const stamps = countNewStamps();
    if (jobsDone) parts.push(`${jobsDone} ${jobsDone === 1 ? 'job' : 'jobs'} done, ${score} points${score >= best ? ' (your best!)' : ''}.`);
    if (stamps) parts.push(`${stamps} new ${stamps === 1 ? 'stamp' : 'stamps'}!`);
    return parts.map(part => `${part} `).join('');
}
