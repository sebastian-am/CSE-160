import * as THREE from 'three';
import { daylight } from './daylight.js';
import { weather } from './weather.js';
import { waterTime } from './water.js';
import { WATER_LEVEL } from './regions.js';
import { createMaterial, createTarget, drawPicture, drawSheet, prepareSheet, blendBySun } from './sheet.js';
import { getNameTag } from './nameTag.js';
import { getHoles, resizeTextHud, updateTextHud } from './textHud.js';

// Draws the world as text: letters on black, with nothing behind them. How bright a place is decides
// which letter it gets, and outlines get the letter that looks most like the line.
//
// 1. The world is drawn into a small picture, a few pixels for each letter
// 2. A shader picks the letter and its color for each place, with one pixel per letter
// 3. Another one draws the letters, as sharp as the screen can show them

//===============================================
// Configuration
//===============================================
const FONT = 'bold 100px Menlo, Consolas, "DejaVu Sans Mono", monospace';
const LETTER_SHAPE = 1.8;           // How much taller than wide the place of a letter is
const SMALLEST = 6;                 // Pixels of the screen that a letter needs to be readable
const WINDOW_HEIGHT = 850;          // Letters get bigger in windows that are higher than this
const SAMPLES = { x: 4, y: 8 };     // Pixels of the small picture per letter

// From dark to bright. They get sorted by how much ink they have, since that depends on the font
const RAMPS = { land: ' .:;+*xo%#&8@', water: ' .-~=*#', sky: " .':+*o#" };
const FALLING = { rain: '|', snow: '*', sand: '~' };
const LINES = '|/\\-_()<>+=';
const NAME = 'Bib';                 // The ones for the name tag, see companions.js

// What it looks like for each height of the sun, blended in between.
// middle: how bright something has to be to get a letter from the middle. detail: how much things
// stand out from what's around them. skyLetters: how full the clear sky is
const LOOKS = [
    { sun: -0.25, middle: 0.36, contrast: 1.8, detail: 3, glow: 1.6, colorful: 1.5, skyLetters: 0.03, skyContrast: 2.2, skyGlow: 1 },     // Night
    { sun: 0.02, middle: 0.4, contrast: 1.7, detail: 2.6, glow: 1.5, colorful: 1.6, skyLetters: 0.13, skyContrast: 2.2, skyGlow: 0.9 },   // Sunset
    { sun: 0.45, middle: 0.55, contrast: 1.5, detail: 1.6, glow: 1.15, colorful: 1.7, skyLetters: 0.17, skyContrast: 2.2, skyGlow: 0.6 }     // Day
];
const DARK_WEATHER = 0.2;           // How much earlier the brighter letters start under dark clouds

//===============================================
// Letters
//===============================================
const letters = { places: {}, falling: {}, texture: null, shapes: null };

