import * as THREE from 'three';
import { createNoise2D } from 'https://cdn.skypack.dev/simplex-noise';

// The world is split into regions. Each one shapes its land with a different kind of noise, and
// has its own colors, plants, towns, and weather. Near a border the regions around it are mixed

//===============================================
// Configuration
//===============================================
const REGION_SIZE = 850;       // Distance between the centers of two regions
const BORDER_WIDTH = 340;      // How long the shape of the land takes to go from one region to the next
const SHARPNESS = 8;           // How much faster than that the ground and the plants change
const PATCHINESS = 0.2;        // How much of one region reaches into the other there
export const WATER_LEVEL = -35;
const ICE_LEVEL = WATER_LEVEL + 1.2;  // Frozen lakes are part of the ground, just above the waves

export const noise2D = createNoise2D();

// The part of the noise the world starts in. A new one is picked for every game
export const origin = { x: 1000, z: 1000 };

const { smoothstep, lerp, clamp } = THREE.MathUtils;

//===============================================
// The shape of the land. x and z already include the origin
//===============================================
const HEIGHT_SCALE = 50;  // Height amplitude
const NOISE_SCALE = 0.01;  // Base frequency
const DISTANCE_SCALE = 0.005;  // Controls distance between major features

// Four layers of noise, each with half the size of the one before
function mountainHeight(x, z) {
    return noise2D(x * DISTANCE_SCALE, z * DISTANCE_SCALE) * HEIGHT_SCALE
        + noise2D(x * NOISE_SCALE, z * NOISE_SCALE) * (HEIGHT_SCALE * 0.4)
        + noise2D(x * NOISE_SCALE * 2, z * NOISE_SCALE * 2) * (HEIGHT_SCALE * 0.2)
        + noise2D(x * NOISE_SCALE * 4, z * NOISE_SCALE * 4) * (HEIGHT_SCALE * 0.1);
}

// Almost flat. A river runs wherever a very wide noise crosses zero, which makes long curvy lines
function plainsHeight(x, z) {
    const land = -24 + noise2D(x * 0.004, z * 0.004) * 6 + noise2D(x * 0.012, z * 0.012) * 2.2;
    const river = Math.abs(noise2D(x * 0.0017 + 50, z * 0.0017 - 20) + noise2D(x * 0.007, z * 0.007) * 0.1);
    return lerp(-40, land, smoothstep(river, 0.02, 0.14));
}

// Mesas are noise that is cut into steps. Each step is a cliff between two values of the noise
const CLIFFS = [{ from: 0.36, to: 0.45, height: 23 }, { from: 0.56, to: 0.63, height: 15 }];
const mesaNoise = (x, z) => noise2D(x * 0.0042 - 70, z * 0.0042 + 30) + noise2D(x * 0.025, z * 0.025) * 0.09;

function climb(mesa) {
    let height = 0;
    for (const cliff of CLIFFS) height += smoothstep(mesa, cliff.from, cliff.to) * cliff.height;
    return height;
}

// How high up a mesa this point is: 0 is the bottom, 23 the first step, and 38 the top
export function getMesaHeight(worldX, worldZ) {
    return climb(mesaNoise(worldX + origin.x, worldZ + origin.z));
}

// Dunes are waves with a sharp crest, bent by noise
function desertHeight(x, z) {
    const bend = noise2D(x * 0.006, z * 0.006);
    const crest = 1 - Math.abs(Math.sin((x * 0.8 + z * 0.35) * 0.04 + bend * 2.4));
    const dunes = crest * crest * 6 * smoothstep(noise2D(x * 0.0035 + 40, z * 0.0035), -0.5, 0.4);
    const mesa = mesaNoise(x, z);
    const land = -26 + bend * 4 + dunes * (1 - smoothstep(mesa, 0.25, 0.4)) + climb(mesa);
    return lerp(-39, land, smoothstep(noise2D(x * 0.0045 + 900, z * 0.0045), -0.78, -0.62));  // Oases
}

// Soft round hills
function autumnHeight(x, z) {
    return -17 + noise2D(x * 0.0028, z * 0.0028) * 11 + noise2D(x * 0.007, z * 0.007) * 10
        + noise2D(x * 0.018, z * 0.018) * 3.5 + noise2D(x * 0.05, z * 0.05) * 0.8;
}

// Ridged noise: turned upside down where it crosses zero, which makes sharp edges of ice
function frozenHeight(x, z) {
    const land = -28 + noise2D(x * 0.0035, z * 0.0035) * 10 + noise2D(x * 0.013, z * 0.013) * 2.5;
    const ridge = 1 - Math.abs(noise2D(x * 0.0055 + 200, z * 0.0055) + noise2D(x * 0.02, z * 0.02) * 0.12);
    const ridges = Math.max(ridge, 0) ** 7 * 46 * smoothstep(noise2D(x * 0.002, z * 0.002 + 80), -0.15, 0.45);
    return Math.max(land + ridges, ICE_LEVEL);
}

