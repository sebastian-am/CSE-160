import * as THREE from 'three';
import { createWater, waterTime } from './water.js';
import { setupTowns, flattenForTown, getTownAt, planTown, isBuiltUp, buildTown, removeTown } from './towns.js';
import { FARM_WIDTH, FIELD_SHADER, CROP_COLORS, fieldTexture, getFieldAt, showFields } from './farmland.js';
import { STYLES } from './buildings.js';
import { addMapTile, removeMapTile, TILE_SIZE, UNITS_PER_PIXEL, DEEP, WATER, SAND as SAND_KIND, SNOW as SNOW_KIND, ROCK, GRASS as GRASS_KIND, ICE as ICE_KIND, FIELD, TREE, STREET, HOUSE } from './map.js';
import { createScenery, createSpots, SPOT_SIZE } from './scenery.js';
import {
    createWorld, calculateNaturalHeight, createWeights, sharpenWeights, getSnow, getMesaHeight, mixNumber, mixColor, noise2D, REGIONS,
    MOUNTAINS, PLAINS, DESERT, AUTUMN, FROZEN, ISLANDS, WATER_LEVEL
} from './regions.js';

// Chunk system configuration
const CHUNK_SIZE = 200;  // Size of each terrain chunk
const CHUNK_RESOLUTION = 50;  // Resolution of each chunk (50x50 segments)
// Note: PlaneGeometry creates vertices from -size/2 to +size/2, so chunks align at edges
const CORNER_JITTER = 0.22;  // How far corners move off the grid, so the triangles don't line up in rows (below 0.25)
const CHUNKS_LOADED = 7;  // Number of chunks in each direction (7x7 grid), far enough that the fog hides new ones
const BUILD_TIME = 1.2;  // Milliseconds per frame for building new chunks
export const FLIGHT_SPEED = 7.5;  // World units per second at 1x speed

// Chunk storage
const terrainChunks = new Map();  // Map of "x,z" -> chunk mesh
let pendingChunks = [];  // Chunks waiting to be built
let currentJob = null;  // The chunk that's being built, a few steps per frame so crossing a border doesn't stall
let chunkGroup = null;  // Group to hold all chunks
let currentChunkX = 0;
let currentChunkZ = 0;


// Terrain color configuration. The colors and heights that differ by region are in regions.js
export const TERRAIN_CONFIG = {
    WATER_LEVEL,
    BORDER_WOBBLE: 7,      // How far the grass and snow lines wander up and down
    // How flat the ground has to be to hold each cover (1 = flat, 0 = vertical).
    // Anything steeper is bare rock
    BEACH_FLATNESS: 0.4,
    GRASS_FLATNESS: 0.55,
    SNOW_FLATNESS: 0.5,
    SHADE_VARIATION: 0.07, // How much lighter or darker single triangles can be
    COLORS: {
        SNOW: new THREE.Color(0xf3f7ff),
        ICE: new THREE.Color(0xa8d5e8)
    }
};

// A corner of the terrain is an array of numbers, so it can be blended with another corner:
// position, normal, and how strongly the ground there is ice, sand, snow, and grass. A cover is
// there where its number is above 0, and where none is it's rock. FARM says where fields can be, and
// MESA how high up a desert mesa it is
const X = 0, Y = 1, Z = 2, NORMAL_X = 3, NORMAL_Y = 4, NORMAL_Z = 5, ICE = 6, SAND = 7, SNOW = 8, GRASS = 9, FARM = 10, MESA = 11, CORNER_SIZE = 12;
const COVERS = [ICE, SAND, SNOW, GRASS];  // In order of priority

// weights are how much of each region there is, and get a sharper border. tints are for the colors,
// which change a bit more slowly than what grows there
function setCovers(corner, weights, tints, worldX, worldZ) {
    const { BEACH_FLATNESS, GRASS_FLATNESS, SNOW_FLATNESS, BORDER_WOBBLE } = TERRAIN_CONFIG;
    const height = corner[Y];
    const flatness = corner[NORMAL_Y];
    const wobbledHeight = height + noise2D(worldX * 0.02, worldZ * 0.02) * BORDER_WOBBLE;

    // farmland.js chooses the fields. This only says where to look for them
    const town = weights[PLAINS] > 0.3 ? getTownAt(worldX, worldZ) : null;
    corner[FARM] = town && Math.hypot(worldX - town.x, worldZ - town.z) < town.radius + FARM_WIDTH * 1.1 ? 1 : 0;
    corner[MESA] = weights[DESERT] > 0.05 ? getMesaHeight(worldX, worldZ) : 0;
    corner[ICE] = Math.min(WATER_LEVEL + 1.5 - height, weights[FROZEN] * 2 - 1.4);
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += tints[i] = weights[i] ** 2;
    sharpenWeights(weights, worldX, worldZ);
    for (let i = 0; i < weights.length; i++) tints[i] = (tints[i] / sum + weights[i]) / 2;

    // Beaches start a bit under water, so the waves never uncover another color. Deserts are all sand
    const beach = THREE.MathUtils.clamp((flatness - BEACH_FLATNESS) / 0.4, 0, 1);
    corner[SAND] = Math.max(WATER_LEVEL - 1 + beach * (mixNumber(weights, 'beach') + 1) - height, (weights[DESERT] - 0.5) * 20);
    corner[SNOW] = Math.min(getSnow(weights, wobbledHeight), (flatness - SNOW_FLATNESS) / 0.15);
    corner[GRASS] = Math.min((mixNumber(weights, 'grass', true) - wobbledHeight) / 10, (flatness - GRASS_FLATNESS) / 0.15);
}

