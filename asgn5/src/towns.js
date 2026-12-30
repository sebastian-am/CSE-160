import * as THREE from 'three';
import { noise2D, getRegionWeights, createWeights, sharpenWeights, getSnow, MOUNTAINS, PLAINS, DESERT, AUTUMN, FROZEN, ISLANDS, WATER_LEVEL } from './regions.js';
import { plantFields, clearFields, FARM_WIDTH } from './farmland.js';
import { growStreets, walkStreet, finishStreet, NearbyMap } from './streets.js';
import { settle } from './villages.js';
import { BUILDINGS, HOUSE_FLOORS, STYLES, padGeometry, bladesGeometry, townMaterial, roadMaterial, windowMaterial } from './buildings.js';

//===============================================
// Configuration
//===============================================
// The world is divided into big squares with at most one town each, on the flattest spot that isn't
// under water
const CELL_SIZE = 480;
const SPOTS_TO_TRY = 18;
const LOWEST = 2.6, HIGHEST = 32;  // Above the water

// unevenness: biggest height difference of the land it can be built on. tallest: floors of the houses
// in the middle
const SIZES = {
    hamlet: { radius: [11, 16], unevenness: 15, farms: 1, cars: 1, tallest: 1.6 },
    village: { radius: [20, 28], unevenness: 18, farms: 2, cars: 3, tallest: 2.3 },
    town: { radius: [35, 48], unevenness: 21, farms: 4, cars: 9, tallest: 3.2 },
    city: { radius: [50, 59], unevenness: 24, farms: 5, cars: 16, tallest: 3.9 },
    metropolis: { radius: [65, 75], unevenness: 26, farms: 6, cars: 24, tallest: 5 }
};
const SIZE_NAMES = Object.keys(SIZES);

// How likely each size is, from hamlet to metropolis. If there's no room, it's the next smaller one
const CHANCES = {
    [MOUNTAINS]: [0.4, 0.37, 0.17, 0.05, 0.01], [PLAINS]: [0.2, 0.3, 0.28, 0.16, 0.06], [DESERT]: [0.28, 0.32, 0.23, 0.12, 0.05],
    [AUTUMN]: [0.28, 0.36, 0.24, 0.1, 0.02], [FROZEN]: [0.42, 0.36, 0.17, 0.05, 0], [ISLANDS]: [0.32, 0.36, 0.22, 0.08, 0.02]
};

const RELIEF = 0.4;                 // How much of the natural hills is left inside of a town
export const PAD_RADIUS = 5;        // Landing pad for packages, in the middle
const FARM_GAP = 8;                 // Free space between a town and its fields
const TRAFFIC_DISTANCE = 320;       // Cars only drive in towns closer than this
const CAR_COLORS = [0xd8473a, 0x3f7fb5, 0xf0c04a, 0xf2efe6, 0x4d9467, 0x2f3640, 0xe08a3a];
const BALLOON_COLORS = [0xd8473a, 0xe08a3a, 0x3f7fb5, 0x7a5aa6, 0x3f9a7a];

const { lerp, smoothstep, clamp } = THREE.MathUtils;

//===============================================
// Finding places
//===============================================
let seed = 0;
const towns = new Map();     // Square -> town, or null if there's no good spot in it
let naturalHeight = null;    // Height of the ground before it's flattened for towns
let groundHeight = null;     // and after

export function setupTowns(naturalHeightFunction, groundHeightFunction) {
    naturalHeight = naturalHeightFunction;
    groundHeight = groundHeightFunction;
    seed = Math.random() * 1000;
    towns.clear();
    clearFields();
}

// Random numbers that are always the same for the same square
function randomFor(cellX, cellZ, salt = 0) {
    let state = Math.floor(Math.abs(Math.sin(cellX * 127.1 + cellZ * 311.7 + salt * 53.3 + seed) * 1e9)) | 1;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ state >>> 15, 1 | state);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

// Is there no water closer than this?
function isDry(x, z, radius) {
    for (let i = 0; i < 12; i++) {
        const angle = i / 12 * Math.PI * 2, distance = radius * (i % 2 ? 1 : 0.6);
        if (naturalHeight(x + Math.cos(angle) * distance, z + Math.sin(angle) * distance) < WATER_LEVEL + LOWEST) return false;
    }
    return true;
}

const weights = createWeights();

// The flattest spot of a few random ones that is big enough. margin: distance to the edge of the square
function findSpot(cellX, cellZ, radius, margin, unevenness, random, middle) {
    let best = null;
    for (let i = 0; i < SPOTS_TO_TRY; i++) {
        const x = cellX * CELL_SIZE + margin + random() * (CELL_SIZE - margin * 2);
        const z = cellZ * CELL_SIZE + margin + random() * (CELL_SIZE - margin * 2);
        const center = naturalHeight(x, z);
        if (center < WATER_LEVEL + LOWEST || center > WATER_LEVEL + HIGHEST) continue;

        let low = center, high = center, sum = center, wet = 0;
        for (let side = 0; side < 10; side++) {
            const angle = side * Math.PI / 5, distance = radius * (side % 2 ? 0.5 : 0.95);
            const height = naturalHeight(x + Math.cos(angle) * distance, z + Math.sin(angle) * distance);
            if (height < WATER_LEVEL + 1.6) { wet++; continue; }
            low = Math.min(low, height);
            high = Math.max(high, height);
            sum += height;
        }
        if (wet > (middle === ISLANDS ? 6 : 4) || high - low > unevenness) continue;

        // Towns like to be at the water
        const score = high - low - (wet > 0 ? 7 : 0);
        if (best && score >= best.score || !isDry(x, z, 13)) continue;
        const height = Math.max(lerp(center, sum / (11 - wet), 0.5), WATER_LEVEL + LOWEST + 0.6);
        const region = findRegion(x, z, radius, height);
        if (region !== null) best = { x, z, score, height, region };
    }
    return best;
}