// Mostly shallow water. Only the peaks of the noise reach out of it, in groups with open sea between
function islandHeight(x, z) {
    const floor = -43 + noise2D(x * 0.004, z * 0.004) * 5;
    const group = noise2D(x * 0.0016 + 60, z * 0.0016) * 0.4 - 0.1;
    const island = noise2D(x * 0.0052 + 300, z * 0.0052) + noise2D(x * 0.02, z * 0.02) * 0.2 + group;
    return floor + Math.max(island, 0) ** 1.4 * 46;
}

//===============================================
// The regions
//===============================================
const color = hex => new THREE.Color(hex);

// beach: how far sand reaches above the water. snow: height where snow starts. grass: height where
// grass ends. haze: tint of the air. weather: how likely each kind is
export const REGIONS = [
    {
        name: 'mountains', height: mountainHeight, beach: 2.5, snow: 26, grass: 6,
        colors: { sand: color(0xd8c08a), grass: color(0x4f8a3c), highGrass: color(0x7c9150), rock: color(0x857a6e), steepRock: color(0x665d55) },
        water: color(0x2f8fc0), haze: color(0xa3b9cd), hazeAmount: 0,
        weather: { clear: 6, cloudy: 2, rain: 2, fog: 1, snow: 1 },
        names: [['Granite', 'Thunder', 'Silver', 'Eagle', 'Iron', 'Stone'], ['Peaks', 'Mountains', 'Summits', 'Heights']]
    },
    {
        name: 'plains', height: plainsHeight, beach: 0.9, snow: 90, grass: 60,
        colors: { sand: color(0xcdb988), grass: color(0x74a544), highGrass: color(0x98b454), rock: color(0x8d8270), steepRock: color(0x75695a) },
        water: color(0x3a8fb8), haze: color(0xb4cbd4), hazeAmount: 0.4,
        weather: { clear: 7, cloudy: 2, rain: 2, storm: 1 },
        names: [['Golden', 'Windy', 'Clover', 'Barley', 'Sunny', 'Lark'], ['Plains', 'Fields', 'Meadows', 'Prairie']]
    },
    {
        name: 'desert', height: desertHeight, beach: 1, snow: 200, grass: 60,
        colors: { sand: color(0xe2ab66), grass: color(0xc2a34c), highGrass: color(0xc6a852), rock: color(0xbd6a42), steepRock: color(0xa5502f) },
        water: color(0x2aa198), haze: color(0xe6c9a2), hazeAmount: 0.55,
        weather: { clear: 9, sandstorm: 2 },
        names: [['Ember', 'Saffron', 'Copper', 'Scorpion', 'Amber', 'Mirage'], ['Dunes', 'Desert', 'Sands', 'Mesas']]
    },
    {
        name: 'autumn', height: autumnHeight, beach: 1.2, snow: 90, grass: 40,
        colors: { sand: color(0xc9ae7c), grass: color(0x9a8a3c), highGrass: color(0xb37a3a), rock: color(0x81705f), steepRock: color(0x685a4c) },
        water: color(0x34789a), haze: color(0xd6c3ae), hazeAmount: 0.4,
        weather: { clear: 5, cloudy: 2, rain: 2, fog: 2 },
        names: [['Maple', 'Russet', 'Harvest', 'Foxglove', 'Cinder', 'Acorn'], ['Woods', 'Hills', 'Forest', 'Hollows']]
    },
    {
        name: 'frozen', height: frozenHeight, beach: -4, snow: -80, grass: 60,
        colors: { sand: color(0xc4ccd4), grass: color(0x8ba39a), highGrass: color(0xa0b0a8), rock: color(0x7f8a9b), steepRock: color(0x66718a) },
        water: color(0x3f86b5), haze: color(0xc9dbe8), hazeAmount: 0.6,
        weather: { clear: 5, cloudy: 1, snow: 4, blizzard: 1.5 },
        names: [['Frost', 'Winter', 'Glacier', 'Silent', 'Polar', 'Icicle'], ['Tundra', 'Wastes', 'Fields', 'Reach']]
    },
    {
        name: 'islands', height: islandHeight, beach: 3.6, snow: 200, grass: 60,
        colors: { sand: color(0xf0dba6), grass: color(0x4fa54a), highGrass: color(0x6fae4a), rock: color(0x7d756c), steepRock: color(0x645d58) },
        water: color(0x18b3bd), haze: color(0xa9d6e2), hazeAmount: 0.5,
        weather: { clear: 7, cloudy: 1, rain: 1.5, storm: 1 },
        names: [['Coral', 'Parrot', 'Coconut', 'Turtle', 'Lagoon', 'Pearl'], ['Islands', 'Keys', 'Atolls', 'Isles']]
    }
];
export const [MOUNTAINS, PLAINS, DESERT, AUTUMN, FROZEN, ISLANDS] = REGIONS.keys();
const COUNT = REGIONS.length;