// Cut a flat polygon in two along the line where a cover starts
function splitPolygon(polygon, cover) {
    const inside = [], outside = [];
    for (let i = 0; i < polygon.length; i++) {
        const corner = polygon[i], next = polygon[(i + 1) % polygon.length];
        const isInside = corner[cover] > 0;
        (isInside ? inside : outside).push(corner);

        if (isInside !== next[cover] > 0) {
            const t = corner[cover] / (corner[cover] - next[cover]);
            const cut = new Array(CORNER_SIZE);
            for (let j = 0; j < CORNER_SIZE; j++) cut[j] = corner[j] + (next[j] - corner[j]) * t;
            inside.push(cut);
            outside.push(cut);
        }
    }
    return [inside, outside];
}

// Collects the triangles of a chunk. One buffer is reused for all chunks. Cutting a triangle
// for all four covers makes at most 9 out of it
const MAX_VALUES = CHUNK_RESOLUTION * CHUNK_RESOLUTION * 2 * 9 * 9;
const builder = {
    positions: new Float32Array(MAX_VALUES),
    normals: new Float32Array(MAX_VALUES),
    colors: new Float32Array(MAX_VALUES),
    patterns: new Float32Array(MAX_VALUES / 3),
    size: 0
};

// Fields and desert cliffs are drawn by the shader. It gets one number for both: above 0 there are
// fields, and below 0 it's the height on a mesa
function addPolygon(polygon, color, shade, cover) {
    const { positions, normals, colors, patterns } = builder;
    for (let i = 1; i < polygon.length - 1; i++) {
        for (const corner of [polygon[0], polygon[i], polygon[i + 1]]) {
            const n = builder.size;
            positions[n] = corner[X];
            positions[n + 1] = corner[Y];
            positions[n + 2] = corner[Z];
            normals[n] = corner[NORMAL_X];
            normals[n + 1] = corner[NORMAL_Y];
            normals[n + 2] = corner[NORMAL_Z];
            colors[n] = color.r * shade;
            colors[n + 1] = color.g * shade;
            colors[n + 2] = color.b * shade;
            patterns[n / 3] = cover === GRASS ? Math.max(corner[FARM], 0) : cover === SAND ? -corner[MESA] : 0;
            builder.size += 3;
        }
    }
}

// Random number from 0 to 1 that is always the same for the same spot
function randomAt(x, z) {
    const random = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return random - Math.floor(random);
}

// Add a triangle to the chunk in solid colors. Where two covers meet it is cut along the
// border, so the border is a clean line instead of following the zigzag of the triangles
const blendedColor = new THREE.Color(), otherColor = new THREE.Color();
const colorGetters = Object.fromEntries(['sand', 'grass', 'highGrass', 'rock', 'steepRock'].map(name => [name, region => region.colors[name]]));

function getCoverColor(cover, weights, height, flatness) {
    const { COLORS } = TERRAIN_CONFIG;
    if (cover === ICE) return COLORS.ICE;
    if (cover === SNOW) return COLORS.SNOW;
    if (cover === SAND) return mixColor(weights, colorGetters.sand, blendedColor);
    if (cover === GRASS) {
        const top = Math.min(mixNumber(weights, 'grass'), 6);
        mixColor(weights, colorGetters.highGrass, blendedColor);
        return blendedColor.lerp(mixColor(weights, colorGetters.grass, otherColor), THREE.MathUtils.clamp((top - height) / 25, 0, 1));
    }
    mixColor(weights, colorGetters.steepRock, blendedColor);  // Nothing grows here
    return blendedColor.lerp(mixColor(weights, colorGetters.rock, otherColor), THREE.MathUtils.clamp((flatness - 0.35) / 0.25, 0, 1));
}

function addTerrainTriangle(a, b, c, weights, chunkCenterX, chunkCenterZ) {
    const { SHADE_VARIATION } = TERRAIN_CONFIG;
    const centerX = chunkCenterX + (a[X] + b[X] + c[X]) / 3;
    const centerZ = chunkCenterZ + (a[Z] + b[Z] + c[Z]) / 3;
    const height = (a[Y] + b[Y] + c[Y]) / 3;
    const flatness = (a[NORMAL_Y] + b[NORMAL_Y] + c[NORMAL_Y]) / 3;
    const shade = 1 + (randomAt(centerX, centerZ) * 2 - 1) * SHADE_VARIATION;

    let rest = [a, b, c];
    for (const cover of COVERS) {
        if (a[cover] <= 0 && b[cover] <= 0 && c[cover] <= 0) continue;
        const [covered, uncovered] = splitPolygon(rest, cover);
        if (covered.length) {
            addPolygon(covered, getCoverColor(cover, weights, height, flatness), shade, cover);
        }
        rest = uncovered;
        if (!rest.length) return;
    }
    addPolygon(rest, getCoverColor(null, weights, height, flatness), shade);
}

// Height of the surface the plane can hit: the ground, or the water where the ground is below it
// x and z should be absolute world coordinates for seamless chunk alignment
export function calculateTerrainHeight(x, z, worldOffset) {
    // Use absolute world coordinates directly (worldOffset should be {x:0, z:0} when called with world coords)
    const groundHeight = calculateGroundHeight(x + (worldOffset.x || 0), z + (worldOffset.z || 0));
    return Math.max(groundHeight, TERRAIN_CONFIG.WATER_LEVEL);
}

// Height of the ground, lake beds and the flat spots for towns included
function calculateGroundHeight(worldX, worldZ, weights) {
    return flattenForTown(worldX, worldZ, calculateNaturalHeight(worldX, worldZ, weights));
}