// Draws all letters next to each other, and measures them. width and height are in screen pixels
function createLetters(width, height) {
    const text = [...Object.values(RAMPS), ...Object.values(FALLING), LINES, NAME].join('');
    const canvas = document.createElement('canvas');
    canvas.width = width * text.length;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.font = FONT;
    const size = width / context.measureText('M').width * 100;
    context.font = FONT.replace('100px', `${size}px`);
    context.fillStyle = 'white';
    const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = context.measureText('M');
    const line = (height - above - below) / 2 + above;
    const pixels = [...text].map((letter, i) => {
        context.save();
        context.beginPath();
        context.rect(i * width, 0, width, height);
        context.clip();
        context.fillText(letter, i * width, line);
        context.restore();
        return context.getImageData(i * width, 0, width, height).data;
    });
    const getInk = (letter, left, right, top, bottom) => {
        let sum = 0;
        for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) sum += pixels[letter][(y * width + x) * 4 + 3];
        return sum / 255 / (right - left) / (bottom - top);
    };

    // Which letter goes where: the ramps from little to much ink, then the ones for lines
    const order = [];
    let start = 0;
    for (const [name, ramp] of Object.entries(RAMPS)) {
        const ink = [...ramp].map((_, i) => [start + i, getInk(start + i, 0, width, 0, height)]).sort((a, b) => a[1] - b[1]);
        letters.places[name] = new THREE.Vector2(start, ramp.length);
        order.push(...ink.map(([letter]) => letter));
        start += ramp.length;
    }
    for (const name of Object.keys(FALLING)) {
        letters.falling[name] = start;
        order.push(start++);
    }
    letters.places.lines = new THREE.Vector2(start, LINES.length);
    letters.name = start + LINES.length;
    for (let i = start; i < text.length; i++) order.push(i);

    // The first row of a texture is at the bottom
    const data = new Uint8Array(canvas.width * height);
    order.forEach((letter, place) => {
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                data[(height - 1 - y) * canvas.width + place * width + x] = pixels[letter][(y * width + x) * 4 + 3];
            }
        }
    });
    letters.texture?.dispose();
    letters.texture = new THREE.DataTexture(data, canvas.width, height, THREE.RedFormat);
    letters.texture.unpackAlignment = 1;
    letters.texture.needsUpdate = true;

    // What the ones for lines look like: how much ink is in each of 2 x 4 parts, from the bottom left
    const shapes = new Float32Array(LINES.length * 8);
    for (let i = 0; i < LINES.length; i++) {
        const parts = [];
        for (let part = 0; part < 8; part++) {
            const x = part % 2, y = 3 - Math.floor(part / 2);
            const [left, right] = [x, x + 1].map(edge => Math.round(edge * width / 2));
            const [top, bottom] = [y, y + 1].map(edge => Math.round(edge * height / 4));
            parts.push(getInk(start + i, left, right, top, bottom));
        }
        const length = Math.hypot(...parts);
        shapes.set(parts.map(part => part / length), i * 8);
    }
    letters.shapes?.dispose();
    letters.shapes = new THREE.DataTexture(shapes, 2, LINES.length, THREE.RGBAFormat, THREE.FloatType);
    letters.shapes.needsUpdate = true;
}

