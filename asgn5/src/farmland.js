import * as THREE from 'three';
import { calculateNaturalHeight, createWeights, noise2D, PLAINS, WATER_LEVEL } from './regions.js';

// Farmland around the towns on the plains. The fields are the cells of a grid that is bent and
// uneven, so they look like they grew over time but still line up with paths in between. A field
// is only used if all of it is on good land, so none are ever cut off by a hill, a river, or a town

//===============================================
// Configuration
//===============================================
const WIDTH = 25, DEPTH = 18;        // Size of a field, more or less
const UNEVENNESS = 0.66;             // How far the middle of a field can be from its place in the grid
const GRID = 160;                    // Everything repeats after this many fields
const ANGLE = 0.42;                  // The whole grid is turned a bit
const PATH_WIDTH = 0.8;              // Half of the path between two fields
export const FARM_WIDTH = 130;       // How far the fields reach around a town. They get rare toward the end
const STEEPEST = 0.27;               // Highest slope for a field
const MEADOWS = [0.06, 0.6];         // Share of the good land that is left as grass, close to the town and far away

// What grows on a field. until: random numbers below this one pick it
const CROPS = [
    { name: 'wheat', until: 0.3, color: [0.62, 0.43, 0.12] },
    { name: 'vegetables', until: 0.5, color: [0.17, 0.36, 0.08] },
    { name: 'plowed', until: 0.64, color: [0.27, 0.155, 0.085] },
    { name: 'rapeseed', until: 0.77, color: [0.70, 0.55, 0.07] },
    { name: 'pasture', until: 0.94, color: [0.33, 0.43, 0.13] },
    { name: 'lavender', until: 1, color: [0.30, 0.21, 0.46] }
];

//===============================================
// The grid
//===============================================
// For each field: what grows on it (0 = nothing), where its middle is, and the direction of its
// rows. The shader reads the same numbers, so both always agree
const data = new Uint8Array(GRID * GRID * 4).map((_, i) => i % 4 ? Math.random() * 256 : 0);
export const fieldTexture = new THREE.DataTexture(data, GRID, GRID, THREE.RGBAFormat);
fieldTexture.wrapS = fieldTexture.wrapT = THREE.RepeatWrapping;
fieldTexture.needsUpdate = true;

const COS = Math.cos(ANGLE), SIN = Math.sin(ANGLE);
const wrap = value => ((value % GRID) + GRID) % GRID;
const indexOf = (column, row) => (wrap(row) * GRID + wrap(column)) * 4;

// How the grid is bent. Written twice, since the shader needs it too
const bendX = y => Math.sin(y * 0.023 + 1.3) * 8 + Math.sin(y * 0.061) * 2.5;
const bendY = x => Math.sin(x * 0.019 + 0.4) * 8 + Math.sin(x * 0.053) * 2.5;
const BEND_SHADER = 'place.x += sin(place.y * 0.023 + 1.3) * 8.0 + sin(place.y * 0.061) * 2.5;\n'
    + 'place.y += sin(place.x * 0.019 + 0.4) * 8.0 + sin(place.x * 0.053) * 2.5;';

function toGrid(worldX, worldZ, target) {
    target.x = worldX * COS + worldZ * SIN;
    target.y = worldZ * COS - worldX * SIN;
    target.x += bendX(target.y);
    target.y += bendY(target.x);
    return target;
}

function toWorld(x, y, target) {
    y -= bendY(x);
    x -= bendX(y);
    target.x = x * COS - y * SIN;
    target.z = x * SIN + y * COS;
    return target;
}

function getMiddle(column, row, target) {
    const i = indexOf(column, row);
    target.x = (column + 0.5 + (data[i + 1] / 255 - 0.5) * UNEVENNESS) * WIDTH;
    target.y = (row + 0.5 + (data[i + 2] / 255 - 0.5) * UNEVENNESS) * DEPTH;
    return target;
}

// The field at a point in the world: what grows there, and how far its closest edge is
const place = {}, middle = {}, other = {};

// Colors of the crops, as 0xrrggbb
export const CROP_COLORS = Object.fromEntries(CROPS.map(({ name, color }) => [name, new THREE.Color(...color).getHex()]));

