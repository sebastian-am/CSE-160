import * as THREE from 'three';

// The map of the land around the plane, seen from above. North (+Z) is up and east (-X) is right.
// terrain.js hands over a small picture (a tile) of every chunk it builds, so the map costs almost
// nothing. It's drawn on a canvas that dashboard.js puts into a frame like the one of the compass

//===============================================
// Configuration
//===============================================
export const TILE_SIZE = 12;            // Pixels of a chunk in each direction
export const UNITS_PER_PIXEL = 200 / TILE_SIZE;

// What a pixel shows
export const [DEEP, WATER, SAND, SNOW, ROCK, GRASS, ICE, FIELD, TREE, STREET, HOUSE] = Array(11).keys();

const INK = '#33261d';
export const PLANE_COLOR = '#ff6a2b';

// Each style turns a pixel into a color. shade: -1 = slope in the shadow, 1 = in the light, 0 = flat.
// x and y count across all tiles, so patterns go on from one to the next
const PAPER = { [DEEP]: 0xa9c7bf, [WATER]: 0xbcd4c6, [SAND]: 0xecd9a6, [SNOW]: 0xf8f1df, [ROCK]: 0xc4a77f, [GRASS]: 0xe3cf9c, [ICE]: 0xdbe6dc, [FIELD]: 0xdcbc74, [TREE]: 0x97a06b, [STREET]: 0xa67d50, [HOUSE]: 0xb5493a };
const STYLES = {
    // The colors of the world, a bit brighter
    color: {
        background: '#a9c0cf',
        frame: 0x4a3f4f,
        getColor: ({ kind, color, shade, isCoast }) => {
            if (isCoast) return brighten(color, 1.55);
            const light = kind === HOUSE || kind === STREET ? 1.1 : kind === TREE ? 0.98 : 1.1 + shade * 0.14;
            return brighten(color, light);
        }
    },
    // An old map on paper, drawn with ink
    paper: {
        background: '#d9c391',
        frame: 0x7a4a28,
        getColor: ({ kind, shade, isCoast, x, y }) => {
            if (isCoast) return 0x7d6247;
            if (kind === DEEP && y % 6 === 0 && (x + (y / 6 % 2) * 5) % 10 < 3) return 0x86aaa4;  // Waves
            if (kind === ROCK) return shade < 0 ? 0x9c7d59 : 0xcdb087;
            if (kind === GRASS || kind === SAND || kind === SNOW || kind === FIELD) return brighten(PAPER[kind], 1 + shade * 0.07);
            return PAPER[kind];
        }
    }
};
export const MAP_STYLES = Object.keys(STYLES);

function brighten(color, light) {
    const channel = shift => Math.min(Math.round((color >> shift & 255) * light), 255) << shift;
    return channel(16) | channel(8) | channel(0);
}

//===============================================
// Tiles
//===============================================
const tiles = new Map();  // Chunk key -> { chunkX, chunkZ, kinds, colors, shades, heights, canvas }
let style = STYLES.color;
let isDirty = true;

// kinds, colors (as 0xrrggbb), shades, and heights have one number per pixel, row by row, from -X and -Z
export function addMapTile(chunkX, chunkZ, kinds, colors, shades, heights) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE_SIZE;
    const tile = { chunkX, chunkZ, kinds, colors, shades, heights, canvas };
    drawTile(tile);
    tiles.set(`${chunkX},${chunkZ}`, tile);
    isDirty = true;
    version++;
}

// What's on the map at a pixel, counted from the middle of the world: { kind, color, height }, or null if it isn't built yet
export function getMapPixel(x, z) {
    const chunkX = Math.floor(x / TILE_SIZE), chunkZ = Math.floor(z / TILE_SIZE), tile = tiles.get(`${chunkX},${chunkZ}`);
    if (!tile) return null;
    const i = (z - chunkZ * TILE_SIZE) * TILE_SIZE + x - chunkX * TILE_SIZE;
    return { kind: tile.kinds[i], color: tile.colors[i], height: tile.heights[i] };
}

// Goes up with every new tile
let version = 0;
export const getMapVersion = () => version;

export function removeMapTile(chunkX, chunkZ) {
    tiles.delete(`${chunkX},${chunkZ}`);
}

const isWet = kind => kind === DEEP || kind === WATER;