//===============================================
// Shaders
//===============================================
// One pixel per letter: its color, and which one it is
const pickShader = /* glsl */`
    const ivec2 SAMPLES = ivec2(${SAMPLES.x}, ${SAMPLES.y});
    const float TOTAL = ${(SAMPLES.x * SAMPLES.y).toFixed(1)};
    uniform sampler2D before, shapes;
    uniform ivec2 land, water, sky, lines;      // First letter, and how many there are
    uniform ivec4 name;                         // Letters on the name tag
    uniform vec3 nameTag;                       // Where the first one goes, and how far away it is
    uniform mat4 toView, toWorld;
    uniform vec3 place;                         // Of the plane in the world
    uniform float waterHeight, waterTime, haze, calm, fallingLetter;
    uniform float contrast, middle, detail, glow, colorful, skyLetters, skyContrast, skyGlow, skyLight;

    // Keeps the letter from the last frame if it's still almost right, otherwise they flicker
    float pickLetter(float light, ivec2 ramp, float last) {
        float level = clamp(light, 0.0, 0.999) * float(ramp.y);
        float lastLevel = last - float(ramp.x);
        if (lastLevel >= 0.0 && lastLevel < float(ramp.y) && abs(level - lastLevel - 0.5) < 0.5 + calm) level = lastLevel;
        return float(ramp.x) + floor(level);
    }

    void main() {
        ivec2 cell = ivec2(gl_FragCoord.xy), corner = cell * SAMPLES;
        float last = floor(texelFetch(before, cell, 0).a + 0.5);
        bool wasLine = calm > 0.0 && last >= float(lines.x);

        vec3 color = vec3(0.0), lineColor = vec3(0.0), brightest = vec3(0.0);
        vec4 drop = vec4(0.0), mark = vec4(1.0);
        vec4 lower = vec4(0.0), upper = vec4(0.0);  // How much of an outline is in each of 2 x 4 parts
        float onLine = 0.0, behindLine = 0.0, closest = 0.0, inSky = 0.0, companion = 0.0;
        for (int y = 0; y < SAMPLES.y; y++) {
            for (int x = 0; x < SAMPLES.x; x++) {
                ivec2 p = corner + ivec2(x, y);
                vec4 texel = texelFetch(picture, p, 0);
                vec3 here = min(texel.rgb, 4.0);
                if (texel.a > drop.a) drop = texel;
                if (texel.a < mark.a) mark = texel;
                float closeness = getCloseness(p);
                color += here;
                if (dot(here, vec3(1.0)) > dot(brightest, vec3(1.0))) brightest = here;
                closest = max(closest, closeness);
                if (getFigure(texel) == 2) companion += 1.0;
                if (closeness < 1.0001 / far) inSky += 1.0;

                // Outlines are where something ends in front of something farther away
                float beside = getCloseness(p + ivec2(1, 0)) + getCloseness(p - ivec2(1, 0)) + getCloseness(p + ivec2(0, 1)) + getCloseness(p - ivec2(0, 1));
                float step = (4.0 * closeness - beside) / closeness;
                if (step > (wasLine ? 0.06 : 0.08)) {
                    onLine += 1.0;
                    lineColor += here;
                    int part = x * 2 / SAMPLES.x + y * 4 / SAMPLES.y * 2;
                    if (part < 4) lower[part] += 1.0; else upper[part - 4] += 1.0;
                } else if (step < -1.0) {
                    behindLine += 1.0;
                }
            }
        }
        color /= TOTAL;
        bool isBlack = companion > TOTAL * 0.4 && max(max(color.r, color.g), color.b) < 0.14;
        float distance = 1.0 / closest;
        bool isSky = inSky > TOTAL * 0.5;

        // Far away it fades into the sky
        float clearness = isSky ? 0.0 : exp(-pow(distance * haze, 2.0));
        float light = getLight(color);

        // Small lights, like windows and stars, would get lost between the dark things around them
        bool hasDrop = isDrop(drop), hasMark = !hasDrop && isMark(mark);
        float spark = smoothstep(0.22, 0.4, getLight(brightest) - light);
        color = hasDrop ? drop.rgb : mix(color, brightest, spark);
        light = mix(light, getLight(brightest), spark * (isSky ? 0.4 : 0.8));
        float inHaze = skyLetters + (light - skyLight) * skyContrast;
        // The small version of the picture is what it looks like around here. Things that stand out from it stand out more
        vec3 nearby = textureLod(picture, (vec2(corner) + vec2(SAMPLES) * 0.5) / vec2(textureSize(picture, 0)), 5.5).rgb;
        float around = getLight(nearby);
        float isClose = 1.0 - smoothstep(25.0, 45.0, distance);  // The plane
        light = mix(inHaze, (light - middle) * contrast + (light - around) * detail * (1.0 - isClose) + 0.5 + isClose * 0.15, clearness);
        if (!isSky) light = max(light, 0.09);  // The ground is never invisible

        // Is it water? Then it gets letters that look like waves
        vec4 inView = toView * vec4((gl_FragCoord.xy / vec2(textureSize(before, 0))) * 2.0 - 1.0, 0.0, 1.0);
        vec3 ray = inView.xyz / inView.w;
        vec3 point = (toWorld * vec4(ray / -ray.z / getCloseness(corner + SAMPLES / 2), 1.0)).xyz;
        bool isWater = !isSky && abs(point.y - waterHeight) < 0.8;
        if (isWater) {
            vec2 p = point.xz + place.xz;
            float wave = sin(p.x * 0.13 + waterTime * 0.9 + sin(p.y * 0.07) * 2.0) * sin(p.y * 0.17 - waterTime * 0.6 + sin(p.x * 0.05) * 2.0);
            light += wave * 0.2 * clearness;
        }

        float letter = pickLetter(light, isSky ? sky : isWater ? water : land, last);
        if (isSky && letter < float(sky.x) + 1.5 && (cell.x + cell.y % 2 * 2) % 4 > 0) letter = float(sky.x);  // Fewer dots
        if (hasDrop) letter = fallingLetter;
        if (hasMark) letter = pickLetter(0.5 + 0.6 * (1.0 - mark.a), land, last);
        float strength = 1.0;
        if (!hasDrop && !hasMark && onLine >= (wasLine ? 3.0 : 4.0) && clearness > 0.25) {
            float size = sqrt(dot(lower, lower) + dot(upper, upper)), best = -1.0;
            for (int i = 0; i < lines.y; i++) {
                float likeness = (dot(lower, texelFetch(shapes, ivec2(0, i), 0)) + dot(upper, texelFetch(shapes, ivec2(1, i), 0))) / size;
                if (float(lines.x + i) == last) likeness += calm * 0.25;
                if (likeness > best) { best = likeness; letter = float(lines.x + i); }
            }
            color = lineColor / onLine;
            strength = mix(1.0, 1.35, clearness);
        } else if (!hasDrop && !hasMark && behindLine >= 2.0 && distance < 60.0) {
            letter = float(land.x);  // A gap around things that are close, so they stand out
        }

        // A black cat would be lost on black
        if (isBlack) {
            letter = pickLetter(0.5, land, last);
            color = vec3(0.2, 0.17, 0.32);
        }

        // The name tag is too small to be read, so its name gets real letters, with a gap on both sides
        ivec2 onTag = cell - ivec2(nameTag.xy);
        if (nameTag.z > 0.0 && onTag.y == 0 && onTag.x >= -1 && onTag.x <= 4 && abs(distance - nameTag.z) < 0.7) {
            letter = onTag.x < 0 || onTag.x > 3 ? float(land.x) : float(name[onTag.x]);
            color = vec3(1.0, 0.95, 0.8);
        }

        // The letter already shows how bright it is, so its color can be brighter than the place
        color = saturate3(color, colorful);
        float top = max(max(color.r, color.g), max(color.b, 0.0001));
        color = color / top * min(pow(top, 0.55) * glow * strength * mix(skyGlow, 1.0, clearness), 1.0);
        if (hasMark) color = getMarkColor(mark, nearby);
        gl_FragColor = vec4(color, letter);
    }
`;

