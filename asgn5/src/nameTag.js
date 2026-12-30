import * as THREE from 'three';
import { paint, box, rod } from './shapes.js';
import { companionMaterial, createFigure } from './figures.js';

// The sign with the name of a companion, see companions.js. It hangs from the sidecar.
//
// In the looks with big pixels, a letter would only be a few of them wide, and its lines would fall between them. So there
// the shader draws the letters on the sign, in the pixels of the screen. They stay the same letters from any distance

//===============================================
// Configuration
//===============================================
const BOARD = 0xfff3d6, FRAME = 0x8a5a34, INK = 0x2a2230;
const TAG = { hook: [-0.86, -0.138, 0.03], dot: 0.048, columns: 13, rows: 7, rope: 0.08, frame: 0.024, thickness: 0.02 };

// Only the letters that are needed. The first row is at the top
const FONT = { B: ['##.', '#.#', '##.', '#.#', '##.'], i: ['#', '.', '#', '#', '#'], b: ['#..', '#..', '##.', '#.#', '##.'] };
const HEIGHT = 5;

// The rows of the whole name, with an empty column between the letters
const getRows = name => Array.from({ length: HEIGHT }, (_, y) => [...name].map(letter => FONT[letter][y]).join('.'));

//===============================================
// Letters on the screen
//===============================================
export const nameUniforms = {
    nameRows: { value: null },
    screenToName: { value: new THREE.Matrix3() },   // From a place on the screen to the one on the name, in dots
    hasNameTag: { value: false }
};

// Needs figureTools, see figures.js
export const nameTools = /* glsl */`
    uniform sampler2D nameRows;
    uniform mat3 screenToName;
    uniform bool hasNameTag;

    // How much of a pixel is covered by the name, from 0 to 1. screen: from 0 to 1, distance: of what's drawn there
    float getInk(vec2 screen, vec4 texel, float distance) {
        vec3 place = screenToName * vec3(screen * 2.0 - 1.0, 1.0);
        vec2 at = place.xy / place.z, right = dFdx(at), up = dFdy(at);
        if (!hasNameTag || getFigure(texel) != 2 || abs(distance - 1.0 / place.z) > 0.08) return 0.0;
        float ink = 0.0;
        for (int i = 0; i < 4; i++) {
            vec2 corner = vec2[](vec2(-0.375, -0.125), vec2(0.125, -0.375), vec2(0.375, 0.125), vec2(-0.125, 0.375))[i];
            ivec2 dot = ivec2(floor(at + right * corner.x + up * corner.y));
            if (min(dot.x, dot.y) >= 0 && all(lessThan(dot, textureSize(nameRows, 0)))) ink += texelFetch(nameRows, dot, 0).r * 0.25;
        }
        return ink;
    }
`;

function createRowTexture(rows) {
    const data = new Uint8Array(rows.flatMap(row => [...row].map(dot => dot === '#' ? 255 : 0)));
    const texture = new THREE.DataTexture(data, rows[0].length, rows.length, THREE.RedFormat);
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    return texture;
}

let sign = null;
export const getNameTag = () => sign?.parent ? sign : null;

const eye = new THREE.Vector3(), toScreen = new THREE.Matrix4();

// Before every frame. camera: only if the shader draws the letters. Otherwise the sign shows its own ones
export function placeLetters(camera) {
    nameUniforms.hasNameTag.value = false;
    if (!getNameTag()) return;
    const { text, middle, rows, texture } = sign.userData, { dot, thickness } = TAG;
    text.visible = !camera;
    if (!camera) return;

    camera.updateMatrixWorld();
    sign.updateWorldMatrix(true, false);
    const side = sign.worldToLocal(camera.getWorldPosition(eye)).z < 0 ? -1 : 1;    // Which one is in view
    const e = toScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(sign.matrixWorld).elements;
    const left = -side * rows[0].length / 2 * dot, top = middle.y + HEIGHT / 2 * dot, front = side * thickness / 2;
    // On the screen for each dot to the right, each dot down, and the top left corner
    const row = i => [side * dot * e[i], -dot * e[4 + i], left * e[i] + top * e[4 + i] + front * e[8 + i] + e[12 + i]];
    const matrix = nameUniforms.screenToName.value.set(...row(0), ...row(1), ...row(3));
    if (Math.abs(matrix.determinant()) < 1e-9) return;  // Only its edge is in view
    matrix.invert();
    nameUniforms.nameRows.value = texture;
    nameUniforms.hasNameTag.value = true;
}

//===============================================
// Model
//===============================================
export function createNameTag(name) {
    const { dot, columns, rows, rope, frame, thickness } = TAG, width = columns * dot, height = rows * dot, middle = -rope - height / 2;
    const parts = [paint(box(width, height, thickness, 0, middle, 0), BOARD)];
    for (const side of [-1, 1]) {
        parts.push(paint(box(frame, height + frame * 2, 0.03, side * (width + frame) / 2, middle, 0), FRAME), paint(box(width, frame, 0.03, 0, middle + side * (height + frame) / 2, 0), FRAME));
        parts.push(paint(rod([side * 0.07, 0, 0], [side * 0.07, -rope + frame, 0], 0.009, 5), INK));
    }
    sign = createFigure('name tag', parts, companionMaterial, TAG.hook);

    const nameRows = getRows(name), dots = [];
    nameRows.forEach((row, y) => [...row].forEach((pixel, x) => {
        if (pixel !== '#') return;
        // On both sides. Right is -X from behind, and +X from the front
        for (const side of [-1, 1]) dots.push(paint(box(dot, dot, 0.004, side * (x + 0.5 - row.length / 2) * dot, middle + ((HEIGHT - 1) / 2 - y) * dot, side * (thickness / 2 + 0.002)), INK));
    }));
    const text = createFigure('name tag text', dots, companionMaterial);
    sign.add(text);
    sign.userData = { name, text, middle: new THREE.Vector3(0, middle, 0), rows: nameRows, texture: createRowTexture(nameRows) };
    return sign;
}