// The region that most of a town is in, or null if only a part of it is covered in snow. Then neither
// snowy roofs nor green gardens would fit
function findRegion(x, z, radius, height) {
    const sums = createWeights();
    let snowy = 0;
    for (let i = 0; i < 9; i++) {
        const angle = i * Math.PI / 4, distance = i === 8 ? 0 : radius * (i % 2 ? 0.6 : 1.1);
        const spotX = x + Math.cos(angle) * distance, spotZ = z + Math.sin(angle) * distance;
        getRegionWeights(spotX, spotZ, weights);
        weights.forEach((weight, i) => { sums[i] += weight; });
        sharpenWeights(weights, spotX, spotZ);
        if (getSnow(weights, height + 2) > 0) snowy++;
    }
    if (snowy === 9) return FROZEN;
    if (snowy > 0) return null;
    sums[FROZEN] = 0;
    return sums.indexOf(Math.max(...sums));
}

function findTown(cellX, cellZ) {
    const random = randomFor(cellX, cellZ);
    const middle = getRegionWeights((cellX + 0.5) * CELL_SIZE, (cellZ + 0.5) * CELL_SIZE, weights).type;
    let pick = random(), size = 0;
    while (size < SIZE_NAMES.length - 1 && pick >= CHANCES[middle][size]) pick -= CHANCES[middle][size++];

    for (; size >= 0; size--) {
        const { radius: [smallest, biggest], unevenness } = SIZES[SIZE_NAMES[size]];
        const radius = lerp(smallest, biggest, random()), blend = radius * 1.45 + 14;
        const spot = findSpot(cellX, cellZ, radius, blend + 2, unevenness, random, middle);
        if (!spot) continue;

        const { firstNames, lastNames } = STYLES[spot.region];
        const choose = list => list[Math.floor(random() * list.length)];
        const isCity = size >= 3 && random() < 0.4;
        return {
            id: `${cellX},${cellZ}`, cellX, cellZ, x: spot.x, z: spot.z, height: spot.height, region: spot.region, radius, blend,
            sizeName: SIZE_NAMES[size], name: `${choose(firstNames)} ${isCity ? 'City' : choose(lastNames)}`,
            getHeight: groundHeight, plan: null, balloons: []
        };
    }
    return null;
}

// The town whose square this point is in, if there is one
export function getTownAt(x, z) {
    const cellX = Math.floor(x / CELL_SIZE), cellZ = Math.floor(z / CELL_SIZE);
    const key = (cellX + 50000) * 100001 + cellZ + 50000;
    let town = towns.get(key);
    if (town === undefined) {
        town = findTown(cellX, cellZ);
        towns.set(key, town);
    }
    return town;
}

export function getTownsAround(x, z, reach) {
    const found = [];
    for (let cellX = Math.floor((x - reach) / CELL_SIZE); cellX <= Math.floor((x + reach) / CELL_SIZE); cellX++) {
        for (let cellZ = Math.floor((z - reach) / CELL_SIZE); cellZ <= Math.floor((z + reach) / CELL_SIZE); cellZ++) {
            const town = getTownAt((cellX + 0.5) * CELL_SIZE, (cellZ + 0.5) * CELL_SIZE);
            if (town && Math.hypot(town.x - x, town.z - z) <= reach) found.push(town);
        }
    }
    return found;
}

// Finding a town takes a moment the first time. With one square of the area in every call, all of them are
// already known when getTownsAround is needed
let scouted = 0;
export function scoutTowns(x, z, reach) {
    const across = Math.ceil(reach * 2 / CELL_SIZE) + 1;
    scouted = (scouted + 1) % (across * across);
    getTownAt(x - reach + (scouted % across) * CELL_SIZE, z - reach + Math.floor(scouted / across) * CELL_SIZE);
}

export const TOWN_SIZES = SIZE_NAMES;

// The closest town of this size that isn't right here, or null
export function findTownOfSize(sizeName, x, z) {
    const distanceTo = town => Math.hypot(town.x - x, town.z - z);
    for (const reach of [1500, 3000, 6000, 12000]) {
        const found = getTownsAround(x, z, reach).filter(town => town.sizeName === sizeName && distanceTo(town) > 400);
        if (found.length) return found.sort((a, b) => distanceTo(a) - distanceTo(b))[0];
    }
    return null;
}

