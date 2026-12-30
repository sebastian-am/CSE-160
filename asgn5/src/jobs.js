import * as THREE from 'three';
import { getTownsAround, scoutTowns, PAD_RADIUS } from './towns.js';
import { REGIONS, getRegionWeights, createWeights } from './regions.js';
import { sendStorm, isStormy } from './weather.js';
import { daylight } from './daylight.js';
import { findRescue, createRescue, showRescue, updateRescue } from './rescue.js';
import { playSound } from './sound.js';
import { showToast, setText, setStyle } from './hud.js';
import { earnStamp } from './stamps.js';

// What there is to do. Up to three lights show different jobs, and flying toward one of them takes it.
// deliveries.js drops the packages and asks judgeDrop what each one was worth

//===============================================
// Configuration
//===============================================
export const JOBS = {
    express: { label: 'Express', color: '#ff8a5e', start: 'Express! The faster, the better' },
    fragile: { label: 'Fragile', color: '#cfa2ff', start: 'Fragile! No hard turns or steep dives' },
    mail: { label: 'Mail run', color: '#ffd668', start: 'Mail run! One package for every ring' },
    rescue: { label: 'Rescue', color: '#74efc4', start: 'Rescue! They need supplies' }
};
export const JOB_KINDS = Object.keys(JOBS);

const OFFER_DISTANCE = { min: 230, max: 1000, tooFar: 1500 };
const SPREAD = [0.75, 0.45];     // Smallest angle between two lights. The second one is for when there's nothing better
const PAUSE = 1.8;               // Seconds until there are new lights
const TAKE = { ANGLE: 0.2, SECONDS: 3, DISTANCE: 130, WAIT: 1.6 };  // How to fly toward a light to take its job
const MAIL_TOWN = 34;            // Smallest radius of a town for a mail run
const METERS_PER_UNIT = 3;       // The plane's wings are about 11 meters wide

// How close to the middle of the pad a package lands -> points
const RATINGS = [
    { within: PAD_RADIUS * 0.45, points: 100, text: 'Bullseye!' },
    { within: PAD_RADIUS + 1, points: 60, text: 'On the pad!' },
    { within: 20, points: 30, text: 'Delivered!' },
    { within: 40, points: 10, text: 'Close enough!' }
];
const MAIL_RATINGS = [{ within: 4, points: 50, text: 'Right at the door!' }, { within: 11, points: 30, text: 'Delivered!' }];
const BONUS = { express: 100, fragile: 100, mail: 100, rescue: 50, night: 50, storm: 50 };
// Units per second and seconds on top: boosting most of the way gets the whole bonus, and going there without
// any boost about half of it
const EXPRESS = { best: { speed: 26, extra: 3 }, slowest: { speed: 15, extra: 9 } };
// Rolling and pitching more than this breaks fragile things. damage: share per second at the hardest turn
const FRAGILE = { roll: 0.55, pitch: 0.62, damage: 0.4 };
const STORM_CHANCE = 0.45;       // For a rescue

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const distanceTo = (place, { x, z }) => Math.hypot(place.x - x, place.z - z);

//===============================================
// State
//===============================================
// Everything that can be offered or done is { kind, place, ... }. place: { id, x, z, height, name }, a town
// or something from rescue.js
let offers = [];
let job = null;
let targets = [];                // Places for the map and the compass: [{ x, z, color }]
let wait = PAUSE;                // Seconds until there are new offers
let age = 0;                     // Seconds since the offers or the job came up
let focus = null, hold = 0;      // The offer that the plane is flying toward, and how long already (0 to 1)
let lastKind = null;
let visited = [];                // The last places, so they don't come up again right away
let rescuePlace = null, isRescued = false;
let time = 0;

const spotCount = 5;
let beacons = [], ring = null, spotRings = [], spotBeacons = [];
const elements = {};

//===============================================
// Setup
//===============================================
export const glowing = (color, opacity) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false,
    // Looks like normal blending, but it lowers the alpha. That's how ascii.js knows what to point out
    blending: THREE.CustomBlending, blendEquationAlpha: THREE.ReverseSubtractEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor
});