function drawTile({ chunkX, chunkZ, kinds, colors, shades, canvas }) {
    const context = canvas.getContext('2d');
    const image = context.createImageData(TILE_SIZE, TILE_SIZE);
    for (let row = 0; row < TILE_SIZE; row++) {
        for (let column = 0; column < TILE_SIZE; column++) {
            const i = row * TILE_SIZE + column, kind = kinds[i];
            const isLand = (dx, dy) => {
                const c = column + dx, r = row + dy;
                return c >= 0 && r >= 0 && c < TILE_SIZE && r < TILE_SIZE && !isWet(kinds[r * TILE_SIZE + c]);
            };
            const isCoast = isWet(kind) && (isLand(1, 0) || isLand(-1, 0) || isLand(0, 1) || isLand(0, -1));
            const x = chunkX * TILE_SIZE + column + 100000, y = chunkZ * TILE_SIZE + row + 100002;
            const color = style.getColor({ kind, color: colors[i], shade: shades[i], isCoast, x, y });
            // +X is left and +Z is up
            const pixel = ((TILE_SIZE - 1 - row) * TILE_SIZE + TILE_SIZE - 1 - column) * 4;
            image.data.set([color >> 16 & 255, color >> 8 & 255, color & 255, 255], pixel);
        }
    }
    context.putImageData(image, 0, 0);
}

export const getMapFrameColor = () => style.frame;

export function setMapStyle(name) {
    style = STYLES[name];
    for (const tile of tiles.values()) drawTile(tile);
    isDirty = true;
}

//===============================================
// Drawing the map
//===============================================
// It has big pixels at first. With a scale above 1 every pixel of the land gets that much bigger, and it's drawn
// smoothly: the land is blurry, the plane and the flags are sharp, and it doesn't move in steps anymore
export const mapCanvas = document.createElement('canvas'), groundCanvas = document.createElement('canvas');
const context = mapCanvas.getContext('2d'), groundContext = groundCanvas.getContext('2d');
let radius = 0, scale = 1;

// radius: of the round part that can be seen, in pixels of the canvas
export function setMapSize(size, newRadius, newScale = 1) {
    mapCanvas.width = mapCanvas.height = size;
    radius = newRadius;
    scale = newScale;
    groundCanvas.width = groundCanvas.height = scale === 1 ? size : Math.ceil(size / scale / 2) * 2 + 3;
    isDirty = true;
}

// The plane from above, flying up: is there something at this point?
const isPlane = (x, y) => Math.abs(x) < 0.6 && y > -2.6 && y < 2.4 || Math.abs(y - 0.5) < 0.8 && Math.abs(x) < 3.3 || Math.abs(y + 2) < 0.6 && Math.abs(x) < 1.4;
const TURNS = 16;  // Directions it can point in. With so few pixels, more of them only look messy

function drawPlane(center, heading) {
    const sin = Math.sin(heading), cos = Math.cos(heading), reach = 5;
    const isAt = (x, y) => isPlane(x * cos + y * sin, y * cos - x * sin);
    for (let y = -reach; y <= reach; y++) {
        for (let x = -reach; x <= reach; x++) {
            const isInside = isAt(x, y);
            if (!isInside && !isAt(x + 1, y) && !isAt(x - 1, y) && !isAt(x, y + 1) && !isAt(x, y - 1)) continue;
            context.fillStyle = isInside ? PLANE_COLOR : INK;
            context.fillRect(center + x, center - y, 1, 1);
        }
    }
}

const FLAG = ['kkkkk', 'kgggk', 'kgggk', 'kkkkk', 'k....', 'k....'];

function drawTarget(center, x, y, color) {
    const distance = Math.hypot(x, y), farthest = radius - 3;
    if (distance > farthest) {
        // Too far away: a dot at the edge, in its direction
        const dotX = center + Math.round(x / distance * farthest), dotY = center - Math.round(y / distance * farthest);
        context.fillStyle = INK;
        context.fillRect(dotX - 2, dotY - 1, 5, 3);
        context.fillRect(dotX - 1, dotY - 2, 3, 5);
        context.fillStyle = color;
        context.fillRect(dotX - 1, dotY - 1, 3, 3);
        return;
    }
    FLAG.forEach((row, j) => [...row].forEach((letter, i) => {
        if (letter === '.') return;
        context.fillStyle = letter === 'k' ? INK : color;
        context.fillRect(center + Math.round(x) + i, center - Math.round(y) + j - FLAG.length + 1, 1, 1);
    }));
}