// Get maximum terrain height around a position (for spawn height calculation)
// Uses max instead of average to ensure we spawn above any nearby peaks
export function getMaxTerrainHeight(x, z, sampleRadius = 100, sampleCount = 100) {
    let maxHeight = -Infinity;
    
    // Sample in a dense grid pattern around the position
    const step = (sampleRadius * 2) / Math.sqrt(sampleCount);
    const start = -sampleRadius;
    
    for (let offsetX = start; offsetX <= sampleRadius; offsetX += step) {
        for (let offsetZ = start; offsetZ <= sampleRadius; offsetZ += step) {
            const sampleX = x + offsetX;
            const sampleZ = z + offsetZ;
            const height = calculateTerrainHeight(sampleX, sampleZ, { x: 0, z: 0 });
            maxHeight = Math.max(maxHeight, height);
        }
    }
    
    return maxHeight;
}

// Find a safe spawn location with relatively flat terrain
export function findSafeSpawnLocation(centerX = 0, centerZ = 0, searchRadius = 200, stepSize = 20) {
    let bestX = centerX;
    let bestZ = centerZ;
    let minMaxHeight = Infinity;
    
    // Search in a grid pattern for the flattest area
    for (let x = centerX - searchRadius; x <= centerX + searchRadius; x += stepSize) {
        for (let z = centerZ - searchRadius; z <= centerZ + searchRadius; z += stepSize) {
            // Check max height in a small area around this point
            const localMaxHeight = getMaxTerrainHeight(x, z, 30, 25);
            
            // Prefer lower, flatter areas
            if (localMaxHeight < minMaxHeight) {
                minMaxHeight = localMaxHeight;
                bestX = x;
                bestZ = z;
            }
        }
    }
    
    return { x: bestX, z: bestZ, height: minMaxHeight };
}

// Get average terrain height around a position (for spawn height calculation)
export function getAverageTerrainHeight(x, z, sampleRadius = 10, sampleCount = 9) {
    let totalHeight = 0;
    let count = 0;
    
    // Sample in a grid pattern around the position
    const step = (sampleRadius * 2) / Math.sqrt(sampleCount);
    const start = -sampleRadius;
    
    for (let offsetX = start; offsetX <= sampleRadius; offsetX += step) {
        for (let offsetZ = start; offsetZ <= sampleRadius; offsetZ += step) {
            const sampleX = x + offsetX;
            const sampleZ = z + offsetZ;
            totalHeight += calculateTerrainHeight(sampleX, sampleZ, { x: 0, z: 0 });
            count++;
        }
    }
    
    return totalHeight / count;
}

// Make a new world to fly in
function startWorld() {
    createWorld();
    setupTowns(calculateNaturalHeight, calculateGroundHeight);
}
startWorld();

//===============================================
// Material
//===============================================
// One material for all chunks. The shader adds what depends on the exact position: lakes get darker
// with depth, in steps that follow the shore, foam laps up and down the beach, fields have rows,
// and desert rock has layers
const terrainMaterial = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.0, flatShading: true, vertexColors: true });
const DEPTH_STEP = 2.5;  // Height between two contour lines under water
const worldOffset = { value: new THREE.Vector3() };  // Position of the plane, to get from the scene to the world

terrainMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.waterTime = waterTime;
    shader.uniforms.worldOffset = worldOffset;
    shader.uniforms.fieldTexture = { value: fieldTexture };
    shader.uniforms.cliffColor = { value: REGIONS[DESERT].colors.rock };
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float pattern;\nuniform vec3 worldOffset;\nvarying vec3 groundPosition;\nvarying float groundPattern;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ngroundPosition = (modelMatrix * vec4(position, 1.0)).xyz + worldOffset;\ngroundPattern = pattern;');
    shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
            varying vec3 groundPosition;
            varying float groundPattern;
            uniform float waterTime;
            uniform vec3 cliffColor;
            ${FIELD_SHADER}
        `)
        .replace('#include <color_fragment>', `#include <color_fragment>
            if (groundPattern > 0.001) diffuseColor.rgb = drawField(diffuseColor.rgb, groundPosition.xz);
            // Cliffs are bare rock between the steps of a mesa. By height, so the border is a clean line
            float mesa = -groundPattern;
            vec3 slope = normalize(cross(dFdx(groundPosition), dFdy(groundPosition)));
            if (abs(slope.y) < 0.87 && (mesa > 1.5 && mesa < 21.0 || mesa > 25.0 && mesa < 36.5)) {
                diffuseColor.rgb = cliffColor * (0.94 + 0.12 * fract(diffuseColor.g * 91.7));
                float layer = floor((groundPosition.y + sin(groundPosition.x * 0.06) * 0.7 + sin(groundPosition.z * 0.05) * 0.7) / 2.3);
                float kind = fract(sin(layer * 12.9898) * 43758.5453);
                diffuseColor.rgb *= mix(vec3(0.78, 0.68, 0.66), vec3(1.3, 1.22, 1.1), kind);
            }

            float depth = ${WATER_LEVEL.toFixed(1)} - groundPosition.y;
            vec2 along = groundPosition.xz * 0.0314159;
            float lap = 0.5 + 0.28 * sin(waterTime * 1.1 + along.x * 5.0 + sin(along.y * 4.0) * 2.0) + 0.14 * sin(along.x * 13.0 + along.y * 17.0);
            if (depth > 0.0) {
                float dark = floor(clamp(depth / 9.0, 0.0, 1.0) * 5.0 + 0.5) / 5.0;
                diffuseColor.rgb = mix(vec3(0.42, 0.62, 0.52), vec3(0.01, 0.07, 0.16), sqrt(dark));
            }
            if (depth > -lap && depth < 0.7) diffuseColor.rgb = vec3(0.92, 0.97, 1.0);
        `)
        // The alpha says what's terrain, for the topographic look: 1.03 on land, and more on lines of equal depth under water
        // (the water covers some of that), because topographic.js only knows the surface
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>
            float bedLevel = depth / ${DEPTH_STEP.toFixed(1)};
            float bedLine = depth > 1.0 ? 1.0 - smoothstep(0.4, 1.3, abs(fract(bedLevel + 0.5) - 0.5) / max(fwidth(bedLevel), 0.0001)) : 0.0;
            gl_FragColor.a = depth > 0.0 ? 1.0 + 0.22 * bedLine : 1.03;
        `);
};