// world: a group that moves with the terrain, so everything in it uses world positions
export function createJobs(world) {
    // A column of light, fading toward the top
    const column = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true).translate(0, 0.5, 0);
    const shades = new Float32Array(column.attributes.position.count * 4);
    for (let i = 0; i < column.attributes.position.count; i++) {
        shades.set([1, 1, 1, column.attributes.position.getY(i) > 0.5 ? 0 : 1], i * 4);
    }
    column.setAttribute('color', new THREE.BufferAttribute(shades, 4));
    const flatRing = new THREE.RingGeometry(0.88, 1, 32).rotateX(-Math.PI / 2);
    const add = (geometry, material) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData.noOutline = true;
        world.add(mesh);
        return mesh;
    };
    const addBeacon = () => add(column, Object.assign(glowing(0xffffff, 0.34), { vertexColors: true }));
    beacons = [0, 1, 2].map(addBeacon);
    spotBeacons = Array.from({ length: spotCount }, addBeacon);
    ring = add(flatRing, glowing(0xffffff, 0.8));
    spotRings = Array.from({ length: spotCount }, () => add(flatRing, glowing(JOBS.mail.color, 0.9)));
    createRescue(world);

    for (const id of ['target', 'targetName', 'targetInfo', 'targetArrow', 'targetBar']) elements[id] = document.getElementById(id);
    elements.offers = [...document.querySelectorAll('#offers > div')].map(box => ({ box, label: box.querySelector('b'), info: box.querySelector('span') }));
}

export function resetJobs() {
    offers = [];
    job = focus = lastKind = rescuePlace = null;
    visited = [];
    wait = PAUSE;
    showRescue(null);
    updateTargets();
}

// Look for new ones, for example after traveling somewhere else
export function forgetJob(seconds = PAUSE) {
    offers = [];
    job = focus = null;
    wait = seconds;
    updateTargets();
}

export const getTargets = () => targets;
export const getJob = () => job;

function updateTargets() {
    targets = (job ? [job] : offers).map(({ kind, place }) => ({ x: place.x, z: place.z, color: JOBS[kind].color }));
}

//===============================================
// Finding work
//===============================================
// Tries a few random places in every frame, so it never slows the game down. At first it only looks for
// a boat or only for a camp, because in the mountains there would hardly ever be a boat otherwise
const PATIENCE = 240;
let wanted = Math.random() < 0.5 ? 'boat' : 'camp', tries = 0;

function lookForRescue(noiseOffset) {
    if (rescuePlace && distanceTo(rescuePlace, noiseOffset) < OFFER_DISTANCE.max) return;
    rescuePlace = null;
    for (let i = 0; i < 5 && !rescuePlace; i++) {
        const angle = Math.random() * Math.PI * 2, distance = lerp(OFFER_DISTANCE.min + 60, OFFER_DISTANCE.max - 150, Math.sqrt(Math.random()));
        const place = findRescue(noiseOffset.x + Math.sin(angle) * distance, noiseOffset.z + Math.cos(angle) * distance);
        if (place && (place.kind === wanted || tries > PATIENCE)) rescuePlace = place;
        tries++;
    }
    if (!rescuePlace) return;
    wanted = rescuePlace.kind === 'boat' ? 'camp' : 'boat';  // For the next time
    tries = 0;
}

function getPlaces(kind, noiseOffset) {
    if (kind === 'rescue') return rescuePlace ? [rescuePlace] : [];
    const towns = getTownsAround(noiseOffset.x, noiseOffset.z, OFFER_DISTANCE.max).filter(town => !visited.includes(town.id));
    return kind === 'mail' ? towns.filter(town => town.radius >= MAIL_TOWN) : towns;
}

// The best place for a job: not too far and more or less in front of the plane, but in another direction
// than the ones in others
function findPlace(kind, noiseOffset, forward, others, spread) {
    let best = null;
    const heading = Math.atan2(forward.x, forward.z);
    for (const place of getPlaces(kind, noiseOffset)) {
        const x = place.x - noiseOffset.x, z = place.z - noiseOffset.z;
        const distance = Math.hypot(x, z), angle = Math.atan2(x, z);
        if (distance < OFFER_DISTANCE.min || distance > OFFER_DISTANCE.max || others.some(other => Math.abs(wrapAngle(other.angle - angle)) < spread)) continue;
        const turn = Math.abs(wrapAngle(angle - heading));
        // An express job needs some distance to be fun
        const rank = (kind === 'express' && distance < 420 ? 420 + (420 - distance) * 2 : distance) * (1.4 + turn * 0.9);
        if (!best || rank < best.rank) best = { kind, place, angle, rank };
    }
    return best;
}