const drawShader = /* glsl */`
    uniform sampler2D places, ink;
    uniform ivec2 letterSize, offset;           // In screen pixels
    uniform vec3 holes[2];                      // Middles and radiuses, see textHud.js
    void main() {
        ivec2 p = ivec2(gl_FragCoord.xy) + offset, place = p / letterSize;
        vec4 letter = texelFetch(places, place, 0);
        ivec2 inside = p - place * letterSize;
        float amount = texelFetch(ink, ivec2(int(letter.a + 0.5) * letterSize.x + inside.x, inside.y), 0).r;
        // Whole letters, so none of them is cut off
        vec2 middle = vec2(place * letterSize - offset) + vec2(letterSize) * 0.5;
        for (int i = 0; i < 2; i++) if (distance(middle, holes[i].xy) < holes[i].z) amount = 0.0;
        gl_FragColor = vec4(toScreen(letter.rgb) * amount, 1.0);
    }
`;

const pick = createMaterial(pickShader, [
    'before', 'shapes', 'land', 'water', 'sky', 'lines', 'name', 'nameTag', 'toView', 'toWorld',
    'waterHeight', 'waterTime', 'place', 'haze', 'calm', 'fallingLetter', 'contrast', 'middle', 'detail', 'glow', 'colorful',
    'skyLetters', 'skyContrast', 'skyGlow', 'skyLight'
]);
const draw = createMaterial(drawShader, ['places', 'ink', 'letterSize', 'offset', 'holes']);

//===============================================
// Drawing
//===============================================
let places = null, lastPlaces = null;
const CALM = 0.6;                   // How far past the next letter the light has to go before it changes, in letters
const screenSize = new THREE.Vector2(), usedSize = new THREE.Vector2();
const holes = [new THREE.Vector3(), new THREE.Vector3()];
const size = new THREE.Vector2(), count = new THREE.Vector2(), offset = new THREE.Vector2();
let letterWidth = 5, usedWidth = 0; // On the page. The screen can have more pixels
let isFirst = true;                 // There's no last frame to compare with

