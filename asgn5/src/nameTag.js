import * as THREE from 'three';
import { paint, box, rod } from './shapes.js';
import { companionMaterial, createFigure } from './figures.js';

// The sign with the name of a companion, see companions.js. It hangs from the sidecar

const BOARD = 0xfff3d6, FRAME = 0x8a5a34, INK = 0x2a2230;
const TAG = { hook: [-0.86, -0.138, 0.03], dot: 0.048, columns: 13, rows: 7, rope: 0.08, frame: 0.024 };

// Only the letters that are needed. The first row is at the top
const FONT = { B: ['##.', '#.#', '##.', '#.#', '##.'], i: ['#', '.', '#', '#', '#'], b: ['#..', '#..', '##.', '#.#', '##.'] };
const HEIGHT = 5;

let sign = null;
export const getNameTag = () => sign?.parent ? sign : null;

export function createNameTag(name) {
    const { dot, columns, rows, rope, frame } = TAG, width = columns * dot, height = rows * dot, middle = -rope - height / 2;
    const parts = [paint(box(width, height, 0.02, 0, middle, 0), BOARD)];
    for (const side of [-1, 1]) {
        parts.push(paint(box(frame, height + frame * 2, 0.03, side * (width + frame) / 2, middle, 0), FRAME), paint(box(width, frame, 0.03, 0, middle + side * (height + frame) / 2, 0), FRAME));
        parts.push(paint(rod([side * 0.07, 0, 0], [side * 0.07, -rope + frame, 0], 0.009, 5), INK));
    }
    for (let y = 0; y < HEIGHT; y++) {
        // An empty column between the letters
        const row = [...name].map(letter => FONT[letter][y]).join('.');
        [...row].forEach((pixel, x) => {
            if (pixel !== '#') return;
            // On both sides. Right is -X from behind, and +X from the front
            for (const side of [-1, 1]) parts.push(paint(box(dot, dot, 0.004, side * (x + 0.5 - row.length / 2) * dot, middle + ((HEIGHT - 1) / 2 - y) * dot, side * 0.012), INK));
        });
    }
    sign = createFigure('name tag', parts, companionMaterial, TAG.hook);
    sign.userData = { name, middle: new THREE.Vector3(0, middle, 0) };
    return sign;
}