//===============================================
// Plants
//===============================================
// How wooded an area is, from 0 (meadow) to 1 (forest)
function forestDensity(worldX, worldZ) {
    const forest = noise2D(worldX * 0.011 + 300, worldZ * 0.011 - 700) + noise2D(worldX * 0.04, worldZ * 0.04) * 0.35;
    return THREE.MathUtils.smoothstep(forest, -0.05, 0.55);
}

// The heights where each plant feels at home, above the water. It gets rarer and smaller over the `fade`
// after that, until it's too high up for it. Palms stay near the water, pines climb the highest
const ZONES = {
    palm: { to: 4, fade: 7 },
    poplar: { to: 13, fade: 10 },
    round: { to: 20, fade: 14 },
    cactus: { to: 26, fade: 8 },
    birch: { to: 26, fade: 12 },
    autumn: { to: 22, fade: 16 },
    snowyPine: { to: 20, fade: 22 },
    pine: { to: 27, fade: 18 },
    bush: { to: 40, fade: 14 }
};

// 1 in its zone, 0 where it's too high up
function getGrowth(kind, above) {
    const zone = ZONES[kind];
    return zone ? THREE.MathUtils.clamp((zone.to + zone.fade - above) / zone.fade, 0, 1) : 1;
}

// What grows in each region. Gets how wooded the area is, the height above the water, a random number,
// and what the ground is. Returns how likely something grows on a triangle, and what it is
const NOTHING = [0, null];
const PLANTS = {
    [MOUNTAINS]: (forest, above, pick, ground) => ground !== GRASS ? NOTHING
        : [0.015 + forest * 0.3, above + (pick - 0.5) * 22 > 21 ? 'pine' : 'round'],
    [PLAINS]: (forest, above, pick, ground) => ground !== GRASS ? NOTHING
        : [0.006 + forest * forest * 0.24, pick < 0.55 ? 'round' : pick < 0.8 ? 'poplar' : 'bush'],
    [DESERT]: (forest, above, pick, ground) => ground === GRASS ? [0.03, 'bush'] : ground !== SAND ? NOTHING
        : above < 9 ? [0.24, pick < 0.7 ? 'palm' : 'bush'] : [0.012 + forest * 0.02, pick < 0.6 ? 'cactus' : pick < 0.8 ? 'bush' : 'redRock'],
    [AUTUMN]: (forest, above, pick, ground) => ground !== GRASS ? NOTHING
        : [0.05 + forest * 0.36, above + pick * 24 > 46 ? 'pine' : pick < 0.8 ? 'autumn' : 'birch'],
    [FROZEN]: (forest, above, pick, ground) => ground === ICE ? [0.004, 'ice'] : ground === GRASS ? [0.02 + forest * 0.15, 'pine'] : ground !== SNOW ? NOTHING
        : [0.008 + forest * 0.2, pick < 0.94 ? 'snowyPine' : 'ice'],
    [ISLANDS]: (forest, above, pick, ground) => ground === SAND ? [0.06 + forest * 0.18, 'palm'] : ground !== GRASS ? NOTHING
        : [0.05 + forest * 0.2, above + pick * 8 < 11 ? 'palm' : pick < 0.75 ? 'round' : 'bush']
};

const field = {};

// Pick a random spot on a triangle and see if something grows there. The spot is exactly on the
// triangle, so nothing floats or sinks into the ground
function plant(a, b, c, forest, weights, spots, chunkCenterX, chunkCenterZ, town) {
    const random = randomAt(chunkCenterX + a[X] + b[X] * 3, chunkCenterZ + a[Z] + c[Z] * 3);
    if (random > 0.42 && random < 0.992) return;  // Nothing is ever that likely

    let u = randomAt(a[Z] + chunkCenterZ, b[X] + chunkCenterX), v = randomAt(c[X] + chunkCenterX, b[Z] + chunkCenterZ);
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const at = part => a[part] + (b[part] - a[part]) * u + (c[part] - a[part]) * v;

    const x = at(X), y = at(Y), z = at(Z);
    if (y < WATER_LEVEL + 0.9) return;
    if (town && isBuiltUp(town, chunkCenterX + x, chunkCenterZ + z)) return;

    // Which region this spot belongs to. Mixed near the borders
    let choice = (u * 31.7 + v * 17.3) % 1, region = 0;
    while (region < weights.length - 1 && choice >= weights[region]) choice -= weights[region++];

    if (at(FARM) > 0) {
        const { crop, edge } = getFieldAt(chunkCenterX + x, chunkCenterZ + z, field);
        if (crop) {
            // Hay on some fields, and hedges and trees along the paths
            if (edge < 0.9) {
                if (random < 0.14) spots[v < 0.7 ? 'bush' : v < 0.85 ? 'poplar' : 'round'].push(x, y - 0.12, z, u, 1);
            } else if (edge > 2.5 && random < 0.03 && (crop === 'wheat' || crop === 'pasture')) {
                spots.hay.push(x, y, z, u, 1);
            }
            return;
        }
    }
    if (random >= 0.992) {
        if (random < 0.9955 || at(ICE) <= 0) spots[region === DESERT ? 'redRock' : 'rock'].push(x, y, z, u, 1);
        return;
    }
    const ground = COVERS.find(cover => at(cover) > 0.05);
    const above = y - WATER_LEVEL;
    const [chance, kind] = PLANTS[region](forest, above, v, ground);
    const growth = getGrowth(kind, above);
    if (random < chance * growth) spots[kind].push(x, y - 0.12, z, u, 0.55 + 0.45 * growth);
}

