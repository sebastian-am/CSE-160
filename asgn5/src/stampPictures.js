import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUILDINGS, bladesGeometry, padGeometry } from './buildings.js';
import { PLANTS } from './scenery.js';
import { RESCUE_MODELS } from './rescue.js';
import { PACKAGE_MODELS } from './deliveries.js';
import { paint, box } from './shapes.js';

// Draws the pictures of the stamps: tiny scenes made of the models of the game, on skies that are painted
// pixel by pixel. All of them are drawn once behind the loading screen

//===============================================
// Building a scene. Everything is a list of painted shapes
//===============================================
const FIXED = 0;  // Like in buildings.js
const matrix = new THREE.Matrix4(), rotation = new THREE.Quaternion(), euler = new THREE.Euler();

function put(geometry, { x = 0, y = 0, z = 0, size = 1, turn = 0, tilt = 0, lean = 0 } = {}) {
    rotation.setFromEuler(euler.set(tilt, turn, lean, 'YXZ'));
    return geometry.clone().applyMatrix4(matrix.compose(new THREE.Vector3(x, y, z), rotation, new THREE.Vector3(size, size, size)));
}

const tint = new THREE.Color();
function tinted(geometry, getTint) {
    const { color } = geometry.attributes;
    for (let i = 0; i < color.count; i++) {
        tint.set(getTint(i));
        color.setXYZ(i, color.getX(i) * tint.r, color.getY(i) * tint.g, color.getZ(i) * tint.b);
    }
    return geometry;
}

// A model from a town, with its own colors for the walls, the roof, and the windows
function building(kind, place, wall = 0xf5ead6, roof = 0xb5493a, windows = 0x2c4256) {
    const model = typeof kind === 'string' ? BUILDINGS[kind] : { solid: kind };
    const solid = put(model.solid, place), { part } = solid.attributes;
    tinted(solid, i => part.getX(i) === FIXED ? 0xffffff : part.getX(i) === 1 ? wall : roof);
    solid.deleteAttribute('part');
    if (!model.panes) return [solid];
    const panes = put(model.panes, place);
    panes.deleteAttribute('pane');
    return [solid, paint(panes, windows)];
}

const model = (geometry, place) => [put(geometry, place)];
const plant = (kind, place, color = 0xffffff) => [tinted(put(PLANTS[kind], place), () => color)];
const hill = (color, x, z, radius, height, y = 0) => [paint(new THREE.IcosahedronGeometry(1, 1).scale(radius, height, radius).translate(x, y, z), color)];
const ground = (color, y = 0) => [paint(box(90, 0.2, 70, 0, y - 0.1, -26), color)];
const cloud = (x, y, z, size, color = 0xffffff) => [[0, 0, 1], [-1, -0.2, 0.7], [1.05, -0.15, 0.75], [0.3, 0.45, 0.7]].map(([dx, dy, scale]) =>
    paint(new THREE.IcosahedronGeometry(scale * size, 0).scale(1, 0.75, 1).translate(x + dx * size, y + dy * size, z), color));

// A mountain with snow on top
const peak = (x, z, radius, height, rock = 0x857a6e) => [
    paint(new THREE.ConeGeometry(radius, height, 6).rotateY(x).translate(x, height / 2, z), rock),
    paint(new THREE.ConeGeometry(radius * 0.42, height * 0.42, 6).rotateY(x).translate(x, height * 0.8, z), 0xf4f8fc)
];
const mesa = (x, z, radius, height) => [paint(new THREE.CylinderGeometry(radius * 0.8, radius, height, 7).translate(x, height / 2, z), 0xbd6a42)];