// Smooth the ground in and around a town. The middle is flat, the rest keeps gentle hills, and
// water stays where it is
export function flattenForTown(x, z, height) {
    const town = getTownAt(x, z);
    if (!town) return height;
    const distance = Math.hypot(town.x - x, town.z - z);
    if (distance >= town.blend) return height;
    const strength = 1 - smoothstep(distance, town.radius, town.blend);
    const relief = RELIEF * smoothstep(distance, 9, 24);
    const dryness = Math.max(smoothstep(height, WATER_LEVEL - 1, WATER_LEVEL + 5), 1 - smoothstep(distance, 9, 18));
    return lerp(height, town.height + (height - town.height) * relief, strength * dryness);
}

//===============================================
// Planning a town. All positions are compared to its middle
//===============================================
function distanceToLine(a, b, x, z) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
}

// The direction in which the water is closest, if there is some in or next to the town
function findHarbor(town, heightAt) {
    let harbor = null;
    for (let i = 0; i < 40; i++) {
        const angle = i / 40 * Math.PI * 2;
        for (let distance = 14; distance < town.radius * 1.25 + 10; distance += 2) {
            if (heightAt(Math.cos(angle) * distance, Math.sin(angle) * distance) > WATER_LEVEL - 0.6 - town.height) continue;
            if (!harbor || distance < harbor.distance) harbor = { angle, distance };
            break;
        }
    }
    return harbor;
}

// The square lies between the main roads and is a bit crooked. size: from the middle to its sides
function createPlaza(size, axis, random, heightAt) {
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([right, front]) => {
        const x = right * (size + (random() - 0.3) * 1.8), z = front * (size + (random() - 0.3) * 1.8);
        return { x: x * Math.cos(axis) - z * Math.sin(axis), z: x * Math.sin(axis) + z * Math.cos(axis) };
    });
    const points = [];
    corners.forEach((a, i) => {
        const b = corners[(i + 1) % 4];
        for (let j = 0; j < 5; j++) points.push({ x: lerp(a.x, b.x, j / 5), z: lerp(a.z, b.z, j / 5) });
    });
    for (const point of points) point.y = heightAt(point.x, point.z);
    return points;
}

// Distance from the middle to the edge of the square, in the direction of a point
function getEdge(plaza, x, z) {
    const length = Math.hypot(x, z) || 1, dx = x / length, dz = z / length;
    for (let i = 0; i < plaza.length; i++) {
        const a = plaza[i], b = plaza[(i + 1) % plaza.length];
        const from = a.x * dz - a.z * dx, to = b.x * dz - b.z * dx;
        if (from * to > 0) continue;
        const t = from / (from - to || 1), distance = (a.x + (b.x - a.x) * t) * dx + (a.z + (b.z - a.z) * t) * dz;
        if (distance > 0) return distance;
    }
    return 8;
}