//===============================================
// Chunks
//===============================================
const KINDS = { [ICE]: ICE_KIND, [SAND]: SAND_KIND, [SNOW]: SNOW_KIND, [GRASS]: GRASS_KIND };
const getWaterColor = region => region.water;
// Colors of the trees on the map. The other plants are too small for it
const FOREST_TREES = 22; // This many around a pixel make it a forest
const MAP_TREES = { pine: 0x3d6b45, snowyPine: 0x8fb0b5, round: 0x5a8c3f, autumn: 0xcf6a2e, birch: 0x9bb04a, poplar: 0x6d9a45, palm: 0x4f9a4c };

// A small picture of the chunk for the map: the ground, trees, fields, and everything in the towns
function drawOnMap(chunkX, chunkZ, corners, spots, towns) {
    const kinds = new Uint8Array(TILE_SIZE ** 2), colors = new Uint32Array(TILE_SIZE ** 2), shades = new Int8Array(TILE_SIZE ** 2), heights = new Float32Array(TILE_SIZE ** 2);
    const centerX = chunkX * CHUNK_SIZE, centerZ = chunkZ * CHUNK_SIZE;
    for (let row = 0; row < TILE_SIZE; row++) {
        for (let column = 0; column < TILE_SIZE; column++) {
            // Every pixel shows the corner in its middle
            const cornerAt = place => Math.round((place + 0.5) * CHUNK_RESOLUTION / TILE_SIZE) + 1;
            const i = cornerAt(row) * ROW_SIZE + cornerAt(column), corner = corners[i], tints = cornerTints[i], pixel = row * TILE_SIZE + column;
            heights[pixel] = corner[Y];
            if (corner[Y] < WATER_LEVEL) {
                kinds[pixel] = corner[Y] < WATER_LEVEL - 3 ? DEEP : WATER;
                colors[pixel] = mixColor(tints, getWaterColor, blendedColor).multiplyScalar(kinds[pixel] === DEEP ? 0.8 : 1).getHex();
                continue;
            }
            const cover = COVERS.find(cover => corner[cover] > 0) ?? null;
            kinds[pixel] = KINDS[cover] ?? ROCK;
            colors[pixel] = getCoverColor(cover, tints, corner[Y], corner[NORMAL_Y]).getHex();
            const light = (corner[NORMAL_X] + corner[NORMAL_Z]) / corner[NORMAL_Y];
            shades[pixel] = light > 0.28 ? 1 : light < -0.28 ? -1 : 0;
            if (corner[FARM] > 0 && cover === GRASS) {
                const { crop } = getFieldAt(centerX + corner[X], centerZ + corner[Z], field);
                if (crop) { kinds[pixel] = FIELD; colors[pixel] = CROP_COLORS[crop]; }
            }
        }
    }

    // x and z are compared to the middle of the chunk
    const set = (x, z, kind, color) => {
        const column = Math.floor((x + CHUNK_SIZE / 2) / UNITS_PER_PIXEL), row = Math.floor((z + CHUNK_SIZE / 2) / UNITS_PER_PIXEL);
        if (column < 0 || row < 0 || column >= TILE_SIZE || row >= TILE_SIZE) return;
        kinds[row * TILE_SIZE + column] = kind;
        colors[row * TILE_SIZE + column] = color;
    };
    // Single trees would only be noise on the map, so it shows where they stand close together
    const trees = new Float32Array(TILE_SIZE ** 2), treeColors = new Uint32Array(TILE_SIZE ** 2);
    for (const [kind, list] of Object.entries(spots)) {
        const color = MAP_TREES[kind];
        for (let i = 0; color && i < list.length; i += SPOT_SIZE) {
            const column = Math.floor((list[i] + CHUNK_SIZE / 2) / UNITS_PER_PIXEL), row = Math.floor((list[i + 2] + CHUNK_SIZE / 2) / UNITS_PER_PIXEL);
            for (let r = Math.max(row - 1, 0); r <= Math.min(row + 1, TILE_SIZE - 1); r++) {
                for (let c = Math.max(column - 1, 0); c <= Math.min(column + 1, TILE_SIZE - 1); c++) {
                    const pixel = r * TILE_SIZE + c;
                    trees[pixel] += r === row && c === column ? 1.5 : 1;
                    if (r === row && c === column || !treeColors[pixel]) treeColors[pixel] = color;
                }
            }
        }
    }
    for (let i = 0; i < trees.length; i++) {
        // At the edges, some of the pixels around it are in the next chunk
        const row = Math.floor(i / TILE_SIZE), column = i % TILE_SIZE;
        const share = (row % (TILE_SIZE - 1) ? 1 : 2 / 3) * (column % (TILE_SIZE - 1) ? 1 : 2 / 3);
        if (trees[i] < FOREST_TREES * share || kinds[i] === DEEP || kinds[i] === WATER || kinds[i] === FIELD) continue;
        kinds[i] = TREE;
        colors[i] = treeColors[i];
    }
    for (const { plan, region, x, z } of towns) {
        const style = STYLES[region], left = x - centerX, front = z - centerZ;
        const houseColors = region === DESERT ? [style.walls[4], style.roofs[1]] : style.roofs;
        for (const building of plan.buildings) {
            if (building.kind === style.tree) continue;
            set(left + building.x, front + building.z, HOUSE, houseColors[randomAt(building.x, building.z) < 0.65 ? 0 : 1]);
        }
        for (const { points, isDirt, level } of plan.streets) {
            if (isDirt || level > 0) continue;
            for (let i = 1; i < points.length; i++) {
                const a = points[i - 1], b = points[i];
                for (const t of [0, 0.5]) set(left + a.x + (b.x - a.x) * t, front + a.z + (b.z - a.z) * t, STREET, style.street);
            }
        }
    }
    addMapTile(chunkX, chunkZ, kinds, colors, shades, heights);
}