//===============================================
// The pictures
//===============================================
// sky: colors from top to bottom. back(paint) and front(paint): things painted behind and in front of the
// shapes. plane: where the airplane is. eye and at: of the camera. light: brightness
const NIGHT = ['#101a44', '#1d2f68', '#3b5490'];
const PICTURES = {
    mountains: {
        sky: ['#5b90c8', '#8fb9dc', '#dcebf0'],
        things: () => [ground(0x5f9a45), peak(-2.6, -9, 5.2, 9), peak(3.4, -7, 4.4, 7), hill(0x568f3f, 0, -3, 7, 1.3),
            building('cottage1', { x: 0.7, y: 1, z: -0.4, turn: 0.5, size: 1.1 }), plant('pine', { x: -2, y: 0.8, z: 0 }), plant('pine', { x: -3, y: 0.7, z: -1.6, size: 1.2 }), plant('pine', { x: 3, y: 0.7, z: -0.6, size: 0.9 })]
    },
    plains: {
        sky: ['#6aa5d6', '#a8cfe4', '#f6ecd2'], back: ({ disc }) => disc(33, 14, 5, '#fff3c4'),
        things: () => [ground(0x8ab254), hill(0x7aa64a, -4, -8, 7, 2), hill(0x98b95c, 5, -11, 8, 2.6), building('windmill', { x: -0.6, z: -1.4, size: 1 }, 0xf7efe0, 0xc2523f),
            building(bladesGeometry, { x: -0.6, y: 5, z: 0.2, lean: 0.5 }), plant('hay', { x: 2.4, z: 1.6, turn: 0.5 }), plant('hay', { x: 1.2, z: 2.6, turn: -0.4, size: 0.9 }), plant('poplar', { x: 3, z: -2.4, size: 1.1 }), plant('poplar', { x: -3.4, z: -2, size: 0.9 })]
    },
    desert: {
        sky: ['#e39a5c', '#f0bd7c', '#fbe6b8'], back: ({ disc }) => disc(12, 15, 7, '#fff0c0'),
        things: () => [ground(0xe6b270), mesa(3.6, -9, 2.8, 6.4), mesa(-5, -11, 3, 4.6), building('adobe3', { x: 0.2, z: -0.6, turn: 0.45, size: 1.15 }, 0xefd3a8, 0x2f9a94),
            plant('palm', { x: -2.1, z: 0.4, size: 1.25 }), plant('cactus', { x: 2.7, z: 1.2, size: 0.9 })]
    },
    autumn: {
        sky: ['#b9805f', '#deae7e', '#f8e2bb'],
        things: () => [ground(0xa08f40), hill(0xb37a3a, -4, -9, 8, 3.2), hill(0x9d7b36, 5, -7, 6, 2.4), building('steep1', { x: 0.2, z: -1, turn: -0.4, size: 1.15 }, 0xf0e2c8, 0x7d4a3a),
            plant('autumn', { x: -2.4, z: 0.4, size: 1.15 }, 0xe06a2c), plant('autumn', { x: 2.7, z: -0.2, size: 1.3 }, 0xe89a35), plant('autumn', { x: -3.4, z: -3, size: 1.4 }, 0xc8442a), plant('autumn', { x: 1.7, z: -4, size: 1.2 }, 0xd9632b)],
        front: ({ dots }) => { dots(9, ['#e06a2c', '#f2b23e', '#c8442a'], 11); }
    },
    frozen: {
        sky: ['#6b8fc2', '#a5c1df', '#eaf2f8'],
        things: () => [ground(0xf0f5fb), peak(3.5, -11, 5, 8, 0x8a96aa), hill(0xe2ebf5, -4, -8, 7, 2.8), building('steep1', { x: 0.4, z: -0.8, turn: 0.45, size: 1.1 }, 0xa5533f, 0xf7faff, 0xffd27a),
            plant('snowyPine', { x: -2.4, z: 0, size: 1.05 }), plant('snowyPine', { x: 2.9, z: -1.8, size: 1.2 }), plant('ice', { x: 2.4, z: 1.8, size: 0.7 })],
        front: ({ dots }) => dots(34, ['#ffffff'], 5)
    },
    islands: {
        sky: ['#3fa9d2', '#8fd6e2', '#e2f6ee'], back: ({ disc }) => disc(34, 13, 5, '#fffbe0'),
        things: () => [ground(0x1fb6c0), hill(0xf0dba6, 0, 0, 3.7, 0.9), hill(0x5fae52, -0.3, -0.6, 2.4, 1.2), hill(0x3f9a68, 6, -15, 5, 3), plant('palm', { x: -1.2, y: 0.8, z: 0.4, size: 1.5 }), plant('palm', { x: 1.3, y: 0.7, z: -0.3, size: 1.15, turn: 2.6 }),
            building('boat', { x: 1.7, z: 4.2, turn: 1.2, size: 0.62 }, 0xe8705a)]
    },
    express: {
        sky: ['#e8764e', '#f5a468', '#ffe0a6'], plane: { y: 3.2, turn: 1.15, lean: 0.14, tilt: -0.1, size: 1.9 },
        things: () => [cloud(-2.6, 0.2, -4, 1.3, 0xfff0da), cloud(2.6, 6.8, -5, 1, 0xfff0da), cloud(1.6, -1, 1, 0.9, 0xfff6e8)],
        front: ({ line }) => { for (const [x, y, length] of [[1, 16, 10], [0, 23, 7], [3, 30, 8], [1, 37, 6], [33, 11, 8]]) line(x, y, x + length, y, '#fff6e0'); }
    },
    fragile: {
        sky: ['#8f7fc4', '#bcaee2', '#efe6f6'],
        things: () => [cloud(-2.6, 0.4, -4, 1.3), cloud(2.8, 1.8, -6, 1.2), model(PACKAGE_MODELS.crate, { y: 1.2, size: 2.4, turn: 0.55, tilt: 0.12 }), model(PACKAGE_MODELS.chute, { y: 1.7, size: 1.9, turn: 0.2 })]
    },
    mail: {
        sky: ['#6cadd8', '#b2d9e6', '#f7eed6'],
        things: () => [ground(0xb5a88f), building('cottage2', { x: -2.6, z: -1.6 }, 0xf0c9a0, 0xb5493a), building('cottage3', { x: 0, z: -2 }, 0xf5ead6, 0x4a7288), building('cottage1', { x: 2.6, z: -1.5 }, 0xc9d8d6, 0xc2523f),
            building('lamp', { x: 1.4, z: 1.2, size: 1.2 }, 0xffffff, 0xffffff, 0xffe9a8), building('gardenTree', { x: -1.4, z: 0.8, size: 0.75 }, 0x5f9a45)],
        front: ({ sprite }) => sprite(5, 7, ['kkkkkkkkkkkkk', 'kwkwwwwwwwkwk', 'kwwkwwwwwkwwk', 'kwwwkwrwkwwwk', 'kwwwwkrkwwwwk', 'kwwwwwwwwwwwk', 'kwwwwwwwwwwwk', 'kkkkkkkkkkkkk'], { k: '#4a3a34', w: '#fffaf0', r: '#d8473a' })
    },
    boat: {
        sky: ['#5a94b8', '#9cc6d2', '#f3e6cc'],
        things: () => [ground(0x2f8fb0), model(RESCUE_MODELS.boat, { y: 0.1, turn: 0.85, lean: 0.08, size: 1.15 }), model(RESCUE_MODELS.person, { x: 0.3, y: 1.15, z: 0, size: 1.3, turn: 0.3 }),
            ...[[0.7, 3.8, 0.55], [1.2, 5, 0.8], [2, 6.3, 1.05]].map(([x, y, size]) => hill(0xf0643e, x, 0, size, size, y)), ...[[-2.8, 2.6], [2.4, 3], [-0.4, 4]].map(([x, z]) => hill(0x5fb4cc, x, z, 0.9, 0.12))]
    },
    camp: {
        sky: ['#4c5f9c', '#a98aa8', '#f4bc8e'],
        things: () => [ground(0xe9eff7), peak(-3, -9, 4.6, 8.5, 0x7a7488), peak(3.6, -8, 4, 6.6, 0x7a7488), hill(0xdde6f2, 0, -2, 6, 1), model(RESCUE_MODELS.camp, { y: 0.7, z: -0.4, size: 0.95 }),
            model(RESCUE_MODELS.person, { x: -0.9, y: 0.55, z: 2, size: 1 }), model(RESCUE_MODELS.otherPerson, { x: 0.9, y: 0.55, z: 2, size: 1 })]
    },
    haul: {
        sky: ['#1d2c5e', '#35508e', '#6f8fc4'], back: ({ dots }) => dots(26, ['#ffffff', '#b9ccf4'], 3), plane: { x: 0.4, y: 4.7, z: 0.6, turn: 1.35, lean: -0.1, size: 1.2 },
        things: () => {
            // A small world with things standing on all sides
            const around = (geometry, angle, size, z = 0) => put(geometry, { x: Math.sin(angle) * 2.7, y: Math.cos(angle) * 2.7, z, lean: -angle, size });
            return [[paint(new THREE.IcosahedronGeometry(2.8, 1), 0x3f95c4)], ...[[-0.6, 0.9, 1.3], [1.15, -0.5, 1.15], [-0.9, -1.35, 0.8], [0.45, 1.6, 0.3]].map(([x, y, z]) => hill(0x74ad4e, x, z, 1.35, 1.35, y)),
                [around(PLANTS.pine, -0.75, 0.42), around(PLANTS.palm, 1.1, 0.42), around(PLANTS.round, -1.5, 0.4), around(PLANTS.pine, 1.75, 0.4), around(PLANTS.round, -2.3, 0.4), around(PLANTS.round, 2.6, 0.4)],
                building('cottage1', { x: 0.35, y: 2.65, z: 0.5, size: 0.42, lean: -0.12, turn: 0.3 })];
        },
        eye: [0, 1.8, 17], at: [0, 1.1, 0]
    },
    night: {
        sky: NIGHT, light: 0.75, back: ({ disc, dots }) => { dots(30, ['#ffffff', '#b9ccf4'], 9); disc(32, 13, 6, '#fdf6d8'); disc(35, 11, 5, '#17255a'); },
        things: () => [ground(0x2f5a4c), building(padGeometry, { y: 0.1, z: 0.4, size: 0.62 }), model(PACKAGE_MODELS.crate, { y: 0.75, z: 0.4, size: 1.3, turn: 0.5 }), plant('round', { x: -3, z: -4, size: 1.1 }), plant('pine', { x: 3.2, z: -4, size: 1.2 })],
        eye: [0, 6, 16], at: [0, 2.7, 0]
    },
    storm: {
        sky: ['#2a3350', '#475272', '#77829c'], light: 0.85, plane: { x: -0.3, y: 2, turn: -0.8, lean: -0.22, size: 1.7 },
        back: ({ sprite }) => sprite(27, 13, ['..yyy', '..yy.', '.yyy.', '.yyyy', '...yy', '..yy.', '..y..', '.yy..', '.y...', 'y....'], { y: '#ffe98a' }),
        things: () => [cloud(-1.8, 7, -2, 1.7, 0x5a6480), cloud(2, 7.4, -1, 1.5, 0x6b7590), cloud(0, -2, -3, 1.6, 0x5a6480)],
        front: ({ line }) => { for (let i = 0; i < 26; i++) { const x = (i * 17) % 50, y = (i * 23) % 58; line(x, y, x - 1, y + 3, '#b4c4e6'); } }
    },
    lighthouse: {
        sky: ['#3d4f8c', '#a9789c', '#f6ae82'],
        back: ({ beam }) => beam(20, 15, '#ffe9a8'),
        things: () => [ground(0x35719c), hill(0x857a6e, 0, 0, 2.5, 1.1), hill(0x6f655c, 1.8, 0.8, 1.2, 0.7), building('lighthouse', { x: -0.3, y: 0.9, size: 0.98 }, 0xf7f1e6, 0, 0xfff0a0), ...[[-2.8, 3], [2.7, 3.4]].map(([x, z]) => hill(0x5fa0c4, x, z, 0.8, 0.12))],
        at: [0, 4.2, 0], eye: [0, 5.4, 19]
    },
    balloon: {
        sky: ['#6aa9de', '#a9d2ec', '#f4efdc'],
        things: () => [building('balloon', { x: 0, y: 4.6, turn: 0.3, size: 1.12 }, 0xd8473a), building('balloon', { x: 4.4, y: 8.4, z: -13, size: 1 }, 0xf0b03a), cloud(-2.8, 0.2, -3, 1.2), cloud(2.7, 1.6, -5, 1.1), hill(0x7fae58, -2, -16, 13, 4, -6)]
    },
    bridge: {
        sky: ['#74aede', '#b6d8ea', '#f3ecd6'], plane: { y: 1.7, z: 3.4, size: 1.3, turn: 0.5, lean: -0.12 },
        things: () => [ground(0x3a8fb8), hill(0x74a544, -6.2, -1, 3.6, 3.2), hill(0x74a544, 6.2, -1, 3.6, 3.2), hill(0x86b050, 0, -14, 14, 3),
            [paint(box(12, 0.7, 2, 0, 4.6, 0), 0xb8ab98), paint(box(12, 0.5, 0.25, 0, 5.15, 1), 0xa39888), paint(box(0.9, 5, 1.8, -2.75, 2, 0), 0xa39888), paint(box(0.9, 5, 1.8, 2.75, 2, 0), 0xa39888)],
            building('car', { x: 1, y: 4.95, z: 0.2, turn: Math.PI / 2, size: 1.2 }, 0xf0c04a), building('cottage1', { x: -3.8, y: 3, z: -2.6, size: 0.8 })]
    },
    aurora: {
        sky: ['#0e1a40', '#16305a', '#2f5a80'], light: 0.8, back: ({ dots, aurora }) => { dots(26, ['#ffffff', '#b9ccf4'], 7); aurora(); },
        things: () => [ground(0xdfeaf6), peak(3.4, -12, 5, 6, 0x5f6c88), peak(-4, -13, 5.6, 7.4, 0x5f6c88), building('steep1', { x: 1.1, z: -0.4, turn: -0.4, size: 0.95 }, 0x8a5f48, 0xf3f7ff, 0xffc85a),
            plant('snowyPine', { x: -1.9, z: 0.4, size: 1 }), plant('snowyPine', { x: -3.2, z: -1.6, size: 1.1 }), plant('snowyPine', { x: 3.4, z: -2, size: 1.1 })]
    }
};