// Has pauses (yield), so it can be spread over a few frames. The result is in town.plan
export function* planTown(town) {
    const random = randomFor(town.cellX, town.cellZ, 1);
    const choose = list => list[Math.floor(random() * list.length)];
    const { tallest, cars, farms } = SIZES[town.sizeName];
    const isBig = town.radius >= SIZES.city.radius[0];
    const style = STYLES[town.region];
    const water = WATER_LEVEL - town.height;
    const heightAt = (x, z) => groundHeight(town.x + x, town.z + z) - town.height;

    // Every building is { kind, x, y, z, angle, radius, scale: [x, y, z], color }
    const plan = { streets: [], bridges: [], buildings: [], nearby: new NearbyMap(9), byKind: new Map(), cars: [], boats: [] };
    const add = (kind, building) => {
        if (!plan.byKind.has(kind)) plan.byKind.set(kind, []);
        plan.byKind.get(kind).push({ scale: [1, 1, 1], color: 0xffffff, ...building });
    };

    // 1. Streets and bridges
    const harbor = findHarbor(town, heightAt);
    yield;
    // Streets stay inside of the square that belongs to the town
    const isInSquare = (x, z) => Math.floor((town.x + x - Math.sign(x) * -6) / CELL_SIZE) === town.cellX && Math.floor((town.z + z - Math.sign(z) * -6) / CELL_SIZE) === town.cellZ;
    const { streets, bridges, isNearBridge, getOutside, axis, square } = yield* growStreets(town, harbor, (x, z) => isInSquare(x, z) ? heightAt(x, z) : 1000, random);
    // The square in the middle is as crooked as the streets that lead to it. Villages don't have one
    const isVillage = town.radius < 30;
    const plaza = isVillage ? null : createPlaza(square, axis, random, heightAt);
    const getPlazaEdge = (x, z) => plaza ? getEdge(plaza, x, z) : PAD_RADIUS + 1;
    Object.assign(plan, { streets, bridges, isNearBridge, getOutside, plaza });
    const lines = new NearbyMap(7);
    const addLines = ({ points, width }) => {
        for (let i = 1; i < points.length; i++) {
            const line = { a: points[i - 1], b: points[i], width };
            lines.add((line.a.x + line.b.x) / 2, (line.a.z + line.b.z) / 2, line);
        }
    };
    streets.forEach(addLines);
    const isOnStreet = (x, z, reach) => lines.some(x, z, ({ a, b, width }) => distanceToLine(a, b, x, z) - width / 2 < reach);
    for (const { points, width } of bridges) {
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i], length = Math.hypot(b.x - a.x, b.z - a.z);
            const place = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, angle: Math.atan2(b.x - a.x, b.z - a.z), tilt: Math.atan2(a.y - b.y, length), color: style.bridge };
            const long = Math.hypot(length, b.y - a.y) + 0.1;
            add('bridgeDeck', { ...place, scale: [width + 0.3, 1, long] });
            for (const side of [-1, 1]) {
                const offset = side * (width / 2 + 0.2);
                add('bridgeRail', { ...place, x: place.x + Math.cos(place.angle) * offset, z: place.z - Math.sin(place.angle) * offset, scale: [1, 1, long + 0.4] });
            }
            if (i % 2 === 0 && i < points.length - 1) {
                add('bridgePillar', { ...place, x: b.x, y: b.y, z: b.z, tilt: 0, scale: [width + 0.1, b.y - Math.min(heightAt(b.x, b.z), water) + 1, 1] });
            }
        }
    }
    yield;

    // 2. Buildings, only where there's room
    const place = (kind, x, z, angle, options = {}) => {
        const { size, top } = BUILDINGS[kind];
        const scale = options.scale || [1, 1, 1];
        const width = size[0] * scale[0], depth = size[1] * scale[2], radius = (width + depth) / 4;
        if (Math.hypot(x, z) < getPlazaEdge(x, z) + radius * 0.75 || isOnStreet(x, z, Math.min(width, depth) / 2 - 0.05)) return false;
        if (plan.nearby.some(x, z, other => Math.hypot(other.x - x, other.z - z) < (other.radius + radius) * 0.94)) return false;
        const y = heightAt(x, z);
        if (y < water + 1.3 || Math.abs(y) > 14) return false;
        const building = { kind, x, y, z, angle, radius, top: y + top * scale[1], scale, color: options.color ?? 0xffffff };
        plan.buildings.push(building);
        plan.nearby.add(x, z, building);
        add(kind, building);
        return true;
    };

    // Landmarks go first, next to the square
    const turn = random() * Math.PI * 2;
    const landmarks = town.sizeName === 'hamlet' ? [] : isVillage ? style.landmarks.slice(0, 1) : style.landmarks;
    landmarks.forEach((kind, i) => {
        for (let attempt = 0; attempt < 30; attempt++) {
            const angle = turn + i * 2.6 + attempt * 0.23, distance = 12 + Math.floor(attempt / 10) * 3;
            const x = Math.cos(angle) * distance, z = Math.sin(angle) * distance;
            if (place(kind, x, z, Math.atan2(-x, -z), { color: style.walls[0] })) break;
        }
    });

    // How much town there is around a point: 1 = streets (or water) on all sides, 0 = none. A town never
    // just stops: where the streets end the houses get lower first, no matter how close the middle is
    const crowds = new Map();
    const getCrowd = (x, z) => {
        const column = Math.round(x / 5), row = Math.round(z / 5), key = column * 4096 + row;
        if (!crowds.has(key)) {
            let sides = 0;
            for (let i = 0; i < 16; i++) {
                const angle = i * Math.PI / 8, distance = i % 2 ? 26 : 13;
                const sideX = column * 5 + Math.cos(angle) * distance, sideZ = row * 5 + Math.sin(angle) * distance;
                if (isOnStreet(sideX, sideZ, 5) || heightAt(sideX, sideZ) < water) sides++;
            }
            crowds.set(key, smoothstep(sides / 16, 0.3, 0.95));
        }
        return crowds.get(key);
    };

    const addStreet = (street) => { streets.push(street); addLines(street); };
    const settlers = { getCrowd, heightAt, place, addStreet, random, style, padRadius: PAD_RADIUS + 0.6 };
    if (isVillage) yield* settle(town, plan, settlers);

    // Houses along both sides of every street and around the square, facing it. Close together and tall
    // in the middle. Toward the edge there are more and more gardens in between, and in the end only a
    // few houses along the roads. Noise makes some parts of a town grow farther than others
    const spot = {};
    const isPark = (x, z) => !isVillage && noise2D((town.x + x) * 0.045 + 60, (town.z + z) * 0.045) > 0.5;
    const addHouses = (street) => {
        for (const side of [-1, 1]) {
            let along = random() * 2;
            while (along < street.length - 1) {
                walkStreet(street, along, spot);
                const outside = getOutside(spot.x, spot.z) + noise2D((town.x + spot.x) * 0.035, (town.z + spot.z) * 0.035) * 0.28;
                const crowd = getCrowd(spot.x, spot.z);
                const density = (1 - smoothstep(outside, 0.38, 1.22)) * lerp(0.6, 1, crowd);
                const central = clamp(1.05 - outside, 0, 1) * lerp(0.2, 1, crowd);
                if (spot.isBridge || random() > 0.1 + 0.8 * density || isPark(spot.x, spot.z) && random() < 0.85) { along += 2 + random() * 4; continue; }

                const floors = (1 + (tallest - 1) * central ** 1.35) * (0.6 + random() * 0.55);
                let size = HOUSE_FLOORS.length - 1;
                while (size > 0 && HOUSE_FLOORS[size] > floors + 0.4) size--;
                const kind = isBig && random() < 0.009 * density ? choose(style.landmarks) : style.houses[size];
                const [width, depth] = BUILDINGS[kind].size;
                const scale = [0.9 + random() * 0.3, 0.92 + random() * 0.2 + (size > 3 ? central * 0.1 : 0), 0.9 + random() * 0.25];
                const garden = (1 - density) * random();
                const offset = street.width / 2 + depth * scale[2] / 2 + 0.3 + garden * 3;

                walkStreet(street, Math.min(along + width * scale[0] / 2, street.length), spot);
                const x = spot.x - spot.dz * side * offset, z = spot.z + spot.dx * side * offset;
                const angle = Math.atan2(spot.dz * side, -spot.dx * side) + (random() - 0.5) * (1 - density) * 0.5;
                const isBuilt = place(kind, x, z, angle, { scale, color: choose(style.walls) });
                along += isBuilt ? width * scale[0] + 0.15 + random() * 0.5 + (1 - density) * random() * 5 : 0.9;
            }
        }
    };
    if (plaza) {
        addHouses(finishStreet([...plaza, plaza[0]].map(({ x, z }) => ({ x, y: 0, z })), 0));
        for (const [i, street] of streets.entries()) {
            addHouses(street);
            if (i % 2) yield;
        }
        yield* settle(town, plan, settlers);
    }

    // Trees in the yards behind the houses, and a lot of them in the parks
    const randomPlace = (from, to) => {
        for (let attempt = 0; attempt < 12; attempt++) {
            const x = (random() * 2 - 1) * town.radius * 1.7, z = (random() * 2 - 1) * town.radius * 1.7, outside = getOutside(x, z);
            if (outside > from && outside < to && isInSquare(x, z)) return [x, z];
        }
        return [0, 0];  // No building fits there
    };
    const addTree = (x, z) => {
        // Only a few palms grow far above the water
        const above = heightAt(x, z) + town.height - WATER_LEVEL;
        if (style.tree === 'gardenPalm' && random() > THREE.MathUtils.clamp(1.3 - above / 16, 0.25, 1)) return;
        const size = 0.75 + random() * 0.5;
        place(style.tree, x, z, random() * 6, { scale: [size, size, size], color: choose(style.treeColors) });
    };
    for (let i = 0; i < 16 + town.radius ** 2 * 0.07; i++) addTree(...randomPlace(0, 1.5));
    for (let i = 0; i < town.radius ** 2 * 0.1; i++) {
        const [x, z] = randomPlace(0, 1);
        if (isPark(x, z)) addTree(x, z);
    }
    yield;

    // 3. Small things: windmills outside, a market on the square, street lamps, cars
    if (style.windmills && random() < 0.75) {
        for (let i = 0, built = 0; i < 14 && built < (isVillage ? 1 : 3); i++) {
            if (place('windmill', ...randomPlace(1.1, 1.6), random() * 6, { color: 0xf2e6d0 })) built++;
        }
    }
    for (let i = 0; i < 10 && plaza; i++) {
        const angle = turn + (i + 0.5) / 10 * Math.PI * 2, distance = getPlazaEdge(Math.cos(angle), Math.sin(angle)) - 1.1;
        const x = Math.cos(angle) * distance, z = Math.sin(angle) * distance;
        if (random() < 0.3 || distance < PAD_RADIUS + 0.9 || isOnStreet(x, z, 0.6)) continue;
        add('stall', { x, y: 0.05, z, angle: Math.atan2(-x, -z), color: choose(BALLOON_COLORS) });
    }
    for (const street of streets) {
        if (street.isPath || town.sizeName === 'hamlet') continue;
        for (let along = 3, side = 1; along < street.length - 1; along += isVillage ? 13 : 6.5, side = -side) {
            walkStreet(street, along, spot);
            if (getOutside(spot.x, spot.z) > 1 && !spot.isBridge) continue;
            const offset = (street.width / 2 + 0.12) * side;
            add('lamp', { x: spot.x - spot.dz * offset, y: spot.y, z: spot.z + spot.dx * offset, angle: Math.atan2(spot.dz * side, -spot.dx * side) });
        }
    }
    const roads = streets.filter(({ length, isPath }) => length > 15 && !isPath);
    for (let i = 0; i < cars && roads.length; i++) {
        // More traffic on the main roads
        const street = roads[Math.floor(random() ** 1.6 * roads.length)];
        plan.cars.push({ street, along: random() * street.length, speed: 2.2 + random() * 1.6, direction: random() < 0.5 ? 1 : -1, color: choose(CAR_COLORS) });
    }

    // 4. Harbor: a pier with boats around it and a lighthouse, where there's no bridge
    for (const turned of harbor ? [0, 0.3, -0.3, 0.55, -0.55, 0.85, -0.85, 1.2, -1.2] : []) {
        const angle = harbor.angle + turned, out = [Math.cos(angle), Math.sin(angle)];
        let shore = 12;
        while (shore < town.radius * 1.3 && heightAt(out[0] * shore, out[1] * shore) > water + 1) shore += 0.5;
        const x = out[0] * shore, z = out[1] * shore;
        const isFree = shore < town.radius * 1.3 && !bridges.some(({ points }) => points.some(point => Math.hypot(point.x - x, point.z - z) < 13));
        if (!isFree || heightAt(x + out[0] * 7, z + out[1] * 7) > water - 0.5) continue;

        const facing = Math.atan2(out[0], out[1]);
        const isRiver = heightAt(x + out[0] * 26, z + out[1] * 26) > water;
        add('pier', { x, y: water + 0.95, z, angle: facing, scale: [1, 1, isRiver ? 0.55 : 1] });
        for (let i = 0; i < (isVillage ? 3 : 8); i++) {
            const distance = (isRiver ? 4 : 7) + random() * (isRiver ? 6 : 16), sideways = (i % 2 ? 1 : -1) * (2.6 + random() * 9);
            const boatX = x + out[0] * distance - out[1] * sideways, boatZ = z + out[1] * distance + out[0] * sideways;
            if (heightAt(boatX, boatZ) < water - 1) plan.boats.push({ x: boatX, y: water + 0.1, z: boatZ, angle: facing + (random() - 0.5) * 1.6, phase: random() * 6, color: choose(CAR_COLORS) });
        }
        if (!isRiver) [6, -6, 9, -9].some(side => place('lighthouse', x - out[0] * 2.5 - out[1] * side, z - out[1] * 2.5 + out[0] * side, facing, { color: 0xf5f1e8 }));
        break;
    }
    yield;

    // 5. Farms outside of the town, with fields around them
    Object.assign(plan, createMap(town));
    yield* drawMap(town, plan);
    if (town.region === PLAINS) {
        const count = plan.buildings.length;
        const buildFarm = (worldX, worldZ) => {
            const x = worldX - town.x, z = worldZ - town.z, angle = random() * Math.PI * 2;
            const at = (right, front) => [x + Math.cos(angle) * right + Math.sin(angle) * front, z - Math.sin(angle) * right + Math.cos(angle) * front];
            place('barn', ...at(-2.6, -1), angle, { color: choose([0xb0402f, 0xa63a2e, 0x8f4a35, 0xd9cdb8]) });
            place('cottage1', ...at(3.2, 0.5), angle + (random() - 0.5) * 0.5, { color: choose(style.walls), scale: [1.1, 1, 1.1] });
            if (random() < 0.65) place('silo', ...at(-5.6, -1.6), 0);
            for (let i = 0; i < 4; i++) {
                const size = 0.8 + random() * 0.6;
                place(style.tree, ...at((random() - 0.5) * 15, (random() < 0.5 ? -1 : 1) * (4 + random() * 3)), random() * 6, { scale: [size, size, size], color: choose(style.treeColors) });
            }
        };
        // Every town only has fields in its own square
        const isFree = (worldX, worldZ) => getMapValue(town, plan, worldX, worldZ) === 0 && getTownAt(worldX, worldZ) === town;
        yield* plantFields(town, random, isFree, buildFarm, farms);
        for (const farm of plan.buildings.slice(count)) markOnMap(town, plan, farm.x, farm.z, farm.radius);
    }

    // Hot air balloons drift around over some towns
    for (let i = 0; i < 3; i++) {
        if (random() < style.balloons) {
            town.balloons.push({ angle: turn + 2 + i * 2.1, distance: town.radius * 0.8 + 6 + random() * 10, height: 24 + random() * 9, phase: random() * 6, color: choose(BALLOON_COLORS) });
        }
    }
    town.plan = plan;
}