function updateSizes(renderer) {
    renderer.getDrawingBufferSize(screenSize);
    // They grow with the window, so a big one doesn't need many more of them
    const width = Math.max(Math.round(letterWidth * Math.max(renderer.getPixelRatio(), screenSize.y / WINDOW_HEIGHT)), SMALLEST);
    if (places && width === usedWidth && screenSize.equals(usedSize)) return;
    if (!places) {
        places = createTarget({ depthBuffer: false });
        lastPlaces = createTarget({ depthBuffer: false });
    }
    if (width !== usedWidth) {
        size.set(width, Math.round(width * LETTER_SHAPE));
        createLetters(size.x, size.y);
    }
    usedWidth = width;
    usedSize.copy(screenSize);
    isFirst = true;

    // The letters reach a bit over the edges, the same on both sides
    count.copy(screenSize).divide(size).ceil();
    offset.copy(count).multiply(size).sub(screenSize).multiplyScalar(0.5).floor();
    places.setSize(count.x, count.y);
    lastPlaces.setSize(count.x, count.y);
}

const getLight = ({ r, g, b }) => (r * 0.2126 + g * 0.7152 + b * 0.0722) ** 0.4545;

function getSettings() {
    const look = blendBySun(LOOKS);
    look.middle -= weather.darkness * DARK_WEATHER * (1 - daylight.night);  // Otherwise everything would be dots
    return look;
}

// Where the letters of the name tag go
const tagPlace = new THREE.Vector3(), tagLetters = new THREE.Vector4();

function updateNameTag(camera) {
    const sign = getNameTag();
    tagPlace.z = 0;
    if (!sign) return;
    const { name, middle } = sign.userData;
    tagLetters.fromArray([...name].map(letter => letters.name + NAME.indexOf(letter)));
    tagPlace.copy(middle).applyMatrix4(sign.matrixWorld);
    const distance = -tagPlace.clone().applyMatrix4(camera.matrixWorldInverse).z;
    tagPlace.project(camera);
    tagPlace.set(Math.round((tagPlace.x + 1) / 2 * count.x - name.length / 2), Math.floor((tagPlace.y + 1) / 2 * count.y), distance);
}

function drawAscii(renderer, scene, camera, place, haze) {
    updateSizes(renderer);

    const above = count.y * size.y - screenSize.y - offset.y;
    camera.setViewOffset(screenSize.x, screenSize.y, -offset.x, -above, count.x * size.x, count.y * size.y);
    drawPicture(renderer, scene, camera, count.x * SAMPLES.x, count.y * SAMPLES.y);

    updateNameTag(camera);
    [places, lastPlaces] = [lastPlaces, places];
    drawSheet(renderer, pick, camera, places, {
        ...getSettings(), ...letters.places, shapes: letters.shapes, name: tagLetters, nameTag: tagPlace, skyLight: getLight(daylight.colors.haze), before: lastPlaces.texture,
        toView: camera.projectionMatrixInverse, toWorld: camera.matrixWorld,
        place, waterHeight: WATER_LEVEL - place.y, waterTime: waterTime.value, haze, calm: isFirst ? 0 : CALM,
        fallingLetter: letters.falling[Object.keys(FALLING).reduce((most, name) => weather[name] > weather[most] ? name : most)]
    });
    camera.clearViewOffset();

    const sharpness = renderer.getPixelRatio();
    getHoles().forEach(({ x, y, radius }, i) => holes[i].set(x * sharpness, screenSize.y - y * sharpness, radius * sharpness));
    drawSheet(renderer, draw, camera, null, { places: places.texture, ink: letters.texture, letterSize: size, offset, holes });
    isFirst = false;
}

// See looks.js
export const ascii = {
    sharpness: 2,
    setDetail: (pixelSize) => { letterWidth = pixelSize + 1; },
    start: () => { isFirst = true; },  // Not with letters from long ago
    draw: drawAscii,
    instruments: { resize: resizeTextHud, update: updateTextHud },
    prepare: (renderer) => {
        updateSizes(renderer);
        prepareSheet(renderer, pick, places);
        prepareSheet(renderer, draw, null);
    }
};