//===============================================
// Painting on the canvas
//===============================================
const WIDTH = 54, HEIGHT = 66;                             // Of a stamp in pixels
const FRAME = 5, INNER = { width: WIDTH - FRAME * 2, height: HEIGHT - FRAME * 2 };
const PAPER = '#fbf4e2';

function createCanvas(width, height) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    return [canvas, canvas.getContext('2d')];
}

// Always the same random numbers for a seed
function randomFrom(seed) {
    return () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };
}

function createBrushes(context) {
    const dot = (x, y, color) => { context.fillStyle = color; context.fillRect(Math.round(x), Math.round(y), 1, 1); };
    return {
        disc: (x, y, radius, color) => {
            for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) if (Math.hypot(i, j) < radius + 0.3) dot(x + i, y + j, color);
        },
        dots: (count, colors, seed) => {
            const random = randomFrom(seed * 7919);
            for (let i = 0; i < count; i++) dot(random() * INNER.width, random() * INNER.height, colors[i % colors.length]);
        },
        line: (x1, y1, x2, y2, color) => {
            const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
            for (let i = 0; i <= steps; i++) dot(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, color);
        },
        sprite: (x, y, rows, colors) => rows.forEach((row, j) => [...row].forEach((letter, i) => { if (colors[letter]) dot(x + i, y + j, colors[letter]); })),
        // Light to both sides, with every second pixel left out
        beam: (x, y, color) => {
            for (let i = 0; i < INNER.width; i++) {
                const spread = Math.abs(i - x) * 0.28;
                for (let j = -Math.floor(spread); j <= spread; j++) if ((i + j) % 2 === 0) dot(i, y + j, color);
            }
        },
        aurora: () => {
            for (let i = 0; i < INNER.width; i++) {
                const y = 17 + Math.sin(i * 0.2) * 4 + Math.sin(i * 0.09 + 1) * 4;
                for (let j = 0; j < 13; j++) if (j < 4 || (i + j) % 2 === 0 && (j < 9 || i % 4 === 0)) dot(i, y - j, j < 2 ? '#8dffc4' : j < 6 ? '#4fd8a4' : '#5a86c8');
            }
        }
    };
}