// Builds a chunk in steps, with a pause (yield) after each one. Every step takes about as long as
// can be added to a frame without anyone noticing
const ROW_SIZE = CHUNK_RESOLUTION + 3;  // Corners per row, see below
const cornerWeights = Array.from({ length: ROW_SIZE ** 2 }, createWeights);
const cornerTints = Array.from({ length: ROW_SIZE ** 2 }, createWeights);

function* buildChunk(chunkX, chunkZ) {
    const chunkCenterX = chunkX * CHUNK_SIZE;
    const chunkCenterZ = chunkZ * CHUNK_SIZE;
    const spacing = CHUNK_SIZE / CHUNK_RESOLUTION;

    // Towns have to be planned before anything around them can grow
    const reach = CHUNK_SIZE / 2;
    const towns = new Set([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => getTownAt(chunkCenterX + x * reach, chunkCenterZ + z * reach)));
    towns.delete(null);
    for (const town of towns) {
        if (!town.plan) yield* planTown(town);
        showFields(town);
    }

    // Corners of the grid, plus one extra row on every side. The extra rows only give the
    // corners on the border the same normals as in the next chunk, so no seam shows
    const rowSize = ROW_SIZE;
    const corners = new Array(rowSize * rowSize);
    for (let row = 0; row < rowSize; row++) {
        for (let col = 0; col < rowSize; col++) {
            // Whole numbers that count across all chunks, so neighbors agree on every corner
            const gridX = chunkX * CHUNK_RESOLUTION - CHUNK_RESOLUTION / 2 + col - 1;
            const gridZ = chunkZ * CHUNK_RESOLUTION - CHUNK_RESOLUTION / 2 + row - 1;
            const worldX = (gridX + (randomAt(gridX, gridZ) * 2 - 1) * CORNER_JITTER) * spacing;
            const worldZ = (gridZ + (randomAt(gridZ + 0.5, gridX) * 2 - 1) * CORNER_JITTER) * spacing;

            const corner = new Array(CORNER_SIZE).fill(0);
            corner[X] = worldX - chunkCenterX;
            corner[Y] = calculateGroundHeight(worldX, worldZ, cornerWeights[row * rowSize + col]);
            corner[Z] = worldZ - chunkCenterZ;
            corners[row * rowSize + col] = corner;
        }
        if (row % 14 === 13) yield;
    }
    yield;

    // Normal of every corner, from the corners around it. The triangles are drawn flat, but
    // smooth normals keep the pixel shader from outlining every single one
    for (let row = 1; row < rowSize - 1; row++) {
        if (row % 18 === 0) yield;
        for (let col = 1; col < rowSize - 1; col++) {
            const i = row * rowSize + col;
            const left = corners[i - 1], right = corners[i + 1], back = corners[i - rowSize], front = corners[i + rowSize];
            const ax = front[X] - back[X], ay = front[Y] - back[Y], az = front[Z] - back[Z];
            const bx = right[X] - left[X], by = right[Y] - left[Y], bz = right[Z] - left[Z];
            const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
            const length = Math.hypot(nx, ny, nz);

            const corner = corners[i];
            corner[NORMAL_X] = nx / length;
            corner[NORMAL_Y] = ny / length;
            corner[NORMAL_Z] = nz / length;
            setCovers(corner, cornerWeights[i], cornerTints[i], chunkCenterX + corner[X], chunkCenterZ + corner[Z]);
        }
    }

    yield;

    builder.size = 0;
    const spots = createSpots();
    for (let row = 1; row <= CHUNK_RESOLUTION; row++) {
        if (row % 13 === 0) yield;
        for (let col = 1; col <= CHUNK_RESOLUTION; col++) {
            const i = row * rowSize + col;
            const a = corners[i], b = corners[i + rowSize], c = corners[i + rowSize + 1], d = corners[i + 1];
            const weights = cornerWeights[i], tints = cornerTints[i];

            // Fold each square along its flatter diagonal, which keeps ridges from looking like saws
            if (Math.abs(a[Y] - c[Y]) < Math.abs(b[Y] - d[Y])) {
                addTerrainTriangle(a, b, c, tints, chunkCenterX, chunkCenterZ);
                addTerrainTriangle(a, c, d, tints, chunkCenterX, chunkCenterZ);
            } else {
                addTerrainTriangle(a, b, d, tints, chunkCenterX, chunkCenterZ);
                addTerrainTriangle(b, c, d, tints, chunkCenterX, chunkCenterZ);
            }

            if (a[Y] < WATER_LEVEL && c[Y] < WATER_LEVEL) continue;
            const forest = forestDensity(chunkCenterX + a[X], chunkCenterZ + a[Z]);
            const town = getTownAt(chunkCenterX + a[X], chunkCenterZ + a[Z]);
            const flat = Math.abs(a[Y] - c[Y]) < Math.abs(b[Y] - d[Y]);
            plant(a, b, flat ? c : d, forest, weights, spots, chunkCenterX, chunkCenterZ, town);
            plant(flat ? a : b, c, d, forest, weights, spots, chunkCenterX, chunkCenterZ, town);
        }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(builder.positions.slice(0, builder.size), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(builder.normals.slice(0, builder.size), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(builder.colors.slice(0, builder.size), 3));
    geometry.setAttribute('pattern', new THREE.BufferAttribute(builder.patterns.slice(0, builder.size / 3), 1));

    const chunk = new THREE.Mesh(geometry, terrainMaterial);
    chunk.position.set(chunkCenterX, 0, chunkCenterZ);
    chunk.userData.chunkX = chunkX;
    chunk.userData.chunkZ = chunkZ;
    chunk.castShadow = chunk.receiveShadow = true;
    terrainChunks.set(`${chunkX},${chunkZ}`, chunk);
    chunkGroup.add(chunk);
    yield;

    chunk.add(createScenery(spots));
    yield;
    drawOnMap(chunkX, chunkZ, corners, spots, towns);

    // A town belongs to the chunk its middle is in
    for (const town of towns) {
        if (Math.round(town.x / CHUNK_SIZE) !== chunkX || Math.round(town.z / CHUNK_SIZE) !== chunkZ) continue;
        yield;
        const buildings = buildTown(town);
        buildings.position.set(town.x - chunkCenterX, town.height, town.z - chunkCenterZ);
        chunk.add(buildings);
    }
}

// Build everything around the start in one go
function buildFirstChunks() {
    const halfChunks = Math.floor(CHUNKS_LOADED / 2);
    for (let x = -halfChunks; x <= halfChunks; x++) {
        for (let z = -halfChunks; z <= halfChunks; z++) {
            for (const step of buildChunk(currentChunkX + x, currentChunkZ + z));
        }
    }
}

// Trees and towns that the haze hides completely are not drawn. That's about half of them on a clear
// day, and almost all of them in fog. density: of the fog, 0 if it's turned off
const OUTLINE_DISTANCE = 270;  // Outlines of trees farther away than this are smaller than a pixel

export function updateDetail(noiseOffset, density) {
    const reach = (density > 0 ? 1.5 / density : Infinity) + CHUNK_SIZE / 2;
    for (const chunk of terrainChunks.values()) {
        const distance = Math.hypot(chunk.position.x - noiseOffset.x, chunk.position.z - noiseOffset.z);
        for (const child of chunk.children) {
            child.visible = distance < reach;
            child.userData.isFar = distance > OUTLINE_DISTANCE;
        }
    }
}

// The scene is drawn a second time to find the outlines. Leave out far trees then
export function hideFarTrees(isHidden) {
    for (const chunk of terrainChunks.values()) {
        for (const child of chunk.children) {
            if (child.name !== 'scenery') continue;
            if (isHidden) child.userData.wasVisible = child.visible;
            child.visible = isHidden ? child.visible && !child.userData.isFar : child.userData.wasVisible;
        }
    }
}

// Free the memory of a chunk and what stands on it. Trees and materials are shared, so those stay
function removeChunk(chunk) {
    chunkGroup.remove(chunk);
    removeMapTile(chunk.userData.chunkX, chunk.userData.chunkZ);
    chunk.geometry.dispose();
    for (const child of chunk.children) {
        if (child.name === 'town') removeTown(child);
        else for (const plants of child.children) plants.dispose();
    }
}

// Create initial terrain chunk system
export function createTerrainPlane(scene, noiseOffset) {
    chunkGroup = new THREE.Group();
    chunkGroup.name = 'terrainChunks';
    scene.add(chunkGroup);
    createWater(chunkGroup, TERRAIN_CONFIG.WATER_LEVEL);

    buildFirstChunks();

    // Return a dummy object for compatibility
    return { geometry: null };
}

// Chunk edge visualization
let chunkEdgesGroup = null;
let chunkEdgesVisible = false;

export function toggleChunkEdges(scene) {
    chunkEdgesVisible = !chunkEdgesVisible;
    
    if (!chunkEdgesGroup) {
        chunkEdgesGroup = new THREE.Group();
        chunkEdgesGroup.name = 'chunkEdges';
        scene.add(chunkEdgesGroup);
    }
    
    if (chunkEdgesVisible) {
        updateChunkEdges();
    } else {
        clearChunkEdges();
    }
}

function updateChunkEdges() {
    if (!chunkEdgesGroup || !chunkGroup) return;
    
    clearChunkEdges();
    
    // Get all active chunks
    const activeChunks = new Set();
    for (const [chunkKey, chunk] of terrainChunks.entries()) {
        activeChunks.add(chunkKey);
        
        const chunkX = chunk.userData.chunkX;
        const chunkZ = chunk.userData.chunkZ;
        const chunkCenterX = chunkX * CHUNK_SIZE;
        const chunkCenterZ = chunkZ * CHUNK_SIZE;
        
        // Get chunk boundaries
        const minX = chunkCenterX - CHUNK_SIZE / 2;
        const maxX = chunkCenterX + CHUNK_SIZE / 2;
        const minZ = chunkCenterZ - CHUNK_SIZE / 2;
        const maxZ = chunkCenterZ + CHUNK_SIZE / 2;
        
        // Sample terrain height at edges for vertical lines
        const edgeHeight = 100; // Height for edge lines
        const lineMaterial = new THREE.LineBasicMaterial({
            color: 0xcccccc,
            transparent: true,
            opacity: 0.5
        });
        
        // Create vertical lines at chunk corners
        const corners = [
            { x: minX, z: minZ },
            { x: maxX, z: minZ },
            { x: maxX, z: maxZ },
            { x: minX, z: maxZ }
        ];
        
        corners.forEach(corner => {
            const terrainHeight = calculateTerrainHeight(corner.x, corner.z, { x: 0, z: 0 });
            const lineHeight = Math.max(terrainHeight + 50, edgeHeight);
            
            const geometry = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(corner.x, terrainHeight, corner.z),
                new THREE.Vector3(corner.x, lineHeight, corner.z)
            ]);
            const line = new THREE.Line(geometry, lineMaterial);
            chunkEdgesGroup.add(line);
        });
        
        // Create horizontal lines at chunk boundaries (top of edge lines)
        const topHeight = edgeHeight;
        const boundaryLines = [
            // Top edge
            new THREE.Vector3(minX, topHeight, minZ),
            new THREE.Vector3(maxX, topHeight, minZ),
            // Right edge
            new THREE.Vector3(maxX, topHeight, minZ),
            new THREE.Vector3(maxX, topHeight, maxZ),
            // Bottom edge
            new THREE.Vector3(maxX, topHeight, maxZ),
            new THREE.Vector3(minX, topHeight, maxZ),
            // Left edge
            new THREE.Vector3(minX, topHeight, maxZ),
            new THREE.Vector3(minX, topHeight, minZ)
        ];
        
        for (let i = 0; i < boundaryLines.length; i += 2) {
            const geometry = new THREE.BufferGeometry().setFromPoints([
                boundaryLines[i],
                boundaryLines[i + 1]
            ]);
            const line = new THREE.Line(geometry, lineMaterial);
            chunkEdgesGroup.add(line);
        }
    }
    
    // Update chunk edges group position to match chunk group
    if (chunkGroup) {
        chunkEdgesGroup.position.copy(chunkGroup.position);
    }
}