function makeOffers(noiseOffset, forward) {
    const usual = ['express', 'fragile', 'mail'].sort(() => Math.random() - 0.5);
    if (usual[0] === lastKind) usual.push(usual.shift());
    const kinds = rescuePlace && lastKind !== 'rescue' && Math.random() < 0.65 ? ['rescue', ...usual] : usual;
    // The ones with the fewest places choose first
    kinds.splice(3);
    kinds.sort((a, b) => ['rescue', 'mail', 'express', 'fragile'].indexOf(a) - ['rescue', 'mail', 'express', 'fragile'].indexOf(b));

    offers = [];
    for (const spread of SPREAD) {
        for (const kind of kinds) {
            if (offers.some(offer => offer.kind === kind)) continue;
            const offer = findPlace(kind, noiseOffset, forward, offers, spread);
            if (offer) offers.push(offer);
        }
    }
    startOffers();
}

function startOffers() {
    age = hold = 0;
    focus = null;
    wait = 1;  // If there's nothing around here, try again soon
    const rescue = offers.find(offer => offer.kind === 'rescue');
    if (rescue) {
        isRescued = false;
        showRescue(rescue.place);
    }
    updateTargets();
}

// Take a job of this kind right away. Returns false if there's no place for it around here
export function startJob(kind, noiseOffset, forward) {
    if (kind === 'rescue') for (let i = 0; i < 300 && (!i || !rescuePlace); i++) lookForRescue(noiseOffset);
    const offer = findPlace(kind, noiseOffset, forward, [], 0);
    if (!offer) return false;
    offers = [offer];
    startOffers();
    takeJob(offer, noiseOffset);
    return true;
}

//===============================================
// Taking a job
//===============================================
function chooseOffer(noiseOffset, forward, deltaTime) {
    if (offers.some(({ place }) => distanceTo(place, noiseOffset) > OFFER_DISTANCE.tooFar)) return forgetJob(0);
    const heading = Math.atan2(forward.x, forward.z);
    let closest = null, smallest = age > TAKE.WAIT ? TAKE.ANGLE : 0;
    for (const offer of offers) {
        const angle = Math.abs(wrapAngle(Math.atan2(offer.place.x - noiseOffset.x, offer.place.z - noiseOffset.z) - heading));
        if (angle < smallest) { smallest = angle; closest = offer; }
    }
    if (closest !== focus) { focus = closest; hold = 0; }
    if (!focus) return;
    hold += deltaTime / TAKE.SECONDS;
    if (hold >= 1 || distanceTo(focus.place, noiseOffset) < TAKE.DISTANCE) takeJob(focus, noiseOffset);
}

// For the Space key. Returns false if the plane isn't flying toward a light
export function takeFocusedJob(noiseOffset) {
    if (job || !focus) return false;
    takeJob(focus, noiseOffset);
    return true;
}

function takeJob({ kind, place }, noiseOffset) {
    const distance = distanceTo(place, noiseOffset);
    job = {
        kind, place, time: 0, condition: 1, spots: null,
        isDropped: false,  // Is the package on its way down to the right place? Then nothing more can go wrong
        best: distance / EXPRESS.best.speed + EXPRESS.best.extra,  // Seconds
        slowest: distance / EXPRESS.slowest.speed + EXPRESS.slowest.extra
    };
    offers = [];
    focus = null;
    age = 0;
    if (kind === 'rescue') rescuePlace = null;
    const isStormComing = kind === 'rescue' && Math.random() < STORM_CHANCE && sendStorm();
    showToast(isStormComing ? 'Rescue! Hurry, a storm is coming' : JOBS[kind].start);
    playSound('good');
    updateTargets();
}

//===============================================
// Doing it
//===============================================
const getSpeedBonus = () => Math.round(clamp((job.slowest - job.time) / (job.slowest - job.best), 0, 1) * BONUS.express);
const getStormBonus = () => isStormy() ? BONUS.storm : 0;
const getNightBonus = () => daylight.night > 0.6 ? BONUS.night : 0;
const isDone = spot => spot.isDone;
const needsPackage = spot => !spot.isDone && !spot.isComing;