// Bands of color, with a pattern of pixels where one turns into the next
function paintSky(context, colors) {
    const steps = 9, mixed = new THREE.Color(), next = new THREE.Color();
    for (let y = 0; y < INNER.height; y++) {
        for (let x = 0; x < INNER.width; x++) {
            const wanted = y / INNER.height * steps, band = Math.floor(wanted) + (wanted % 1 > 0.7 && (x + y) % 2 ? 1 : 0);
            const place = Math.min(band / steps, 0.999) * (colors.length - 1), i = Math.floor(place);
            context.fillStyle = `#${mixed.set(colors[i]).lerp(next.set(colors[i + 1]), place - i).getHexString()}`;
            context.fillRect(x, y, 1, 1);
        }
    }
}

// The white border with its teeth
function paintPaper(context) {
    context.fillStyle = PAPER;
    context.fillRect(0, 0, WIDTH, HEIGHT);
    for (let x = 2; x < WIDTH; x += 4) for (const y of [0, HEIGHT - 2]) context.clearRect(x, y, 2, 2);
    for (let y = 2; y < HEIGHT; y += 4) for (const x of [0, WIDTH - 2]) context.clearRect(x, y, 2, 2);
}

//===============================================
// Drawing all of them
//===============================================
const toScreenColor = Uint8ClampedArray.from({ length: 256 }, (_, i) => Math.round(new THREE.Color().setRGB(i / 255, 0, 0).getHex(THREE.SRGBColorSpace) / 65536));

