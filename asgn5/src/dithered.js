import * as THREE from 'three';
import { weather } from './weather.js';
import { PLANE_COLOR } from './map.js';
import { nameTools, nameUniforms, placeLetters } from './nameTag.js';
import { createMaterial, drawPicture, drawSheet, prepareSheet, setUniforms, blendBySun, toCss } from './sheet.js';

// Draws the world with only a few colors, like old computers did. Everything in between is a pattern of dots

//===============================================
// Configuration
//===============================================
// The colors for each height of the sun. The ones in the same place turn into each other, so they should be related
const palette = (...colors) => colors.map(color => new THREE.Color(color).convertLinearToSRGB());
const LOOKS = [
    // planeLight: so the plane doesn't turn black at night.
    // blob: the color of the pilot, which nothing else has. colors: ink, dark land, land, light land, rock, warm, red, water, sky, light, shade
    { sun: -0.25, contrast: 1.35, colorful: 1.35, spread: 0.15, planeLight: 0.7, blob: palette(0x7fdcd0), colors: palette(0x0a0d24, 0x12304a, 0x24566a, 0x4f8f8c, 0x4b4f86, 0xffc65c, 0xe0503f, 0x263f8f, 0x5a6cc0, 0xdfe6ff, 0x1a2458) },
    { sun: 0.02, contrast: 1.15, colorful: 1.35, spread: 0.24, planeLight: 0.2, blob: palette(0x7cc8ae), colors: palette(0x24163a, 0x3f3f5c, 0x77704f, 0xc29a52, 0x8a5f86, 0xffb25a, 0xd8402f, 0x4f5fae, 0xe88f86, 0xfff0cf, 0x5a3f66) },
    { sun: 0.45, contrast: 1.15, colorful: 1.3, spread: 0.24, planeLight: 0, blob: palette(0x78dfc0), colors: palette(0x1c2340, 0x2c6049, 0x6fa24a, 0xbccb6a, 0x8b7a86, 0xe3a857, 0xd9482b, 0x2f72a8, 0x8fc1dc, 0xfdf6e0, 0x55596e) }
];
const COLORS = LOOKS[0].colors.length;
const GRAY_IN_CLOUDS = [4, 7, 8, 9];     // Colors that turn gray under a cloudy sky

//===============================================
// Shaders
//===============================================
const colorTools = /* glsl */`
    uniform float contrast, colorful, spread, planeLight;
    uniform vec3 colors[${COLORS}];

    // The order in which the dots of a 4 x 4 pattern get filled
    float getPattern(ivec2 p) {
        const int order[16] = int[](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
        return (float(order[(p.y & 3) * 4 + (p.x & 3)]) + 0.5) / 16.0 - 0.5;
    }

    // How different two colors look. Brightness counts the most
    float getDifference(vec3 a, vec3 b) {
        vec3 d = a - b;
        float light = dot(d, vec3(0.3, 0.59, 0.11));
        return light * light * 1.6 + dot(d * d, vec3(0.3, 0.45, 0.25));
    }

    // first: the ones before it are left out, except the ink
    vec3 pickColor(vec3 color, int first) {
        vec3 best = colors[0];
        float least = 100.0;
        for (int i = 0; i < ${COLORS}; i++) {
            if (i > 0 && i < first) continue;
            float difference = getDifference(color, colors[i]);
            if (difference < least) { least = difference; best = colors[i]; }
        }
        return best;
    }
`;

