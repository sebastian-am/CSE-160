import * as THREE from 'three';
import { WATER_LEVEL } from './regions.js';
import { daylight } from './daylight.js';
import { weather } from './weather.js';
import { createMaterial, drawPicture, drawSheet, prepareSheet, blendBySun, toCss } from './sheet.js';
import { resizePaperHud, updatePaperHud } from './paperHud.js';

// Draws the world like a topographic map: every line follows one height all around the hills, so they're close
// together where it's steep. By day it's ink on paper, and at night the lines shine on dark paper

//===============================================
// Configuration
//===============================================
const HEIGHT_STEP = 2.5;       // Between two lines, in world units
const THICK_LINE = 4;        // Every fourth line is a thick one

const color = value => new THREE.Color(value).convertLinearToSRGB();
const LOOKS = [
    // line: on land. waterLine: on the lake bed. ink: the outlines of everything else. tint: how much color is on the paper
    { sun: -0.25, tint: 0.5, glow: 1, paper: color(0x26316a), line: color(0x8c4a4a), waterLine: color(0x5a5a9c), ink: color(0x3a1c34) },
    { sun: 0.02, tint: 0.5, glow: 0.4, paper: color(0xf7d3ad), line: color(0xa2503f), waterLine: color(0x6d62a8), ink: color(0x4a2136) },
    { sun: 0.45, tint: 0.5, glow: 0, paper: color(0xf6eedb), line: color(0xa0693c), waterLine: color(0x3f86b8), ink: color(0x3b2c26) }
];
// The paper gets dark at night, so the lines have to get bright. They don't fade from one to the other, because they
// would be gone in between. One after the other starts to shine while the sun is between these heights
const NIGHT_LINES = { line: color(0xa3c0ff), waterLine: color(0x6aa2f5), ink: color(0xc3d4ff), from: -0.05, to: -0.15 };
const DARK_WEATHER = 0.3;           // How much darker the paper gets

const getShining = () => THREE.MathUtils.smoothstep(-daylight.sunDirection.y, -NIGHT_LINES.from, -NIGHT_LINES.to);

function getSettings() {
    const look = blendBySun(LOOKS);
    look.paper.multiplyScalar(1 - weather.darkness * DARK_WEATHER);
    return look;
}