// airplane: the one from the game. Returns { id: canvas }
export function drawStampPictures(renderer, airplane) {
    const target = new THREE.WebGLRenderTarget(INNER.width, INNER.height), pixels = new Uint8Array(INNER.width * INNER.height * 4);
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, INNER.width / INNER.height, 0.5, 90);
    const sun = new THREE.DirectionalLight(0xfff0d8), sky = new THREE.HemisphereLight(0xdfeaff, 0x8a7a68);
    sun.position.set(-5, 7, 6);
    scene.add(sun, sky);

    const plane = new THREE.Group(), planeMaterials = new Map(), copies = new Map();
    airplane.traverse((part) => {
        if (!part.isMesh || part.name.endsWith('Hitbox') || part.name === 'lightCone') return;
        if (!planeMaterials.has(part.material)) planeMaterials.set(part.material, new THREE.MeshLambertMaterial({ map: part.material.map, vertexColors: part.material.vertexColors, flatShading: part.material.flatShading, side: THREE.DoubleSide }));
        const copy = new THREE.Mesh(part.geometry, planeMaterials.get(part.material));
        copy.position.copy(part.position);
        copy.quaternion.copy(part.quaternion);
        copies.set(part, copy);
        (copies.get(part.parent) ?? plane).add(copy);
    });
    scene.add(plane);

    // Leaves everything about the renderer as it was
    const oldColor = renderer.getClearColor(new THREE.Color()), oldAlpha = renderer.getClearAlpha(), needsShadows = renderer.shadowMap.needsUpdate;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(target);

    const canvases = {};
    const [layer, layerContext] = createCanvas(INNER.width, INNER.height);
    for (const [id, picture] of Object.entries(PICTURES)) {
        const geometry = mergeGeometries(picture.things().flat().map(shape => shape.index ? shape.toNonIndexed() : shape));
        const mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);
        plane.visible = Boolean(picture.plane);
        if (picture.plane) {
            const { x = 0, y = 0, z = 0, turn = 0, tilt = 0, lean = 0, size = 1 } = picture.plane;
            plane.position.set(x, y, z);
            plane.rotation.set(tilt, turn, lean, 'YXZ');
            plane.scale.setScalar(size);
        }
        const { light = 1, eye = [0, 4.4, 17], at = [0, 3, 0] } = picture;
        sun.intensity = 2.5 * light;
        sky.intensity = 1.9 * light;
        camera.position.set(...eye);
        camera.lookAt(...at);
        renderer.clear();
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, INNER.width, INNER.height, pixels);
        scene.remove(mesh);
        geometry.dispose();

        // The first row of the pixels is at the bottom
        const image = layerContext.createImageData(INNER.width, INNER.height);
        for (let i = 0; i < pixels.length; i += 4) {
            const column = i / 4 % INNER.width, row = INNER.height - 1 - Math.floor(i / 4 / INNER.width), j = (row * INNER.width + column) * 4;
            for (let channel = 0; channel < 3; channel++) image.data[j + channel] = toScreenColor[pixels[i + channel]];
            image.data[j + 3] = pixels[i + 3] > 127 ? 255 : 0;
        }
        layerContext.putImageData(image, 0, 0);

        const [inside, insideContext] = createCanvas(INNER.width, INNER.height), brushes = createBrushes(insideContext);
        paintSky(insideContext, picture.sky);
        picture.back?.(brushes);
        insideContext.drawImage(layer, 0, 0);
        picture.front?.(brushes);

        const [canvas, context] = createCanvas(WIDTH, HEIGHT);
        paintPaper(context);
        context.drawImage(inside, FRAME, FRAME);
        canvases[id] = canvas;
    }

    renderer.setRenderTarget(null);
    renderer.setClearColor(oldColor, oldAlpha);
    renderer.shadowMap.needsUpdate = needsShadows;
    target.dispose();
    material.dispose();
    for (const copy of planeMaterials.values()) copy.dispose();
    return canvases;
}
