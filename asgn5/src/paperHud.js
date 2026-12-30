import { TILE_SIZE, PLANE_COLOR, getMapPixel, toMap, drawPlaneIcon, drawFlagIcon, DEEP, WATER, SAND, SNOW, ROCK, GRASS, ICE, FIELD, TREE, STREET, HOUSE } from './map.js';
import { getNeedleAngle } from './compass.js';
import { createInstrument, placeInstrument } from './hud.js';

// The compass and the map for the topographic look, printed on the same paper. The map has the same kind of lines as
// the world. They take the place of the ones in dashboard.js

//===============================================
// Configuration
//===============================================
const FONT = '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", Arial, sans-serif';
const RED = '#d8452e';
const HEIGHT_STEP = 8, THICK_LINE = 4;      // Of the lines on the map. The world has more of them
const PIXEL = 4;                            // How big a pixel of map.js is here, in pixels of the page
const TILES_PER_FRAME = 4;

// Red, green, blue, and how much of it is on the paper
const TINTS = {
    [DEEP]: [90, 160, 200, 0.5], [WATER]: [90, 160, 200, 0.5], [ICE]: [170, 205, 225, 0.45], [SAND]: [235, 205, 120, 0.4], [SNOW]: [255, 255, 255, 0.45],
    [ROCK]: [170, 140, 120, 0.4], [GRASS]: [165, 200, 115, 0.4], [FIELD]: [225, 185, 80, 0.5], [TREE]: [80, 150, 85, 0.6], [STREET]: [165, 200, 115, 0.4], [HOUSE]: [215, 120, 90, 0.55]
};

const compass = createInstrument('topographic'), map = createInstrument('topographic');
const compassContext = compass.getContext('2d'), mapContext = map.getContext('2d');
const lines = document.createElement('canvas'), linesContext = lines.getContext('2d');
let size = 0, radius = 0, sharpness = 1, lastCompass = '', lastMap = '';

// places: the middles of the compass and the map
export function resizePaperHud(places, newRadius, isMapOn) {
    radius = Math.floor(newRadius);
    size = radius * 2 + 4;
    placeInstrument(compass, ...places[0], size, size, true);
    placeInstrument(map, ...places[1], size, size, isMapOn);
    lines.width = map.width;
    lines.height = map.height;
    if (sharpness !== window.devicePixelRatio) tiles.clear();
    sharpness = window.devicePixelRatio;
    lastCompass = lastMap = '';
}

//===============================================
// Compass
//===============================================
function drawDisc(context, { paper, ink }) {
    context.clearRect(-size, -size, size * 2, size * 2);
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.fillStyle = paper;
    context.fill();
    context.strokeStyle = ink;
    context.lineWidth = 1.6;
    context.stroke();
}