//===============================================
// Shader
//===============================================
const shader = /* glsl */`
    uniform float sharpness, haze, tint, glow, shining, waterHeight, lineWidth, falling;
    uniform vec3 paper, line, waterLine, ink, nightLine, nightWaterLine, nightInk, place;
    uniform vec2 screenSize;
    uniform mat4 toView, toWorld;

    // A thin line wherever the value is a whole number. change: of the value for each pixel
    float getLine(float value, float change, float width) {
        return clamp(width * 0.5 - abs(fract(value + 0.5) - 0.5) / max(change, 1e-6) + 0.5, 0.0, 1.0);
    }

    // Lines disappear where they would be too close to each other
    float getSpace(float change, float from, float to) { return smoothstep(from, to, 1.0 / (max(change, 1e-6) * sharpness)); }

    // The alpha of the terrain, smooth between the pixels. Raindrops in front of it don't count
    float getBed(vec2 at) {
        vec2 corner = floor(at - 0.5), f = at - 0.5 - corner;
        ivec2 p = ivec2(corner), last = textureSize(picture, 0) - 1;
        #define ALPHA(x, y) mod(texelFetch(picture, clamp(p + ivec2(x, y), ivec2(0), last), 0).a - 0.12, 1.0)
        return mix(mix(ALPHA(0, 0), ALPHA(1, 0), f.x), mix(ALPHA(0, 1), ALPHA(1, 1), f.x), f.y);
    }

    void main() {
        vec2 at = gl_FragCoord.xy / sharpness;
        ivec2 p = ivec2(at);
        vec4 texel = texelFetch(picture, p, 0);
        float closeness = getCloseness(p);

        // How it changes toward the next pixel, on the side that belongs to the same thing
        float right = getCloseness(p + ivec2(1, 0)) - closeness, left = closeness - getCloseness(p - ivec2(1, 0));
        float up = getCloseness(p + ivec2(0, 1)) - closeness, down = closeness - getCloseness(p - ivec2(0, 1));
        vec2 slope = vec2(abs(right) < abs(left) ? right : left, abs(up) < abs(down) ? up : down);
        bool isSky = closeness < 1.0001 / far;

        // Where that is in the world, exact for every pixel of the screen, and how high the pixels next to it are
        vec4 inView = toView * vec4(gl_FragCoord.xy / screenSize * 2.0 - 1.0, 0.0, 1.0), nextView = toView * vec4((gl_FragCoord.xy + 1.0) / screenSize * 2.0 - 1.0, 0.0, 1.0);
        vec3 ray = inView.xyz / -inView.z, nextRay = nextView.xyz / -nextView.z;
        float exact = closeness + dot(slope, at - vec2(p) - 0.5);
        vec3 toHeight = vec3(toWorld[0].y, toWorld[1].y, toWorld[2].y);
        float below = toWorld[3].y + place.y, height = dot(toHeight, ray) / exact + below;
        vec2 heightChange = vec2(
            dot(toHeight, vec3(nextRay.x, ray.yz)) / (exact + slope.x / sharpness),
            dot(toHeight, vec3(ray.x, nextRay.y, ray.z)) / (exact + slope.y / sharpness)
        ) + below - height;

        bool isPlane = !isSky && closeness > 1.0 / 40.0;
        bool isGround = !isSky && !isPlane && texel.a > 1.012 && !isDrop(texel);     // See terrain.js
        bool isWater = !isSky && !isPlane && !isDrop(texel) && abs(height - waterHeight) < 0.8;
        float clearness = isSky ? 0.0 : exp(-pow(haze / closeness, 2.0));

        // Paint: the color of the thing itself on the paper, with a little of its light
        float top = max(max(texel.r, texel.g), max(texel.b, 0.001)), light = getLight(texel.rgb);
        vec3 hue = mix(toScreen(saturate3(texel.rgb / top, 1.15)), toScreen(texel.rgb), isPlane ? 0.0 : 0.35);
        if (getFigure(texel) != 0) hue *= mix(0.25, 1.0, smoothstep(0.02, 0.16, top));  // Black stays black
        float around = getLight(textureLod(picture, at / vec2(textureSize(picture, 0)), 6.0).rgb);
        float shade = clamp(1.0 + (light - around) * (isSky ? 0.25 : 0.55), 0.78, 1.16);
        vec3 sheet = paper * (0.98 + 0.03 * noise(at * 0.7));
        vec3 result = sheet * mix(vec3(1.0), hue, isPlane ? 0.88 : isSky ? tint * 0.7 : tint) * shade;
        if (isPlane) result = mix(result, hue * clamp(light * 1.8, 0.6, 1.0), glow * 0.8);

        // Lines that belong together start to shine at the same time
        float level = height / ${HEIGHT_STEP.toFixed(1)} + 0.31, change = length(heightChange) / ${HEIGHT_STEP.toFixed(1)};
        float number = floor(level + 0.5);
        bool isThick = mod(number, ${THICK_LINE.toFixed(1)}) < 0.5;
        float isShining = step(hash(vec2(number, 7.0)) * 0.98 + 0.01, shining);
        vec3 lineColor = mix(line, nightLine, isShining);
        vec3 inkColor = mix(ink, nightInk, step(0.5, shining));

        if (isWater) {
            // Lines of equal depth
            float amount = smoothstep(0.914, 0.95, getBed(at));
            result = mix(result, mix(waterLine, nightWaterLine, step(0.5, shining)), amount * 0.85 * mix(0.25, 1.0, clearness));
        } else if (isGround) {
            // Every layer is a bit lighter than the one below, with a soft shadow at its foot, like sheets of paper on top of each other
            float space = getSpace(change, 4.0, 16.0);
            result *= mix(1.0, 0.93 + 0.07 * smoothstep(0.0, 0.45, fract(level)), space) * (1.0 + clamp((height - waterHeight) / 70.0, 0.0, 1.0) * 0.1);
            float thin = getLine(level, change, lineWidth) * getSpace(change, 2.5, 6.0) * 0.8;
            float thick = isThick ? getLine(level, change, lineWidth * 1.9) * getSpace(change * ${THICK_LINE.toFixed(1)}, 2.5, 7.0) : 0.0;
            result = mix(result, lineColor, max(thin, thick) * mix(0.3, 1.0, clearness));
        } else if (isSky) {
            // Clouds have lines too, around places that are equally bright. Not while something falls, or every drop would
            float bright = getLight(textureLod(picture, at / vec2(textureSize(picture, 0)), 2.5).rgb) * 11.0;
            float rise = length(vec2(dFdx(bright), dFdy(bright)));
            result = mix(result, mix(result, lineColor, 0.55), getLine(bright, rise, lineWidth) * smoothstep(0.012, 0.04, rise * sharpness) * (1.0 - falling));
        }

        // Outlines around houses, trees, and hills
        float edge = abs(right - left) + abs(up - down);
        result = mix(result, inkColor, smoothstep(0.1, 0.22, edge / closeness) * clearness * 0.9);
        if (isBehindFigure(p)) result = mix(result, inkColor, 0.9);

        // Windows, stars, and everything else that shines at night
        float shine = isSky ? smoothstep(0.1, 0.25, light - getLight(textureLod(picture, at / vec2(textureSize(picture, 0)), 4.0).rgb)) : smoothstep(0.38, 0.56, light);
        result = mix(result, mix(hue, vec3(1.0), 0.25), shine * glow * (isPlane ? 0.4 : isGround ? 0.0 : 0.95));

        if (isMark(texel)) {
            vec3 behind = textureLod(picture, at / vec2(textureSize(picture, 0)), 5.0).rgb;
            result = mix(result, toScreen(getMarkColor(texel, behind)), clamp((1.0 - texel.a) * 1.6, 0.0, 0.92));
        } else if (isDrop(texel)) {
            result = mix(result, mix(inkColor, sheet, 0.5), clamp((texel.a - 1.0) * 1.2, 0.0, 0.65));
        }
        gl_FragColor = vec4(result, 1.0);
    }
`;
const material = createMaterial(shader, [
    'sharpness', 'haze', 'tint', 'glow', 'shining', 'falling', 'waterHeight', 'lineWidth', 'paper', 'line', 'waterLine', 'ink',
    'nightLine', 'nightWaterLine', 'nightInk', 'place', 'screenSize', 'toView', 'toWorld'
]);

