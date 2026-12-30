import { getMapPixel, toPixel, PLANE_COLOR, DEEP, WATER, SAND, SNOW, ROCK, GRASS, ICE, FIELD, TREE, STREET, HOUSE } from './map.js';
import { getNeedleAngle } from './compass.js';
import { createInstrument, placeInstrument } from './hud.js';

// The compass and the map for the ASCII look, written with letters like in old text games. They take the place of
// the ones in dashboard.js. The frames around the other texts are made here too, the rest of them is in asg5.html

//===============================================
// Configuration
//===============================================
const FONT = 'Menlo, Consolas, "DejaVu Sans Mono", monospace';
const LETTER = { width: 6, height: 10.5 };          // In pixels of the page
const MAP_STEP = { x: 2, z: 3 };                    // Pixels of the map for each letter
const FRAME_COLOR = '#8b93a8', NORTH_COLOR = '#ff5a4a', SOUTH_COLOR = '#5f86ff';

// What each kind of land looks like, and how bright it is. With two letters, they take turns
const SYMBOLS = {
    [DEEP]: ['~', 0.75], [WATER]: ['~', 1], [SAND]: ['.', 0.8], [SNOW]: ["'", 0.8], [ROCK]: ['^', 0.8], [GRASS]: ['.,', 0.5], [ICE]: ['-', 0.75],
    [FIELD]: ['=', 0.75], [TREE]: ['&', 0.65], [STREET]: [':', 0.9], [HOUSE]: ['#', 1]
};

//===============================================
// Pages of letters
//===============================================
function createPage() {
    const canvas = createInstrument('ascii');
    return { canvas, context: canvas.getContext('2d'), columns: 0, rows: 0, letters: [], last: '', hole: { x: 0, y: 0, radius: 0 } };
}
const compass = createPage(), map = createPage();

// x and y: of the middle, in pixels of the page. Both numbers of letters are odd, so there is one in the middle.
// The ring has one more column on each side, for markers that stick out of it
function placePage(page, x, y, radius, isVisible) {
    page.columns = Math.floor(radius / LETTER.width) * 2 + 3;
    page.rows = Math.floor(radius / LETTER.height) * 2 + 1;
    placeInstrument(page.canvas, x, y, page.columns * LETTER.width, page.rows * LETTER.height, isVisible);
    page.last = '';
    page.hole = { x, y, radius: isVisible ? getRadius(page) + 8 : 0 };
}

const getRadius = ({ columns, rows }) => Math.min(((columns - 1) / 2 - 1) * LETTER.width, (rows - 1) / 2 * LETTER.height);

// Round places where the world leaves out its letters: { x, y, radius } in pixels of the page. There's no
// background behind the letters here, so they would be on top of each other
export const getHoles = () => [compass.hole, map.hole];

// How big the text pages are and where they go. places: the middles of the compass and the map
export function resizeTextHud(places, radius, isMapOn) {
    placePage(compass, ...places[0], radius, true);
    placePage(map, ...places[1], radius, isMapOn);
}

// Column and row count from the middle, to the right and down
function write(page, column, row, text, color) {
    const x = column + (page.columns - 1) / 2, y = row + (page.rows - 1) / 2;
    [...text].forEach((letter, i) => {
        if (x + i >= 0 && x + i < page.columns && y >= 0 && y < page.rows) page.letters[y * page.columns + x + i] = { letter, color };
    });
}

function show({ context, columns, rows, letters }) {
    context.clearRect(0, 0, columns * LETTER.width, rows * LETTER.height);
    context.font = `bold ${LETTER.width / 0.602}px ${FONT}`;
    context.textBaseline = 'middle';
    letters.forEach(({ letter, color }, i) => {
        if (letter === ' ') return;
        context.fillStyle = color;
        context.fillText(letter, i % columns * LETTER.width, (Math.floor(i / columns) + 0.55) * LETTER.height);
    });
}

//===============================================
// Ring and compass
//===============================================
// The letter that looks like a line in this direction. Up is negative, like on the page
function getLine(x, y) {
    const angle = Math.atan2(-y, x) / Math.PI * 180, turn = (angle + 180) % 180;
    return turn < 25 || turn >= 155 ? '-' : turn < 70 ? '/' : turn < 110 ? '|' : '\\';
}

const { width: W, height: H } = LETTER;

// Around the compass and the map: one letter for each column at the top and the bottom, and one for each row at the sides
function drawRing(page) {
    const across = (page.columns - 1) / 2, down = (page.rows - 1) / 2, radius = getRadius(page);
    for (let column = -across; column <= across; column++) {
        const x = column * W, height = Math.sqrt(Math.max(radius * radius - x * x, 0));
        if (Math.abs(x) > radius * 0.72) continue;
        const row = Math.round(height / H), rest = height / H - row;  // Is it higher or lower than the middle of the letter?
        write(page, column, -row, rest > 0.17 ? "'" : rest < -0.17 ? '.' : '-', FRAME_COLOR);
        write(page, column, row, rest > 0.17 ? '.' : rest < -0.17 ? "'" : '-', FRAME_COLOR);
    }
    for (let row = -down; row <= down; row++) {
        const y = row * H, width = Math.sqrt(Math.max(radius * radius - y * y, 0));
        if (width < radius * 0.68) continue;
        const column = Math.round(width / W), side = Math.abs(y) < radius * 0.35 ? '||' : y < 0 ? '/\\' : '\\/';
        write(page, -column, row, side[0], FRAME_COLOR);
        write(page, column, row, side[1], FRAME_COLOR);
    }
}