const shader = colorTools + nameTools + /* glsl */`
    uniform int size;                   // Screen pixels for each dot
    uniform float haze;
    uniform vec3 blob[1];

    void main() {
        ivec2 p = ivec2(gl_FragCoord.xy) / size;
        vec4 texel = texelFetch(picture, p, 0);
        float pattern = getPattern(p), closeness = getCloseness(p);

        vec3 color = toScreen(saturate3(texel.rgb, colorful) * (closeness > 1.0 / 40.0 ? 1.0 + planeLight * 2.0 : 1.0));
        // The pilot and the companion are so small that dots would hide their shapes. They don't get the colors of the land
        int figure = getFigure(texel);
        vec3 wanted = (color - 0.5) * contrast + 0.5 + (figure == 0 ? pattern * spread : 0.0);
        vec3 best = pickColor(wanted, figure == 0 ? 0 : 4);
        if (figure == 1 && getDifference(wanted, blob[0]) < getDifference(wanted, best)) best = blob[0];

        // Outlines in ink, where something ends in front of something farther away
        float clearness = exp(-pow(haze / closeness, 2.0));
        float beside = getCloseness(p + ivec2(1, 0)) + getCloseness(p - ivec2(1, 0)) + getCloseness(p + ivec2(0, 1)) + getCloseness(p - ivec2(0, 1));
        if ((4.0 * closeness - beside) / closeness > 0.16 && clearness + pattern > 0.62 && figure == 0) best = colors[0];
        if (isBehindFigure(p) || getInk(gl_FragCoord.xy / vec2(textureSize(picture, 0) * size), texel, 1.0 / closeness) > 0.5) best = colors[0];

        if (isMark(texel)) {
            // The lights of the jobs keep their own color, and get fewer dots where they fade out
            if (1.0 - texel.a > (pattern + 0.5) * 0.75) best = mix(toScreen(getMarkColor(texel, textureLod(picture, gl_FragCoord.xy / vec2(textureSize(picture, 0) * size), 5.0).rgb)), vec3(1.0), 0.12);
        }
        gl_FragColor = vec4(best, 1.0);
    }
`;
// The compass and the map, see dashboard.js
const panelShader = colorTools + /* glsl */`
    uniform vec3 planeColor;

    // The same color, or a bit darker
    bool isSame(vec3 color, vec3 other) {
        return dot(normalize(color), normalize(other)) > 0.9999 && length(color) > length(other) * 0.5;
    }

    void main() {
        ivec2 p = ivec2(at * vec2(textureSize(picture, 0)));
        vec4 texel = texelFetch(picture, p, 0);
        if (texel.a < 0.5) discard;
        vec3 light = texel.rgb / texel.a;
        bool isMap = at.x > 0.5;    // The compass has no colors of the land
        // The map gets the blue light of the night, since it isn't lit like the compass
        vec3 color = toScreen(saturate3(light, isMap ? mix(colorful, 0.5, planeLight) : colorful) * (isMap ? mix(vec3(1.0), vec3(0.42, 0.66, 1.1), planeLight) : vec3(1.35 + planeLight * 1.3)));
        vec3 best = isMap ? pickColor((color - 0.5) * contrast + 0.5 + getPattern(p) * spread * 0.4, 0) : pickColor(color + getPattern(p) * spread * 0.8, 4);
        // The red of the needle, the plane, and the colors of the jobs stay the same in any light
        if (!isMap && light.r > max(light.g, light.b) * 3.0) best = colors[6];
        if (isMap && isSame(light, planeColor)) best = colors[5];
        for (int i = 0; i < 3; i++) {
            vec3 job = jobColors[i];
            bool isColor = min(min(job.r, job.g), job.b) < max(max(job.r, job.g), job.b) * 0.6;
            if (isColor && isSame(light, job)) best = toScreen(job);
        }
        gl_FragColor = vec4(best, 1.0);
    }
`;
const material = createMaterial(shader, ['size', 'haze', 'blob', 'contrast', 'colorful', 'spread', 'planeLight', 'colors']);
Object.assign(material.uniforms, nameUniforms);
const panelMaterial = createMaterial(panelShader, ['contrast', 'colorful', 'spread', 'planeLight', 'colors', 'planeColor'], true);
panelMaterial.uniforms.planeColor.value = new THREE.Color(PLANE_COLOR);
material.uniforms.colors.value = panelMaterial.uniforms.colors.value = LOOKS[0].colors;

//===============================================
// Drawing
//===============================================
function getSettings() {
    const look = blendBySun(LOOKS);
    for (const i of GRAY_IN_CLOUDS) {
        const color = look.colors[i], gray = (color.r * 0.3 + color.g * 0.59 + color.b * 0.11) * (1 - weather.darkness * 0.15);
        color.lerp(new THREE.Color(gray, gray, gray * 1.05), weather.overcast * 0.7);
    }
    return look;
}

const screenSize = new THREE.Vector2();
let size = 3;

// See looks.js
export const dithered = {
    sharpness: 1,
    setDetail: (pixelSize) => { size = Math.max(pixelSize - 1, 1); },
    draw: (renderer, scene, camera, place, haze) => {
        renderer.getDrawingBufferSize(screenSize);
        const width = Math.ceil(screenSize.x / size), height = Math.ceil(screenSize.y / size);
        placeLetters(camera);
        drawPicture(renderer, scene, camera, width, height);
        drawSheet(renderer, material, camera, null, { ...getSettings(), size, haze });
    },
    prepare: renderer => prepareSheet(renderer, material, null),
    getPageColors: () => {
        const { colors } = getSettings();
        return { '--ink': toCss(colors[0]), '--light': toCss(colors[9]), '--warm': toCss(colors[5]), '--shade': toCss(colors[4]) };
    },
    instruments: {
        pixelSize: 3,
        material: panelMaterial,
        filter: (renderer, picture) => {
            const { blob, ...settings } = getSettings();  // Only for the pilot
            setUniforms(panelMaterial, { ...settings, picture: picture.texture });
        }
    }
};