//===============================================
// Drawing
//===============================================
const screenSize = new THREE.Vector2();
let lineWidth = 1;

// Also for the texts, the compass, and the map
function getPaper() {
    const { paper, ink, line } = getSettings(), isNight = getShining() > 0.5;
    return { paper: toCss(paper), ink: toCss(isNight ? NIGHT_LINES.ink : ink), line: toCss(isNight ? NIGHT_LINES.line : line), outline: toCss(ink) };
}

// See looks.js
export const topographic = {
    sharpness: 2,
    mostPixels: 5e6,
    setDetail: (pixelSize) => { lineWidth = 0.6 + pixelSize * 0.1; },
    draw: (renderer, scene, camera, place, haze) => {
        renderer.getDrawingBufferSize(screenSize);
        const sharpness = renderer.getPixelRatio();
        drawPicture(renderer, scene, camera, Math.ceil(screenSize.x / sharpness), Math.ceil(screenSize.y / sharpness));
        drawSheet(renderer, material, camera, null, {
            ...getSettings(), nightLine: NIGHT_LINES.line, nightWaterLine: NIGHT_LINES.waterLine, nightInk: NIGHT_LINES.ink,
            shining: getShining(), falling: Math.min(Math.max(weather.rain, weather.snow, weather.sand) * 3, 1), sharpness, haze, lineWidth: lineWidth * sharpness, waterHeight: WATER_LEVEL, place, screenSize,
            toView: camera.projectionMatrixInverse, toWorld: camera.matrixWorld
        });
    },
    prepare: renderer => prepareSheet(renderer, material, null),
    getPageColors: () => {
        const { paper, ink, line } = getPaper();
        return { '--paper': paper, '--ink': ink, '--line': line };
    },
    instruments: { resize: resizePaperHud, update: (...values) => updatePaperHud(getPaper(), ...values) }
};