export function getFieldAt(worldX, worldZ, target) {
    toGrid(worldX, worldZ, place);
    const column = Math.floor(place.x / WIDTH), row = Math.floor(place.y / DEPTH);
    let closest = Infinity, bestColumn = 0, bestRow = 0;
    for (let i = 0; i < 9; i++) {
        getMiddle(column + i % 3 - 1, row + Math.floor(i / 3) - 1, other);
        const distance = (other.x - place.x) ** 2 + (other.y - place.y) ** 2;
        if (distance < closest) { closest = distance; bestColumn = column + i % 3 - 1; bestRow = row + Math.floor(i / 3) - 1; }
    }
    getMiddle(bestColumn, bestRow, middle);
    target.edge = Infinity;
    for (let i = 0; i < 9; i++) {
        if (i === 4) continue;
        getMiddle(bestColumn + i % 3 - 1, bestRow + Math.floor(i / 3) - 1, other);
        const dx = other.x - middle.x, dy = other.y - middle.y;
        const edge = ((middle.x + other.x) / 2 - place.x) * dx + ((middle.y + other.y) / 2 - place.y) * dy;
        target.edge = Math.min(target.edge, edge / Math.hypot(dx, dy));
    }
    const crop = data[indexOf(bestColumn, bestRow)] / 255;
    target.crop = crop > 0 ? CROPS.find(({ until }) => crop <= until).name : null;
    return target;
}

//===============================================
// Choosing which land is used
//===============================================
const DIRECTIONS = Array.from({ length: 12 }, (_, i) => [Math.cos(i / 12 * Math.PI * 2), Math.sin(i / 12 * Math.PI * 2)]);
const weights = createWeights();
const spot = {};

// Checks the middle and the whole outline of a field. isFree says if there's nothing built there
function isGoodLand(column, row, town, isFree) {
    const { x, y } = getMiddle(column, row, middle);
    let height = 0;
    const check = (distance, [dx, dy]) => {
        toWorld(x + dx * distance, y + dy * distance, spot);
        const reach = town.radius + FARM_WIDTH * (0.85 + noise2D(spot.x * 0.013, spot.z * 0.013) * 0.15);
        if (Math.hypot(spot.x - town.x, spot.z - town.z) > reach || !isFree(spot.x, spot.z)) return false;
        const ground = town.getHeight(spot.x, spot.z);
        if (!distance) height = ground;
        return ground > WATER_LEVEL + 1.8 && Math.abs(ground - height) < distance * STEEPEST + 0.8;
    };
    if (!check(0, DIRECTIONS[0])) return false;
    calculateNaturalHeight(spot.x, spot.z, weights);
    if (weights[PLAINS] < 0.88) return false;

    return DIRECTIONS.every((direction) => {
        // Where this direction crosses into the next field
        let distance = Infinity;
        for (let i = 0; i < 9; i++) {
            if (i === 4) continue;
            getMiddle(column + i % 3 - 1, row + Math.floor(i / 3) - 1, other);
            const dx = other.x - x, dy = other.y - y;
            const facing = dx * direction[0] + dy * direction[1];
            if (facing > 0) distance = Math.min(distance, (dx * dx + dy * dy) / (2 * facing));
        }
        return check(distance * 0.55, direction) && check(distance, direction);
    });
}

// Choose the fields of a town. Some of them become the yard of a farm: buildFarm is called with the
// position of those. Has pauses (yield), so it can be spread over a few frames
export function* plantFields(town, random, isFree, buildFarm, farmCount) {
    const reach = town.radius + FARM_WIDTH;
    toGrid(town.x, town.z, place);
    const across = Math.ceil((reach + 12) / WIDTH), down = Math.ceil((reach + 12) / DEPTH);
    const startColumn = Math.floor(place.x / WIDTH) - across, startRow = Math.floor(place.y / DEPTH) - down;
    const fields = [];
    town.fields = new Map();
    for (let row = startRow; row <= startRow + down * 2; row++) {
        for (let column = startColumn; column <= startColumn + across * 2; column++) {
            const isGood = isGoodLand(column, row, town, isFree);
            toWorld(middle.x, middle.y, spot);
            const outside = (Math.hypot(spot.x - town.x, spot.z - town.z) - town.radius) / FARM_WIDTH;
            const isUsed = isGood && random() > THREE.MathUtils.lerp(...MEADOWS, THREE.MathUtils.clamp(outside, 0, 1) ** 2);
            if (!isUsed) continue;
            town.fields.set(indexOf(column, row), 1 + Math.floor(random() * 254));
            fields.push([column, row]);
        }
        if (row % 3 === 0) yield;
    }

    for (let i = 0; i < farmCount && fields.length > 4; i++) {
        const [[column, row]] = fields.splice(Math.floor(random() * fields.length), 1);
        getMiddle(column, row, middle);
        toWorld(middle.x, middle.y, spot);
        town.fields.delete(indexOf(column, row));
        buildFarm(spot.x, spot.z);
    }
}