//===============================================
// Map of a town: 0 = nothing, 1 = something is close, 2 = a building or street
//===============================================
const MAP_CELL = 2;

function createMap(town) {
    const size = Math.ceil((town.radius + FARM_WIDTH + 20) * 2 / MAP_CELL);
    return { map: new Uint8Array(size * size), size };
}

function markOnMap(town, { map, size }, x, z, radius) {
    const reach = town.radius + FARM_WIDTH + 20, outside = radius + FARM_GAP;
    for (let row = Math.floor((z - outside + reach) / MAP_CELL); row <= (z + outside + reach) / MAP_CELL; row++) {
        for (let column = Math.floor((x - outside + reach) / MAP_CELL); column <= (x + outside + reach) / MAP_CELL; column++) {
            if (row < 0 || column < 0 || row >= size || column >= size) continue;
            const i = row * size + column;
            if (map[i] === 2) continue;
            const distance = Math.hypot((column + 0.5) * MAP_CELL - reach - x, (row + 0.5) * MAP_CELL - reach - z);
            if (distance < radius + 1.4) map[i] = 2;
            else if (distance < outside) map[i] = 1;
        }
    }
}

// Has pauses (yield), so it can be spread over a few frames
function* drawMap(town, plan) {
    for (const [i, { x, z, radius }] of plan.buildings.entries()) {
        markOnMap(town, plan, x, z, radius);
        if (i % 150 === 149) yield;
    }
    yield;
    let marked = 0, last = null;
    for (const { points, width } of plan.streets) {
        for (const point of points) {
            // The points of paths are very close to each other
            if (last && point !== points[points.length - 1] && Math.hypot(point.x - last.x, point.z - last.z) < 0.7) continue;
            markOnMap(town, plan, point.x, point.z, width / 2);
            last = point;
            if (++marked % 250 === 0) yield;
        }
    }
    yield;
}