//===============================================
// Where they are
//===============================================
const cells = new Map();
let seed = 0;

function randomFor(x, z, salt) {
    const random = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7 + seed) * 43758.5453;
    return random - Math.floor(random);
}

// Regions are chosen by climate: below 0 is cold, above 0 is warm. Autumn is in the middle
const COLD = -0.25, WARM = 0.2, MILD = { from: -0.12, to: 0.08 };

function getClimate(cellX, cellZ) {
    const warmth = noise2D(cellX * 0.12 + seed, cellZ * 0.12) + (randomFor(cellX, cellZ, 1) - 0.5) * 0.05, pick = randomFor(cellX, cellZ, 2);
    if (warmth < COLD) return FROZEN;
    if (warmth > WARM) return pick < 0.55 ? DESERT : ISLANDS;
    return warmth > MILD.from && warmth < MILD.to && pick < 0.85 ? AUTUMN : null;
}

// Mountains and plains fit next to everything. The others would look odd side by side, like autumn next to
// snow or palms next to ice, so wherever two of them would touch, one makes room for mountains or plains
const isHot = region => region === DESERT || region === ISLANDS;

function chooseRegion(cellX, cellZ) {
    const region = getClimate(cellX, cellZ);
    let isAlone = region !== null;
    for (let i = 0; i < 9 && isAlone; i++) {
        const other = getClimate(cellX + i % 3 - 1, cellZ + Math.floor(i / 3) - 1);
        if (region === FROZEN && (other === AUTUMN || isHot(other)) || isHot(region) && other === AUTUMN) isAlone = false;
    }
    return isAlone ? region : randomFor(cellX, cellZ, 7) < 0.5 ? MOUNTAINS : PLAINS;
}

function getCell(cellX, cellZ) {
    const key = (cellX + 50000) * 100001 + cellZ + 50000;
    let cell = cells.get(key);
    if (!cell) {
        const type = chooseRegion(cellX, cellZ);
        const [first, last] = REGIONS[type].names;
        cell = {
            type,
            x: (cellX + 0.5 + (randomFor(cellX, cellZ, 3) - 0.5) * 0.7) * REGION_SIZE,
            z: (cellZ + 0.5 + (randomFor(cellX, cellZ, 4) - 0.5) * 0.7) * REGION_SIZE,
            title: `${first[Math.floor(randomFor(cellX, cellZ, 5) * first.length)]} ${last[Math.floor(randomFor(cellX, cellZ, 6) * last.length)]}`
        };
        cells.set(key, cell);
    }
    return cell;
}

const nearCells = new Array(9), nearDistances = new Float64Array(9);

// Fills `weights` with how much of each region there is at this point (they add up to 1), and
// returns the closest one. Every point belongs to the closest center, and noise bends the borders
export function getRegionWeights(worldX, worldZ, weights) {
    const small = noise2D((worldX + origin.x) * 0.011, (worldZ + origin.z) * 0.011) * 22;
    const x = worldX + origin.x + noise2D((worldX + origin.x) * 0.002, (worldZ + origin.z) * 0.002) * 180 + small;
    const z = worldZ + origin.z + noise2D((worldX + origin.x) * 0.002 + 500, (worldZ + origin.z) * 0.002) * 180 - small;
    const cellX = Math.floor(x / REGION_SIZE), cellZ = Math.floor(z / REGION_SIZE);

    let closest = 0;
    for (let i = 0; i < 9; i++) {
        const cell = getCell(cellX + i % 3 - 1, cellZ + Math.floor(i / 3) - 1);
        nearCells[i] = cell;
        nearDistances[i] = Math.hypot(cell.x - x, cell.z - z);
        if (nearDistances[i] < nearDistances[closest]) closest = i;
    }

    weights.fill(0);
    let sum = 0;
    for (let i = 0; i < 9; i++) {
        const weight = 1 - (nearDistances[i] - nearDistances[closest]) / BORDER_WIDTH;
        if (weight <= 0) continue;
        const smooth = weight * weight * (3 - 2 * weight);
        weights[nearCells[i].type] += smooth;
        sum += smooth;
    }
    for (let i = 0; i < COUNT; i++) weights[i] /= sum;
    return nearCells[closest];
}

export const createWeights = () => new Float64Array(COUNT);