// Put the fields of a town on the grid. Since the grid repeats, only towns that are close to each
// other can be on it at the same time
const FARTHEST = 1900;
const shownTowns = new Set();

export function showFields(town) {
    if (!town.fields || shownTowns.has(town)) return;
    for (const other of shownTowns) {
        if (Math.hypot(other.x - town.x, other.z - town.z) < FARTHEST) continue;
        for (const i of other.fields.keys()) data[i] = 0;
        shownTowns.delete(other);
    }
    for (const [i, crop] of town.fields) data[i] = crop;
    shownTowns.add(town);
    fieldTexture.needsUpdate = true;
}

export function clearFields() {
    for (const town of shownTowns) for (const i of town.fields.keys()) data[i] = 0;
    shownTowns.clear();
}

//===============================================
// Drawing them
//===============================================
const number = value => value.toFixed(5);
const vector = values => `vec3(${values.map(number).join(', ')})`;

// GLSL function that returns the color of the farmland at a position in the world
export const FIELD_SHADER = /* glsl */`
    uniform sampler2D fieldTexture;

    vec4 getField(vec2 cell) {
        return texture2D(fieldTexture, (cell + 0.5) / ${number(GRID)});
    }

    vec2 getMiddle(vec2 cell, vec4 field) {
        return (cell + 0.5 + (field.gb - 0.5) * ${number(UNEVENNESS)}) * vec2(${number(WIDTH)}, ${number(DEPTH)});
    }

    vec3 drawField(vec3 grass, vec2 world) {
        vec2 place = vec2(world.x * ${number(COS)} + world.y * ${number(SIN)}, world.y * ${number(COS)} - world.x * ${number(SIN)});
        ${BEND_SHADER}

        // Every point belongs to the field with the closest middle
        vec2 cell = floor(place / vec2(${number(WIDTH)}, ${number(DEPTH)}));
        vec2 closestCell = cell, middle = vec2(0.0);
        vec4 field = vec4(0.0);
        float closest = 1e9;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 c = cell + vec2(float(i), float(j));
            vec4 f = getField(c);
            vec2 m = getMiddle(c, f);
            float away = dot(m - place, m - place);
            if (away < closest) { closest = away; closestCell = c; middle = m; field = f; }
        }
        if (field.r == 0.0) return grass;

        // Distance to the edge. Mixing the two closest edges makes round corners
        float edge = 100.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            if (i == 0 && j == 0) continue;
            vec2 c = closestCell + vec2(float(i), float(j));
            vec2 m = getMiddle(c, getField(c));
            float e = dot((middle + m) * 0.5 - place, normalize(m - middle));
            float blend = max(4.0 - abs(edge - e), 0.0) / 4.0;
            edge = min(edge, e) - blend * blend;
        }
        if (edge < ${number(PATH_WIDTH)}) return grass * 0.72;

        vec3 color = ${vector(CROPS[CROPS.length - 1].color)};
        ${CROPS.slice(0, -1).reverse().map(({ until, color }) => `if (field.r <= ${number(until)}) color = ${vector(color)};`).join('\n        ')}

        // Rows go along the grid or across it, turned a little
        float turn = (field.a > 0.5 ? 1.5708 : 0.0) + (fract(field.a * 13.0) - 0.5) * 0.5;
        float across = dot(place, vec2(cos(turn), sin(turn)));
        // The rows end a bit before the edge, where the tractor turns around
        float row = edge < ${number(PATH_WIDTH)} + 1.1 ? 0.92 : fract(across / 2.25) < 0.5 ? 1.0 : 0.85;
        return color * row * (0.9 + 0.2 * fract(field.r * 91.7));
    }
`;