// Places for a mail run, on streets. They lie on a winding line through the town, so a good pilot can
// reach a few of them without turning around
function findSpots({ plan, x, z, height, radius }, noiseOffset) {
    const angle = Math.atan2(x - noiseOffset.x, z - noiseOffset.z), sin = Math.sin(angle), cos = Math.cos(angle);
    const points = plan.streets.flatMap(street => street.points.filter(point => !point.isBridge));
    const count = radius < 50 ? 4 : spotCount, spots = [];
    for (let i = 0; i < count; i++) {
        const along = lerp(-0.75, 0.75, i / (count - 1)) * radius, across = (i % 2 ? 1 : -1) * radius * 0.17;
        const wantedX = sin * along + cos * across, wantedZ = cos * along - sin * across;
        let best = null, smallest = Infinity;
        for (const point of points) {
            const distance = Math.hypot(point.x - wantedX, point.z - wantedZ);
            if (distance < smallest && !spots.some(spot => Math.hypot(spot.x - x - point.x, spot.z - z - point.z) < 15)) { smallest = distance; best = point; }
        }
        if (best) spots.push({ x: x + best.x, y: height + best.y, z: z + best.z, isDone: false, isComing: false });
    }
    return spots;
}

function doJob(noiseOffset, { roll, pitch }, deltaTime) {
    if (!job.isDropped) job.time += deltaTime;
    if (job.kind === 'mail' && !job.spots && job.place.plan) job.spots = findSpots(job.place, noiseOffset);
    if (job.kind === 'fragile' && !job.isDropped) {
        const roughness = Math.max((roll - FRAGILE.roll) / (1 - FRAGILE.roll), (pitch - FRAGILE.pitch) / (1 - FRAGILE.pitch), 0);
        job.condition = Math.max(job.condition - roughness * FRAGILE.damage * deltaTime, 0);
    }
}

// The place to fly to right now: the town, or the next door of a mail run
const aimPoint = { x: 0, y: 0, z: 0 };
export function getAimPoint(noiseOffset, forward) {
    if (!job) return null;
    const { place, spots } = job;
    Object.assign(aimPoint, { x: place.x, y: place.height, z: place.z });
    if (!spots || distanceTo(place, noiseOffset) > place.radius + 90) return aimPoint;
    let smallest = Infinity;
    for (const spot of spots) {
        if (!needsPackage(spot)) continue;
        // One that's right behind the plane is far away, since it can't turn on the spot
        const x = spot.x - noiseOffset.x, z = spot.z - noiseOffset.z, distance = Math.hypot(x, z);
        const ahead = (x * forward.x + z * forward.z) / Math.max(distance, 1), rank = distance + (ahead < 0.3 ? 120 : 0);
        if (rank < smallest) { smallest = rank; Object.assign(aimPoint, { x: spot.x, y: spot.y, z: spot.z }); }
    }
    return aimPoint;
}

// Would a package be a hit here?
export function isOnTarget(x, z) {
    if (!job) return false;
    if (job.spots) return job.spots.some(spot => needsPackage(spot) && Math.hypot(spot.x - x, spot.z - z) < MAIL_RATINGS[1].within);
    return Math.hypot(job.place.x - x, job.place.z - z) < PAD_RADIUS + 1;
}

// A package was dropped and will land here. A door with a package on its way doesn't need another one
export function noteDrop(x, z) {
    if (!isOnTarget(x, z)) return;
    if (job.spots) findSpot(x, z).isComing = true;
    else job.isDropped = true;
}

// The closest door that still needs a package
function findSpot(x, z) {
    let closest = null, smallest = Infinity;
    for (const spot of job.spots) {
        const distance = Math.hypot(spot.x - x, spot.z - z);
        if (needsPackage(spot) && distance < smallest) { smallest = distance; closest = spot; }
    }
    return closest;
}

const weights = createWeights();