function clearChunkEdges() {
    if (!chunkEdgesGroup) return;
    while (chunkEdgesGroup.children.length > 0) {
        const child = chunkEdgesGroup.children[0];
        child.geometry.dispose();
        child.material.dispose();
        chunkEdgesGroup.remove(child);
    }
}

export function updateChunkEdgesPosition() {
    if (chunkEdgesGroup && chunkGroup) {
        chunkEdgesGroup.position.copy(chunkGroup.position);
    }
}

// Start over at the origin of a new world (for respawn)
export function resetTerrainChunks() {
    startWorld();
    rebuildTerrain(0, 0);
}

// Build everything around a place in the world, all at once
export function rebuildTerrain(worldX, worldZ) {
    // Clear all existing chunks
    if (chunkGroup) {
        for (const [chunkKey, chunk] of terrainChunks.entries()) {
            removeChunk(chunk);
        }
        terrainChunks.clear();
        pendingChunks = [];
        currentJob = null;
    }
    
    // Reset chunk tracking
    currentChunkX = Math.round(worldX / CHUNK_SIZE);
    currentChunkZ = Math.round(worldZ / CHUNK_SIZE);
    
    if (chunkGroup) buildFirstChunks();
    if (chunkEdgesVisible) updateChunkEdges();
}

// Move the terrain by the distance the airplane covered this frame, and load the chunks around it
export function updateTerrain(airplane, noiseOffset, distance) {
    if (!chunkGroup || !airplane) {
        return;
    }

    // Get airplane's forward direction
    const forwardVector = new THREE.Vector3(0, 0, 1);
    forwardVector.applyQuaternion(airplane.quaternion);
    forwardVector.normalize();

    // Move noise offset based on airplane's forward direction
    // This simulates the airplane moving through the world
    noiseOffset.x += forwardVector.x * distance;
    noiseOffset.z += forwardVector.z * distance;
    noiseOffset.y += forwardVector.y * distance;

    // Keep airplane at origin
    airplane.position.set(0, 0, 0);

    // Move chunk group opposite to noise offset to keep airplane centered
    // This makes chunks appear to move past the airplane
    chunkGroup.position.set(-noiseOffset.x, -noiseOffset.y, -noiseOffset.z);
    worldOffset.value.copy(noiseOffset);

    // Calculate which chunk the airplane is "in" based on noise offset
    // Chunks are centered at multiples of CHUNK_SIZE, so we round to nearest chunk
    // Use Math.round to find the nearest chunk center
    const newChunkX = Math.round(noiseOffset.x / CHUNK_SIZE);
    const newChunkZ = Math.round(noiseOffset.z / CHUNK_SIZE);

    // Only update chunks if airplane has moved to a different chunk
    if (newChunkX !== currentChunkX || newChunkZ !== currentChunkZ) {
        currentChunkX = newChunkX;
        currentChunkZ = newChunkZ;

        // Determine which chunks should exist (grid around current chunk)
        const halfChunks = Math.floor(CHUNKS_LOADED / 2);
        const requiredChunks = new Set();
        pendingChunks = [];
        
        for (let x = currentChunkX - halfChunks; x <= currentChunkX + halfChunks; x++) {
            for (let z = currentChunkZ - halfChunks; z <= currentChunkZ + halfChunks; z++) {
                const chunkKey = `${x},${z}`;
                requiredChunks.add(chunkKey);
                
                // Queue chunk if it doesn't exist
                if (!terrainChunks.has(chunkKey) && currentJob?.chunkKey !== chunkKey) {
                    pendingChunks.push({ x, z, chunkKey });
                }
            }
        }

        // Remove chunks that are too far away
        for (const [chunkKey, chunk] of terrainChunks.entries()) {
            if (!requiredChunks.has(chunkKey)) {
                removeChunk(chunk);
                terrainChunks.delete(chunkKey);
            }
        }
    }

    // Work on the chunk that's being built for a moment, or longer if a fast plane is running out of world
    const end = performance.now() + BUILD_TIME * (1 + Math.floor(pendingChunks.length / 9));
    while (currentJob || pendingChunks.length > 0) {
        if (!currentJob && pendingChunks.length > 0) {
            const { x, z, chunkKey } = pendingChunks.shift();
            currentJob = { chunkKey, steps: buildChunk(x, z) };
        }
        const isDone = currentJob.steps.next().done;
        if (isDone) currentJob = null;

        // Update chunk edges if visible, once the new chunks are all in
        if (isDone && chunkEdgesVisible && pendingChunks.length === 0) {
            updateChunkEdges();
        }
        if (performance.now() >= end) break;
    }
    
    // Always update chunk edges position to match chunk group movement
    if (chunkEdgesGroup && chunkGroup) {
        chunkEdgesGroup.position.copy(chunkGroup.position);
    }
}