function drawCompass(needle, markers, colors) {
    const context = compassContext, { ink, line } = colors;
    context.save();
    context.translate(size / 2, size / 2);
    drawDisc(context, colors);

    // Degrees
    for (let degree = 0; degree < 360; degree += 10) {
        const angle = degree / 180 * Math.PI, isLong = degree % 30 === 0, inner = radius * (isLong ? 0.87 : 0.91);
        context.beginPath();
        context.moveTo(Math.sin(angle) * inner, Math.cos(angle) * inner);
        context.lineTo(Math.sin(angle) * radius * 0.96, Math.cos(angle) * radius * 0.96);
        context.lineWidth = isLong ? 1.6 : 0.8;
        context.stroke();
    }

    // A thin star behind the needle, one half of each point is filled
    context.lineWidth = 0.8;
    context.strokeStyle = context.fillStyle = line;
    context.beginPath();
    context.arc(0, 0, radius * 0.3, 0, Math.PI * 2);
    context.stroke();
    for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4, long = radius * (i % 2 ? 0.34 : 0.5), wide = radius * 0.085;
        const corner = (turn, length) => [Math.sin(angle + turn) * length, -Math.cos(angle + turn) * length];
        for (const side of [-1, 1]) {
            context.beginPath();
            context.moveTo(0, 0);
            context.lineTo(...corner(side * Math.PI / 8, wide * 1.4));
            context.lineTo(...corner(0, long));
            context.closePath();
            if (side > 0) context.fill();
            context.stroke();
        }
    }

    context.font = `600 ${Math.round(radius * 0.25)}px ${FONT}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const [letter, x, y] of [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]]) {
        context.fillStyle = letter === 'N' ? RED : ink;
        context.fillText(letter, x * radius * 0.7, y * radius * 0.7 + 1);
    }

    // The needle. Its red end points where the plane is going
    context.save();
    context.rotate(-needle);
    context.lineWidth = 1;
    context.lineJoin = 'round';
    context.strokeStyle = ink;
    for (const [side, color] of [[-1, RED], [1, colors.paper]]) {
        context.beginPath();
        context.moveTo(-radius * 0.075, 0);
        context.lineTo(0, side * radius * 0.56);
        context.lineTo(radius * 0.075, 0);
        context.closePath();
        context.fillStyle = color;
        context.fill();
        context.stroke();
    }
    context.beginPath();
    context.arc(0, 0, radius * 0.035, 0, Math.PI * 2);
    context.fillStyle = ink;
    context.fill();
    context.restore();

    for (const { angle, color } of markers) {
        context.beginPath();
        context.arc(-Math.sin(angle) * radius * 0.9, -Math.cos(angle) * radius * 0.9, radius * 0.075, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
        context.strokeStyle = ink;
        context.lineWidth = 1.2;
        context.stroke();
    }
    context.restore();
}

//===============================================
// Tiles of the map
//===============================================
// Each one has two pictures: the tints, and the lines, which get their color later
const tiles = new Map();    // Chunk key -> { chunkX, chunkZ, tints, lines, isDone }
const EDGE = 2;             // Pixels of the tiles around it that it needs
const ROW = TILE_SIZE + EDGE * 2;
const NAMES = { r: 0, g: 1, b: 2, a: 3, height: 4, wet: 5, tree: 6, street: 7, house: 8 }, VALUES = 9;

// How much the four pixels around a place count. It's smooth, so there are no corners
const getWeights = f => [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f ** 2 + 4) / 6, (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) / 6, f ** 3 / 6];

function createTile(chunkX, chunkZ) {
    const detail = Math.round(PIXEL * sharpness), length = TILE_SIZE * detail;
    const pixels = new Float32Array(ROW * ROW * VALUES);
    let isDone = true;
    for (let row = 0; row < ROW; row++) {
        for (let column = 0; column < ROW; column++) {
            const x = chunkX * TILE_SIZE + column - EDGE, z = chunkZ * TILE_SIZE + row - EDGE, keep = place => Math.min(Math.max(place, EDGE), EDGE + TILE_SIZE - 1);
            let pixel = getMapPixel(x, z);
            if (!pixel) {  // Not built yet. It gets drawn again when it is
                isDone = false;
                pixel = getMapPixel(chunkX * TILE_SIZE + keep(column) - EDGE, chunkZ * TILE_SIZE + keep(row) - EDGE);
            }
            const { kind, height } = pixel, tint = TINTS[kind];
            pixels.set([...tint, height, kind === DEEP || kind === WATER ? 1 : 0, kind === TREE ? 1 : 0, kind === STREET ? 1 : 0, kind === HOUSE ? 1 : 0], (row * ROW + column) * VALUES);
        }
    }

    // First along each row, and then along the columns. One more at each end, to know how steep it is
    const full = length + 2, half = new Float32Array(ROW * full * VALUES), smooth = new Float32Array(full * full * VALUES);
    for (let i = 0; i < full; i++) {
        const place = (i - 0.5) / detail - 0.5 + EDGE, first = Math.floor(place), weights = getWeights(place - first);
        for (let row = 0; row < ROW; row++) {
            for (let j = 0; j < 4; j++) {
                const from = (row * ROW + Math.min(Math.max(first - 1 + j, 0), ROW - 1)) * VALUES, to = (row * full + i) * VALUES;
                for (let v = 0; v < VALUES; v++) half[to + v] += pixels[from + v] * weights[j];
            }
        }
    }
    for (let i = 0; i < full; i++) {
        const place = (i - 0.5) / detail - 0.5 + EDGE, first = Math.floor(place), weights = getWeights(place - first);
        for (let j = 0; j < 4; j++) {
            const row = Math.min(Math.max(first - 1 + j, 0), ROW - 1);
            for (let n = 0; n < full * VALUES; n++) smooth[i * full * VALUES + n] += half[row * full * VALUES + n] * weights[j];
        }
    }

    const tints = document.createElement('canvas'), lineCanvas = document.createElement('canvas');
    tints.width = tints.height = lineCanvas.width = lineCanvas.height = length;
    const tintImage = new ImageData(length, length), lineImage = new ImageData(length, length);
    const clamp = value => Math.min(Math.max(value, 0), 1);
    for (let row = 0; row < length; row++) {
        for (let column = 0; column < length; column++) {
            const i = ((row + 1) * full + column + 1) * VALUES;
            const get = name => smooth[i + NAMES[name]];
            const getSlope = name => Math.hypot(smooth[i + VALUES + NAMES[name]] - smooth[i - VALUES + NAMES[name]], smooth[i + full * VALUES + NAMES[name]] - smooth[i - full * VALUES + NAMES[name]]) / 2;
            // How far it is from where the value is reached, in pixels. Above 0 is inside
            const getInside = (name, value) => (get(name) - value) / Math.max(getSlope(name), 0.0005);
            // +X is left and +Z is up
            const to = ((length - 1 - row) * length + length - 1 - column) * 4;

            const wet = clamp(getInside('wet', 0.5) + 0.5), tree = clamp(getInside('tree', 0.5) + 0.5) * (1 - wet);
            let color = [get('r'), get('g'), get('b')], amount = get('a');
            for (const [share, kind] of [[tree, TREE], [wet, WATER]]) {
                color = color.map((value, channel) => value + (TINTS[kind][channel] - value) * share);
                amount += (TINTS[kind][3] - amount) * share;
            }
            tintImage.data.set([...color, amount * 255], to);

            // Lines of equal height, along the coast, around houses, and for streets
            const level = get('height') / HEIGHT_STEP + 0.31, change = Math.max(getSlope('height') / HEIGHT_STEP, 0.0001);
            const isThick = Math.floor(level + 0.5) % THICK_LINE === 0, away = Math.abs(level - Math.floor(level + 0.5)) / change;
            const space = 1 / (change * sharpness), draw = (away, width) => clamp(width * sharpness / 2 - away + 0.5);
            let line = draw(away, isThick ? 1.3 : 0.7) * (isThick ? 0.95 : 0.65 * clamp((space - 1.6) / 1.6)) * (1 - wet);
            line = Math.max(line, draw(Math.abs(getInside('wet', 0.5)), 1));
            const house = getInside('house', 0.4), street = getInside('street', 0.42);
            line = Math.max(line * (1 - clamp(house) * 0.7), clamp(house + 0.5) * 0.55, clamp(street + 0.5) * 0.8);
            lineImage.data[to + 3] = line * 255;
        }
    }
    tints.getContext('2d').putImageData(tintImage, 0, 0);
    lineCanvas.getContext('2d').putImageData(lineImage, 0, 0);
    return { chunkX, chunkZ, tints, lines: lineCanvas, isDone };
}

//===============================================
// Map
//===============================================
let lastTiles = null, isMissing = false;

// Creates the ones around the plane, a few in every frame
function updateTiles(x, z, version) {
    if (version === lastTiles && !isMissing) return false;
    const isNew = version !== lastTiles;
    lastTiles = version;
    const reach = radius / PIXEL, [left, right, bottom, top] = [x - reach, x + reach, z - reach, z + reach].map(value => Math.floor(value / TILE_SIZE));
    for (const [key, { chunkX, chunkZ }] of tiles) if (chunkX < left - 1 || chunkX > right + 1 || chunkZ < bottom - 1 || chunkZ > top + 1) tiles.delete(key);
    let count = 0;
    isMissing = false;
    for (let chunkZ = bottom; chunkZ <= top; chunkZ++) {
        for (let chunkX = left; chunkX <= right; chunkX++) {
            const key = `${chunkX},${chunkZ}`, tile = tiles.get(key);
            if (tile?.isDone || tile && !isNew && !tile.isOld || !getMapPixel(chunkX * TILE_SIZE, chunkZ * TILE_SIZE)) continue;
            if (count++ < TILES_PER_FRAME) tiles.set(key, createTile(chunkX, chunkZ));
            else {
                isMissing = true;
                if (tile) tile.isOld = true;
            }
        }
    }
    return count > 0;
}

function drawMap(x, z, heading, targets, colors) {
    const context = mapContext, middle = map.width / 2, detail = Math.round(PIXEL * sharpness), inner = radius - 5;
    const drawTiles = (context, name) => {
        for (const tile of tiles.values()) context.drawImage(tile[name], Math.round(middle + (x - (tile.chunkX + 1) * TILE_SIZE) * detail), Math.round(middle + (z - (tile.chunkZ + 1) * TILE_SIZE) * detail));
    };
    // Fills the lines with their color
    linesContext.globalCompositeOperation = 'source-over';
    linesContext.clearRect(0, 0, lines.width, lines.height);
    drawTiles(linesContext, 'lines');
    linesContext.globalCompositeOperation = 'source-in';
    linesContext.fillStyle = colors.line;
    linesContext.fillRect(0, 0, lines.width, lines.height);

    context.save();
    context.translate(size / 2, size / 2);
    drawDisc(context, colors);
    context.beginPath();
    context.arc(0, 0, inner, 0, Math.PI * 2);
    context.lineWidth = 0.8;
    context.save();
    context.clip();
    context.setTransform(1, 0, 0, 1, 0, 0);
    drawTiles(context, 'tints');
    context.drawImage(lines, 0, 0);
    context.restore();
    context.strokeStyle = colors.ink;
    context.stroke();

    // +X is left and +Z is up
    for (const target of targets) drawFlagIcon(context, 0, 0, (x - toMap(target.x)) * PIXEL, (z - toMap(target.z)) * PIXEL, inner, target.color, colors.outline);
    drawPlaneIcon(context, 0, 0, radius * 0.14, heading, PLANE_COLOR, colors.outline);
    context.restore();
}

//===============================================
// Every frame
//===============================================
// Only draws what's different. colors: { paper, ink, line, outline }, and the rest is like for the other compass and map
export function updatePaperHud(colors, noiseOffset, heading, targets, version) {
    const allColors = Object.values(colors).join(), round = value => Math.round(value * 60) / 60;
    const markers = targets.map(({ x, z, color }) => ({ angle: round(Math.atan2(x - noiseOffset.x, z - noiseOffset.z)), color })), needle = round(getNeedleAngle());
    const compassText = JSON.stringify([needle, markers, allColors]);
    if (compassText !== lastCompass) {
        lastCompass = compassText;
        drawCompass(needle, markers, colors);
    }

    if (map.style.display === 'none') return;
    const detail = PIXEL * sharpness, [x, z] = [noiseOffset.x, noiseOffset.z].map(value => Math.round(toMap(value) * detail) / detail);
    const hasNewTiles = updateTiles(x, z, version), mapText = JSON.stringify([x, z, round(heading), targets, allColors]);
    if (mapText !== lastMap || hasNewTiles) {
        lastMap = mapText;
        drawMap(x, z, heading, targets, colors);
    }
}