// A package landed here. Returns { points, text, sound, isHit, isFinished }
export function judgeDrop(x, z) {
    if (!job) return { points: 0, text: 'Nobody ordered that one', sound: 'miss' };
    const { kind, place, spots } = job;
    job.isDropped = false;

    if (kind === 'mail') {
        let closest = null, smallest = Infinity;
        for (const spot of spots || []) {
            const distance = Math.hypot(spot.x - x, spot.z - z);
            if (!spot.isDone && distance < smallest) { smallest = distance; closest = spot; }
        }
        if (closest) closest.isComing = false;
        const rating = MAIL_RATINGS.find(({ within }) => smallest <= within);
        if (!rating) return { points: 0, text: closest ? `Missed by ${Math.round(smallest * METERS_PER_UNIT)} m` : 'Too early', sound: 'miss' };
        closest.isDone = true;
        const done = spots.filter(isDone).length;
        if (done < spots.length) return { points: rating.points, text: `${rating.text} +${rating.points} · ${done} of ${spots.length}`, sound: 'good', isHit: true };
        return finishJob(rating.points + BONUS.mail, 'Mail run finished!', false);
    }

    const distance = Math.hypot(place.x - x, place.z - z);
    const rating = RATINGS.find(({ within }) => distance <= within);
    if (!rating) return { points: 0, text: `Missed by ${Math.round(distance * METERS_PER_UNIT)} m`, sound: 'miss' };
    const extra = kind === 'express' ? getSpeedBonus() : kind === 'fragile' ? Math.round(job.condition * BONUS.fragile) : BONUS.rescue + getNightBonus();
    return finishJob(rating.points + extra + (kind === 'rescue' ? getStormBonus() : 0), kind === 'rescue' ? 'They are safe!' : rating.text, rating === RATINGS[0]);
}

function finishJob(points, text, isBullseye) {
    const { kind, place, condition } = job;
    earnStamp(REGIONS[getRegionWeights(place.x, place.z, weights).type].name);
    if (kind === 'express' && getSpeedBonus() === BONUS.express) earnStamp('express');
    if (kind === 'fragile' && condition > 0.95) earnStamp('fragile');
    if (kind === 'mail') earnStamp('mail');
    if (kind === 'rescue') { earnStamp(place.kind); isRescued = true; }
    if (isBullseye && daylight.night > 0.6) earnStamp('night');
    if (isStormy()) earnStamp('storm');

    lastKind = kind;
    visited = [...visited, place.id].slice(-6);
    forgetJob();
    return { points, text: `${text} +${points} · ${place.name}`, sound: points >= 100 ? 'great' : 'good', isHit: true, isFinished: true };
}

//===============================================
// Lights in the world
//===============================================
function placeLights(noiseOffset) {
    const list = job ? [job] : offers;
    const near = job ? distanceTo(job.place, noiseOffset) : Infinity;
    beacons.forEach((beacon, i) => {
        const item = list[i];
        beacon.visible = Boolean(item);
        if (!item) return;
        const { kind, place } = item, distance = distanceTo(place, noiseOffset);
        // Wider when it's far away, so it can still be found through the haze
        const width = clamp(distance * 0.01, 1.1, 4) * (item === focus ? 1.35 : 1);
        beacon.position.set(place.x, place.height, place.z);
        beacon.scale.set(width, 150 * smoothstep(age, -0.05, 1.1), width);
        beacon.material.color.set(JOBS[kind].color);
        beacon.material.opacity = clamp(distance / 500, 0.2, 0.6) * (item === focus ? 1.3 : 1) + Math.sin(time * 2.5 + i) * 0.04;
        // Not in the way of the pad, the boat, or the camp when the plane is there
        if (item === job) beacon.material.opacity *= lerp(0.3, 1, smoothstep(distance, 40, 150));
        // The doors of a mail run have their own lights
        if (item.spots) beacon.material.opacity *= smoothstep(distance, place.radius + 60, place.radius + 180);
    });

    // Rings spread out from the pad
    const wave = (time * 0.6) % 1;
    ring.visible = Boolean(job) && job.kind !== 'mail';
    if (ring.visible) {
        ring.position.set(job.place.x, job.place.height + 0.45, job.place.z);
        ring.scale.setScalar(PAD_RADIUS + wave * 12);
        ring.material.color.set(JOBS[job.kind].color);
        ring.material.opacity = 0.8 * (1 - wave);
    }
    for (let i = 0; i < spotCount; i++) {
        const spot = job?.spots?.[i];
        const isVisible = Boolean(spot && needsPackage(spot) && near < 420);
        spotRings[i].visible = spotBeacons[i].visible = isVisible;
        if (!isVisible) continue;
        spotRings[i].position.set(spot.x, spot.y + 0.5, spot.z);
        spotRings[i].scale.setScalar(4.6 + Math.sin(time * 4 + i) * 0.5);
        spotBeacons[i].position.set(spot.x, spot.y, spot.z);
        spotBeacons[i].scale.set(0.9, 24, 0.9);
        spotBeacons[i].material.color.set(JOBS.mail.color);
        spotBeacons[i].material.opacity = 0.75;
    }
}