// Between the pixels too
export const toMap = value => (value + TILE_SIZE * UNITS_PER_PIXEL / 2) / UNITS_PER_PIXEL;
export const toPixel = value => Math.floor(toMap(value));
let last = {};

function drawGround(context, size, x, z) {
    const center = (size - 1) / 2;
    context.fillStyle = style.background;
    context.fillRect(0, 0, size, size);
    for (const { chunkX, chunkZ, canvas } of tiles.values()) {
        const left = center + x - (chunkX * TILE_SIZE + TILE_SIZE - 1), top = center + z - (chunkZ * TILE_SIZE + TILE_SIZE - 1);
        if (left < size && top < size && left > -TILE_SIZE && top > -TILE_SIZE) context.drawImage(canvas, left, top);
    }
}

function updateSmoothMap(position, heading, targets) {
    const [x, z] = [position.x, position.z].map(value => Math.round(toMap(value) * scale) / scale), turn = Math.round(heading * 40) / 40;
    if (!isDirty && x === last.x && z === last.z && turn === last.turn && targets === last.targets) return false;
    last = { x, z, turn, targets };
    isDirty = false;

    // The plane is somewhere inside of the pixel in the middle of the ground
    const size = groundCanvas.width, center = mapCanvas.width / 2;
    drawGround(groundContext, size, Math.floor(x), Math.floor(z));
    const place = [x, z].map(value => center - ((size - 1) / 2 + 1 - (value - Math.floor(value))) * scale);
    context.drawImage(groundCanvas, ...place, size * scale, size * scale);
    for (const target of targets) drawFlagIcon(context, center, center, (x - toMap(target.x)) * scale, (z - toMap(target.z)) * scale, radius, target.color, INK);
    drawPlaneIcon(context, center, center, mapCanvas.width * 0.085, turn, PLANE_COLOR, INK);
    return true;
}

//===============================================
// Smooth icons, also for the topographic map
//===============================================
// size: from the middle to the tip of a wing. heading: like below
export function drawPlaneIcon(context, x, y, size, heading, color, ink) {
    const bar = (left, top, width, height) => context.roundRect(left * size, top * size, width * size, height * size, Math.min(width, height) * size * 0.45);
    context.save();
    context.translate(x, y);
    context.rotate(-heading);
    context.beginPath();
    bar(-0.17, -0.85, 0.34, 1.65);
    bar(-1, -0.5, 2, 0.5);
    bar(-0.45, 0.5, 0.9, 0.32);
    context.strokeStyle = ink;
    context.lineWidth = size * 0.28;
    context.lineJoin = 'round';
    context.stroke();
    context.fillStyle = color;
    context.fill();
    context.restore();
}

// right and down: from the plane at x and y. Flags that are too far away turn into a dot at the edge
export function drawFlagIcon(context, x, y, right, down, radius, color, ink) {
    const distance = Math.hypot(right, down), farthest = radius * 0.9, size = radius * 0.09;
    context.strokeStyle = ink;
    context.fillStyle = color;
    context.lineWidth = Math.max(size * 0.3, 1);
    context.beginPath();
    if (distance > farthest) context.arc(x + right / distance * farthest, y + down / distance * farthest, size * 0.75, 0, Math.PI * 2);
    else {
        const [left, foot] = [x + right, y + down];
        context.moveTo(left, foot);
        context.lineTo(left, foot - size * 2.4);
        context.lineTo(left + size * 1.9, foot - size * 1.75);
        context.lineTo(left, foot - size * 1.1);
    }
    context.fill();
    context.stroke();
}

//===============================================
// Every frame
//===============================================
// heading: 0 = north (+Z), growing toward +X. targets: a list of { x, z, color }, a new one whenever
// something about it is different. Returns if anything changed
export function updateMap(position, heading, targets) {
    if (scale > 1) return updateSmoothMap(position, heading, targets);
    const x = toPixel(position.x), z = toPixel(position.z), turn = Math.round(heading / (Math.PI * 2 / TURNS));
    if (!isDirty && x === last.x && z === last.z && turn === last.turn && targets === last.targets) return false;
    last = { x, z, turn, targets };
    isDirty = false;

    const center = (mapCanvas.width - 1) / 2;
    drawGround(context, mapCanvas.width, x, z);
    for (const target of targets) drawTarget(center, x - toPixel(target.x), toPixel(target.z) - z, target.color);
    drawPlane(center, turn * Math.PI * 2 / TURNS);
    return true;
}