// The closest place around here that is far inside of a region of this type, or null
export function findRegionPlace(type, x, z) {
    const weights = createWeights();
    for (let distance = 600; distance < 12000; distance += 200) {
        for (let angle = 0; angle < Math.PI * 2; angle += 300 / distance) {
            const place = { x: x + Math.sin(angle) * distance, z: z + Math.cos(angle) * distance };
            const isInside = [[0, 0], [180, 0], [-180, 0], [0, 180], [0, -180]].every(([dx, dz]) => {
                getRegionWeights(place.x + dx, place.z + dz, weights);
                return weights[type] > 0.9;
            });
            if (isInside) return place;
        }
    }
    return null;
}

// Height of the land before it's flattened for towns. Also fills in the weights if asked to
const ownWeights = createWeights();

export function calculateNaturalHeight(worldX, worldZ, weights = ownWeights) {
    getRegionWeights(worldX, worldZ, weights);
    const x = worldX + origin.x, z = worldZ + origin.z;
    let height = 0;
    for (let i = 0; i < COUNT; i++) {
        if (weights[i] > 0) height += REGIONS[i].height(x, z) * weights[i];
    }
    return height;
}

// The land changes slowly from one region to the next, but what is on it changes quickly, so every
// region keeps its own plants. Noise bends that border, and leaves a few patches next to it
export function sharpenWeights(weights, worldX, worldZ) {
    const x = worldX + origin.x, z = worldZ + origin.z;
    let sum = 0;
    for (let i = 0; i < COUNT; i++) {
        if (weights[i] === 1) return;
        if (weights[i] <= 0) continue;
        const patch = noise2D(x * 0.016 + i * 37, z * 0.016) + noise2D(x * 0.05, z * 0.05 + i * 37) * 0.5;
        weights[i] = (weights[i] * Math.exp(patch * PATCHINESS)) ** SHARPNESS;
        sum += weights[i];
    }
    for (let i = 0; i < COUNT; i++) weights[i] /= sum;
}

// Mix a number that every region has (like where snow starts), with or without the desert and the ice
export function mixNumber(weights, name, isMild = false) {
    let mixed = 0, sum = 0;
    for (let i = 0; i < COUNT; i++) {
        if (weights[i] <= 0 || isMild && (i === DESERT || i === FROZEN)) continue;
        mixed += REGIONS[i][name] * weights[i];
        sum += weights[i];
    }
    return sum > 0 ? mixed / sum : 0;
}

// Above 0 where there's snow: high up, and wherever most of the ground is frozen. Hills freeze first
export function getSnow(weights, height) {
    const frozen = weights[FROZEN] + clamp((height + 24) * 0.008, 0, 0.2) * Math.min(weights[FROZEN] * 4, 1);
    return Math.max((height - mixNumber(weights, 'snow', true)) / 10, (frozen - 0.5) * 4);
}

export function mixColor(weights, getColor, target) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < COUNT; i++) {
        if (weights[i] <= 0) continue;
        const regionColor = getColor(REGIONS[i]);
        r += regionColor.r * weights[i];
        g += regionColor.g * weights[i];
        b += regionColor.b * weights[i];
    }
    return target.setRGB(r, g, b);
}

//===============================================
// Choosing where to start
//===============================================
export const START_HEIGHT = 31.25;  // How high above the ground the plane starts

// Every game starts at (0, 0) flying toward +Z, so look for a part of the world where nothing is in
// the way for a while, with something to look at and other regions nearby
export function createWorld() {
    seed = Math.random() * 1000;
    let best = null;
    const weights = createWeights();
    for (let attempt = 0; attempt < 90; attempt++) {
        cells.clear();
        origin.x = Math.random() * 20000;
        origin.z = Math.random() * 20000;
        const altitude = Math.max(calculateNaturalHeight(0, 0), WATER_LEVEL) + START_HEIGHT;

        let clearance = Infinity, water = 0, highest = -Infinity;
        for (let z = 0; z <= 420; z += 14) {
            for (const x of [-9, 0, 9]) clearance = Math.min(clearance, altitude - calculateNaturalHeight(x, z));
            for (const x of [-130, 130]) {
                const height = calculateNaturalHeight(x, z);
                if (height < WATER_LEVEL) water++;
                highest = Math.max(highest, height);
            }
        }
        const nearby = new Set();
        for (let i = 0; i < 25; i++) nearby.add(getRegionWeights((i % 5 - 2) * 450, Math.floor(i / 5) * 450 - 450, weights).type);

        const score = Math.min(clearance, 12) * 4 + Math.min(water, 15) + Math.min(highest, 45) * 0.3 + nearby.size * 7;
        if (!best || score > best.score) best = { score, x: origin.x, z: origin.z };
    }
    origin.x = best.x;
    origin.z = best.z;
    cells.clear();
}