//===============================================
// Text on the screen
//===============================================
const getDistanceText = distance => `${Math.round(distance * METERS_PER_UNIT / 10) * 10} m`;
const viewDirection = new THREE.Vector3(), labelPlace = new THREE.Vector3();

// What the panel at the top says: { name, info, bar (0 to 1, or null), kind }
function describe(distance) {
    if (!job) {
        if (focus) return { name: focus.place.name, info: `${JOBS[focus.kind].label} · keep going`, bar: hold, kind: focus.kind };
        return offers.length ? { name: 'Pick a job', info: 'Fly toward a light', bar: null } : { name: 'Looking for work…', info: 'Enjoy the view', bar: null };
    }
    const { kind, place, condition, spots } = job, info = `${JOBS[kind].label} · ${getDistanceText(distance)}`;
    if (kind === 'express') return { name: place.name, info: `${info} · +${getSpeedBonus()}`, bar: getSpeedBonus() / BONUS.express, kind };
    if (kind === 'fragile') return { name: place.name, info: `${info} · ${Math.round(condition * 100)}%`, bar: condition, kind };
    if (kind === 'mail') {
        const done = spots ? spots.filter(isDone).length : 0;
        return { name: place.name, info: spots ? `${info} · ${done} of ${spots.length}` : info, bar: spots ? done / spots.length : 0, kind };
    }
    return { name: place.name, info: `${info} · +${BONUS.rescue + getNightBonus() + getStormBonus()}`, bar: null, kind };
}

// After the camera has moved, so the labels stay on their lights
export function updateJobTexts(noiseOffset, forward, camera) {
    const { target, targetName, targetInfo, targetArrow, targetBar } = elements;
    const aim = job ? getAimPoint(noiseOffset, forward) : focus?.place;
    const { name, info, bar, kind } = describe(aim ? distanceTo(aim, noiseOffset) : 0);
    setText(targetName, name);
    setText(targetInfo, info);
    setStyle(target, '--job', kind ? JOBS[kind].color : '#EFC576');
    setStyle(targetBar, 'opacity', bar === null ? '0' : '1');
    if (bar !== null) setStyle(targetBar, '--share', bar.toFixed(3));
    setStyle(targetArrow, 'opacity', aim ? '1' : '0.35');
    if (aim) {
        // The arrow points to the place as seen by the camera (up = straight ahead)
        camera.getWorldDirection(viewDirection);
        const angle = Math.atan2(aim.x - noiseOffset.x, aim.z - noiseOffset.z) - Math.atan2(viewDirection.x, viewDirection.z);
        targetArrow.style.transform = `rotate(${-angle}rad)`;
    }

    // A name on every light
    camera.updateMatrixWorld();
    elements.offers.forEach(({ box, label, info }, i) => {
        const offer = offers[i];
        let isVisible = Boolean(offer) && age > 0.5;
        if (isVisible) {
            const { place } = offer, distance = distanceTo(place, noiseOffset);
            labelPlace.set(place.x, place.height + 26 + distance * 0.035, place.z).sub(noiseOffset).project(camera);
            isVisible = labelPlace.z < 1 && Math.abs(labelPlace.x) < 0.94;
            const x = clamp((labelPlace.x + 1) / 2 * innerWidth, 58, innerWidth - 58), y = clamp((1 - labelPlace.y) / 2 * innerHeight, 190, innerHeight * 0.72);
            box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
            setStyle(box, '--job', JOBS[offer.kind].color);
            setText(label, JOBS[offer.kind].label);
            setText(info, getDistanceText(distance));
            box.classList.toggle('focused', offer === focus);
        }
        box.classList.toggle('visible', isVisible);
    });
}

//===============================================
// Every frame
//===============================================
// motion: { roll, pitch }, how far the plane is tilted compared to the most it can be (0 to 1)
export function updateJobs(noiseOffset, forward, motion, deltaTime, isFlying) {
    time += deltaTime;
    age += deltaTime;
    if (isFlying) {
        scoutTowns(noiseOffset.x, noiseOffset.z, OFFER_DISTANCE.max);
        if (job) doJob(noiseOffset, motion, deltaTime);
        else if (offers.length) chooseOffer(noiseOffset, forward, deltaTime);
        else {
            lookForRescue(noiseOffset);
            wait -= deltaTime;
            if (wait <= 0) makeOffers(noiseOffset, forward);
        }
    }
    placeLights(noiseOffset);
    updateRescue(deltaTime, isRescued);
}