function drawCompass(needle, markers) {
    compass.letters = Array.from({ length: compass.columns * compass.rows }, () => ({ letter: ' ', color: '' }));
    const radius = getRadius(compass);
    drawRing(compass);

    // The needle. Its red end points where the plane is going
    const direction = [-Math.sin(needle), -Math.cos(needle)];
    for (const [side, color] of [[-1, SOUTH_COLOR], [1, NORTH_COLOR]]) {
        const [x, y] = direction.map(part => part * side);
        for (let distance = 0; distance < radius * 0.52; distance += 2) write(compass, Math.round(x * distance / W), Math.round(y * distance / H), getLine(x, y), color);
    }
    write(compass, 0, 0, 'o', '#ffffff');

    const edge = [radius / W * 0.76, radius / H * 0.74].map(Math.round);
    write(compass, 0, -edge[1], 'N', NORTH_COLOR);
    write(compass, edge[0], 0, 'E', '#ffffff');
    write(compass, 0, edge[1], 'S', '#ffffff');
    write(compass, -edge[0], 0, 'W', '#ffffff');
    for (const { angle, color } of markers) {
        write(compass, Math.round(-Math.sin(angle) * radius / W) - 1, Math.round(-Math.cos(angle) * radius / H), '(@)', color);
    }
    show(compass);
}

//===============================================
// Map
//===============================================
function brighten(color, light) {
    const channels = [color >> 16 & 255, color >> 8 & 255, color & 255], most = Math.max(...channels, 1), gray = most * 0.2;
    return `rgb(${channels.map(channel => Math.round(Math.max(channel - gray, 0) / (most - gray) * 225 * light + 30 * light)).join()})`;
}

// Houses and streets are small, so a few of them are enough. Otherwise it's what there is most of
function getMapLetter(column, row) {
    const counts = {}, colors = {};
    for (let x = 0; x < MAP_STEP.x; x++) {
        for (let z = 0; z < MAP_STEP.z; z++) {
            const pixel = getMapPixel(column * MAP_STEP.x + x, row * MAP_STEP.z + z);
            if (!pixel) continue;
            const weight = pixel.kind === HOUSE ? 2.5 : pixel.kind === STREET ? 1.3 : 1;
            counts[pixel.kind] = (counts[pixel.kind] ?? 0) + weight;
            colors[pixel.kind] = pixel.color;
        }
    }
    const kinds = Object.keys(counts);
    if (!kinds.length) return { letter: ' ', color: '' };
    const kind = kinds.reduce((most, kind) => counts[kind] > counts[most] ? kind : most), [symbols, light] = SYMBOLS[kind];
    return { letter: symbols[Math.abs(column + row) % symbols.length], color: brighten(colors[kind], light) };
}

function drawMap(column, row, heading, targets) {
    const across = (map.columns - 1) / 2, down = (map.rows - 1) / 2, radius = getRadius(map);
    map.letters = [];
    for (let y = -down; y <= down; y++) {
        for (let x = -across; x <= across; x++) {
            const isInside = Math.hypot(x * W, y * H) < radius - 5;
            map.letters.push(isInside ? getMapLetter(column - x, row - y) : { letter: ' ', color: '' });  // +X is left and +Z is up
        }
    }
    drawRing(map);
    for (const target of targets) {
        const x = column - Math.floor(toPixel(target.x) / MAP_STEP.x), y = row - Math.floor(toPixel(target.z) / MAP_STEP.z);
        // The ones that are too far away wait on the ring, in their direction
        const share = Math.min(1, radius / Math.max(Math.hypot(x * W, y * H), 1));
        write(map, Math.round(x * share) - 1, Math.round(y * share), '[X]', target.color);
    }
    const nose = [-Math.sin(heading), -Math.cos(heading)];
    write(map, -1, 0, ' @ ', PLANE_COLOR);
    write(map, Math.round(nose[0]), Math.round(nose[1]), getLine(...nose), PLANE_COLOR);
    show(map);
}

//===============================================
// Every frame
//===============================================
// Only writes what's different. The parameters are the same as for the other compass and map
let lastTiles = null;

export function updateTextHud(noiseOffset, heading, targets, tiles) {
    const needle = Math.round(getNeedleAngle() * 24) / 24;
    const markers = targets.map(({ x, z, color }) => ({ angle: Math.round(Math.atan2(x - noiseOffset.x, z - noiseOffset.z) * 24) / 24, color }));
    const compassText = JSON.stringify([needle, markers]);
    if (compassText !== compass.last) {
        compass.last = compassText;
        drawCompass(needle, markers);
    }

    const column = Math.floor(toPixel(noiseOffset.x) / MAP_STEP.x), row = Math.floor(toPixel(noiseOffset.z) / MAP_STEP.z);
    const turn = Math.round(heading / (Math.PI / 4)) * Math.PI / 4, mapText = JSON.stringify([column, row, turn, targets]);
    if (mapText !== map.last || tiles !== lastTiles) {
        map.last = mapText;
        lastTiles = tiles;
        drawMap(column, row, turn, targets);
    }
}

//===============================================
// Frames around texts
//===============================================
// The style in asg5.html shows data-frame behind the text, only in the ASCII look
const FRAME_LETTER = { width: 7.22, height: 14 };   // Of the font there
const frames = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize: [{ inlineSize, blockSize }] } of entries) {
        const columns = Math.max(Math.round(inlineSize / FRAME_LETTER.width), 2), rows = Math.max(Math.round(blockSize / FRAME_LETTER.height), 2);
        const end = `+${'-'.repeat(columns - 2)}+`, middle = `|${' '.repeat(columns - 2)}|`;
        target.dataset.frame = [end, ...Array(rows - 2).fill(middle), end].join('\n');
    }
});
for (const element of document.querySelectorAll('#target, #offers > div, #toast, #hint, #respawnPrompt, #stampCard')) frames.observe(element);