function getMapValue(town, { map, size }, worldX, worldZ) {
    const reach = town.radius + FARM_WIDTH + 20;
    const column = Math.floor((worldX - town.x + reach) / MAP_CELL), row = Math.floor((worldZ - town.z + reach) / MAP_CELL);
    return row < 0 || column < 0 || row >= size || column >= size ? 0 : map[row * size + column];
}

// Is this point (in the world) on a street, in a building, or in the middle of the town?
export function isBuiltUp(town, worldX, worldZ) {
    if (!town.plan) return false;
    return town.plan.getOutside(worldX - town.x, worldZ - town.z) < 0.85 || getMapValue(town, town.plan, worldX, worldZ) === 2;
}

//===============================================
// Building it
//===============================================
const activeTowns = new Set();
const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color(), euler = new THREE.Euler(0, 0, 0, 'YXZ');

function setInstance(mesh, i, x, y, z, angle, size, tilt = 0) {
    if (tilt) rotation.setFromEuler(euler.set(tilt, angle, 0));
    else rotation.setFromAxisAngle(up, angle);
    mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), rotation, scale.fromArray(size)));
}

function createInstances(group, kind, list, material) {
    const { solid, panes } = BUILDINGS[kind];
    const mesh = new THREE.InstancedMesh(solid, material, list.length);
    list.forEach((item, i) => {
        setInstance(mesh, i, item.x, item.y, item.z, item.angle || 0, item.scale || [1, 1, 1], item.tilt);
        mesh.setColorAt(i, tint.set(item.color));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    if (panes) {
        const windows = new THREE.InstancedMesh(panes, windowMaterial, list.length);
        windows.instanceMatrix = mesh.instanceMatrix;  // The same places
        group.add(windows);
        mesh.userData.windows = windows;
    }
    return mesh;
}

// Flat strips on the ground and the square. Dirt paths aren't equally wide everywhere
function createStreets(plan, { street: paved, path: dirt }) {
    const positions = [], colors = [];
    const quad = (color, ...corners) => {
        tint.set(color);
        for (const i of [0, 1, 2, 0, 2, 3]) {
            positions.push(...corners[i]);
            colors.push(tint.r, tint.g, tint.b);
        }
    };
    // From the smallest paths to the biggest roads, so the bigger ones are on top
    const LIFT = { path: 0.07, dirt: 0.085, paved: 0.1 };
    for (const { points, width, isDirt, isPath } of plan.streets) {
        const lift = isPath ? LIFT.path : isDirt ? LIFT.dirt : LIFT.paved;
        const edges = points.map((point, i) => {
            const before = points[i - 1] || point;
            const after = points[i + 1] || point;
            const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
            const half = width / 2 * (isDirt && !point.isBridge ? 1 + noise2D(point.x * 0.35, point.z * 0.35) * 0.3 : 1);
            const x = -(after.z - before.z) / length * half, z = (after.x - before.x) / length * half;
            return [[point.x + x, point.y + lift, point.z + z], [point.x - x, point.y + lift, point.z - z]];
        });
        for (let i = 1; i < edges.length; i++) quad(isDirt ? dirt : paved, edges[i - 1][0], edges[i][0], edges[i][1], edges[i - 1][1]);
    }
    const { plaza } = plan;
    if (plaza) {
        const inner = ({ x, z }) => { const scale = (PAD_RADIUS - 0.2) / Math.hypot(x, z); return [x * scale, LIFT.paved, z * scale]; };
        const outer = ({ x, y, z }) => [x, y + LIFT.paved, z];
        plaza.forEach((a, i) => {
            const b = plaza[(i + 1) % plaza.length];
            quad(paved, inner(a), inner(b), outer(b), outer(a));
        });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(positions.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    const mesh = new THREE.Mesh(geometry, roadMaterial);
    mesh.receiveShadow = true;
    mesh.name = 'streets';
    return mesh;
}

export function buildTown(town) {
    const { plan } = town;
    const style = STYLES[town.region], material = townMaterial(town.region);
    const group = new THREE.Group();
    group.name = 'town';
    group.add(createStreets(plan, style));
    for (const [kind, list] of plan.byKind) createInstances(group, kind, list, material);

    const pad = new THREE.Mesh(padGeometry, material);
    pad.receiveShadow = true;
    pad.position.y = 0.05;
    group.add(pad);

    const moving = { town, group, blades: [], cars: null, boats: null, balloons: null };
    for (const mill of plan.byKind.get('windmill') || []) {
        const blades = new THREE.Mesh(bladesGeometry, material);
        blades.castShadow = true;
        blades.position.set(mill.x + Math.sin(mill.angle) * 1.35, mill.y + 5, mill.z + Math.cos(mill.angle) * 1.35);
        blades.rotation.y = mill.angle;
        group.add(blades);
        moving.blades.push(blades);
    }
    const startingPlace = item => ({ y: 0, ...item, x: item.x || 0, z: item.z || 0 });
    if (plan.cars.length) moving.cars = createInstances(group, 'car', plan.cars.map(startingPlace), material);
    if (plan.boats.length) moving.boats = createInstances(group, 'boat', plan.boats, material);
    if (town.balloons.length) moving.balloons = createInstances(group, 'balloon', town.balloons.map(startingPlace), material);
    for (const mesh of [moving.cars, moving.boats, moving.balloons]) {
        if (!mesh) continue;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        // They move, so check the whole town and not the places they started in
        for (const part of [mesh, mesh.userData.windows]) if (part) part.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 10, 0), town.blend + 40);
    }
    group.userData.moving = moving;
    activeTowns.add(moving);
    moveThings(moving, 0);
    return group;
}

// Free the memory of a town. The buildings themselves are shared, so those stay
export function removeTown(group) {
    activeTowns.delete(group.userData.moving);
    for (const child of group.children) {
        if (child.isInstancedMesh) child.dispose();
        else if (child.name === 'streets') child.geometry.dispose();
    }
}

//===============================================
// Things that move
//===============================================
let time = 0;

function balloonPosition({ angle, distance, height, phase }, target) {
    const t = time + phase;
    return target.set(Math.cos(angle) * distance + Math.sin(t * 0.13) * 3, height + Math.sin(t * 0.5) * 0.8, Math.sin(angle) * distance + Math.cos(t * 0.11) * 3);
}

const carSpot = {};

function moveThings({ town, blades, cars, boats, balloons }, deltaTime) {
    const { plan } = town;
    for (const blade of blades) blade.rotation.z = time * 0.7;
    if (cars) {
        plan.cars.forEach((car, i) => {
            const { street } = car;
            car.along += car.speed * car.direction * deltaTime;
            if (car.along < 0.5 || car.along > street.length - 0.5) {
                car.along = THREE.MathUtils.clamp(car.along, 0.5, street.length - 0.5);
                car.direction = -car.direction;  // Turn around at the end
            }
            walkStreet(street, car.along, carSpot);
            const lane = street.width * 0.23 * car.direction;
            const angle = Math.atan2(carSpot.dx * car.direction, carSpot.dz * car.direction);
            setInstance(cars, i, carSpot.x - carSpot.dz * lane, carSpot.y + 0.1, carSpot.z + carSpot.dx * lane, angle, [1, 1, 1]);
        });
        cars.instanceMatrix.needsUpdate = true;
    }
    if (boats) {
        plan.boats.forEach((boat, i) => {
            euler.set(Math.sin(time * 0.9 + boat.phase) * 0.06, boat.angle, Math.sin(time * 1.2 + boat.phase) * 0.08);
            position.set(boat.x, boat.y + Math.sin(time * 1.1 + boat.phase) * 0.18, boat.z);
            boats.setMatrixAt(i, matrix.compose(position, rotation.setFromEuler(euler), scale.set(1, 1, 1)));
        });
        boats.instanceMatrix.needsUpdate = true;
    }
    if (balloons) {
        town.balloons.forEach((balloon, i) => {
            balloonPosition(balloon, position);
            balloons.setMatrixAt(i, matrix.compose(position, rotation.identity(), scale.set(1, 1, 1)));
        });
        balloons.instanceMatrix.needsUpdate = true;
    }
}

export function updateTowns(noiseOffset, deltaTime) {
    time += deltaTime;
    for (const moving of activeTowns) {
        if (Math.hypot(moving.town.x - noiseOffset.x, moving.town.z - noiseOffset.z) < TRAFFIC_DISTANCE) moveThings(moving, deltaTime);
    }
}

//===============================================
// Collisions
//===============================================
const point = new THREE.Vector3(), balloonCenter = new THREE.Vector3();
const TREES = new Set(Object.values(STYLES).map(style => style.tree));

// Is this point inside a building or balloon? Trees are too soft to count
export function hitsBuilding(x, y, z) {
    const town = getTownAt(x, z);
    if (!town?.plan) return false;
    point.set(x - town.x, y - town.height, z - town.z);
    for (const balloon of town.balloons) {
        if (point.distanceTo(balloonPosition(balloon, balloonCenter)) < 2.8) return true;
    }
    const { nearby, bridges } = town.plan;
    if (nearby.some(point.x, point.z, building => point.y < building.top && !TREES.has(building.kind)
        && Math.hypot(building.x - point.x, building.z - point.z) < building.radius)) return true;
    return isAtBridge(bridges, 0.3, (low, high) => point.y < high + 0.6 && point.y > low - 0.6);
}

// check: gets the lowest and the highest end of the piece of the bridge that the point is over or under
function isAtBridge(bridges, reach, check) {
    return bridges.some(({ middle, points, width }) => Math.hypot(middle.x - point.x, middle.z - point.z) < 30 && points.some((b, i) => {
        const a = points[i - 1];
        return a && check(Math.min(a.y, b.y), Math.max(a.y, b.y)) && distanceToLine(a, b, point.x, point.z) < width / 2 + reach;
    }));
}

// Something special that the plane is flying past, or null
export function findSight(x, y, z) {
    const town = getTownAt(x, z);
    if (!town?.plan) return null;
    point.set(x - town.x, y - town.height, z - town.z);
    if (isAtBridge(town.plan.bridges, 0, low => point.y < low - 0.6)) return 'bridge';
    if (town.balloons.some(balloon => point.distanceTo(balloonPosition(balloon, balloonCenter)) < 13)) return 'balloon';
    if (town.plan.byKind.get('lighthouse')?.some(tower => Math.hypot(tower.x - point.x, tower.z - point.z) < 17 && point.y < tower.y + 24)) return 'lighthouse';
    return null;
}
