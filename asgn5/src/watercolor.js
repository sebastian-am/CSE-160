import * as THREE from 'three';
import { createMaterial, createTarget, drawPicture, drawSheet, filterPicture, prepareSheet, setUniforms, blendBySun, toCss } from './sheet.js';

// Draws the world like it's painted with watercolors:
// 1. Small details turn into even patches of color, but the edges between them stay sharp
// 2. The paint gets darker where it dries at the edges, and lighter where the paper is rough

//===============================================
// Configuration
//===============================================
const LOOKS = [
    // water: how much paper shines through. glow: of the windows
    { sun: -0.25, lightness: 1.25, colorful: 1.35, water: 0.05, glow: 1 },
    { sun: 0.02, lightness: 1.25, colorful: 1.35, water: 0.16, glow: 0.3 },
    { sun: 0.45, lightness: 1.12, colorful: 1.35, water: 0.2, glow: 0 }
];
const REACH = { world: 3, plane: 2 };   // Size of the brush, in pixels of the picture

const HANDWRITING = '"Chalkboard SE", Noteworthy, "Segoe Print", "Comic Sans MS", cursive';

// Of the texts on the screen
const color = value => new THREE.Color(value).convertLinearToSRGB();
const PAGE = [
    { sun: -0.2, wash: color(0x34457c), edge: color(0x1f2c59), ink: color(0xf6efdd) },
    { sun: -0.09, wash: color(0x6c6490), edge: color(0x4c4672), ink: color(0xfbf3e4) },
    { sun: -0.08, wash: color(0xe9c3b4), edge: color(0xc98f8a), ink: color(0x4b2f48) },
    { sun: 0.05, wash: color(0xf6d3b3), edge: color(0xd99a7c), ink: color(0x4b2f48) },
    { sun: 0.45, wash: color(0xf7f1df), edge: color(0x9fbfcb), ink: color(0x35475c) }
];

//===============================================
// Shaders
//===============================================
// Looks at the four squares around each pixel, and takes the color of the one that's the most even
const brushTools = /* glsl */`
    vec3 brush(ivec2 p, int reach) {
        ivec2 last = textureSize(picture, 0) - 1;
        vec4 center = texelFetch(picture, p, 0);
        vec3 sums[4] = vec3[](vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));
        vec3 squares[4] = vec3[](vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));
        float counts[4] = float[](0.0, 0.0, 0.0, 0.0);
        for (int y = -reach; y <= reach; y++) {
            for (int x = -reach; x <= reach; x++) {
                vec4 texel = texelFetch(picture, clamp(p + ivec2(x, y), ivec2(0), last), 0);
                if (isDrop(texel) || texel.a < 0.02) continue;  // Rain and snow get painted on top later
                vec3 color = toScreen(texel.rgb);
                if (x <= 0 && y <= 0) { sums[0] += color; squares[0] += color * color; counts[0]++; }
                if (x >= 0 && y <= 0) { sums[1] += color; squares[1] += color * color; counts[1]++; }
                if (x <= 0 && y >= 0) { sums[2] += color; squares[2] += color * color; counts[2]++; }
                if (x >= 0 && y >= 0) { sums[3] += color; squares[3] += color * color; counts[3]++; }
            }
        }
        vec3 result = vec3(0.0);
        float total = 0.0;
        for (int i = 0; i < 4; i++) {
            if (counts[i] == 0.0) continue;
            vec3 average = sums[i] / counts[i], uneven = abs(squares[i] / counts[i] - average * average);
            // All of them count a bit, so it doesn't jump from one to another
            float weight = 1.0 / (1.0 + pow(dot(uneven, vec3(1.0)) * 900.0, 3.0));
            result += average * weight;
            total += weight;
        }
        return total > 0.0 ? result / total : toScreen(center.rgb);
    }
`;

const brushShader = brushTools + /* glsl */`
    void main() {
        ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(picture, 0) - 1;
        // The plane needs a thinner brush, since it has the smallest parts
        vec3 result = brush(p, getCloseness(p) > 1.0 / 40.0 ? ${REACH.plane} : ${REACH.world});
        vec4 center = texelFetch(picture, p, 0);
        if (getFigure(center) == 2) result = mix(result, toScreen(center.rgb), 0.85);  // Or nobody could read the name tag
        // Lights of the jobs stay clear
        if (isMark(center)) result = mix(result, toScreen(getMarkColor(center, textureLod(picture, gl_FragCoord.xy / vec2(last + 1), 5.0).rgb)), clamp((1.0 - center.a) * 1.3, 0.0, 0.85));
        gl_FragColor = vec4(result, 1.0);
    }
`;

const paperTools = /* glsl */`
    float getPaper(vec2 p) {
        return noise(p * 0.55) * 0.5 + noise(p * 0.23 + 7.0) * 0.32 + noise(p * 0.07 + 3.0) * 0.18;
    }

    // Shaky edges
    vec2 getShake(vec2 p) {
        vec2 shake = vec2(noise(p * 0.045), noise(p * 0.045 + 40.0)) - 0.5;
        return shake + (vec2(noise(p * 0.16), noise(p * 0.16 + 90.0)) - 0.5) * 0.5;
    }
`;

const paintShader = paperTools + /* glsl */`
    uniform sampler2D patches;
    uniform vec2 screenSize;
    uniform vec3 place;
    uniform mat4 toView, toWorld;
    uniform float lightness, colorful, water, glow, pixels;     // pixels: of the screen for each one of the picture

    void main() {
        vec2 at = gl_FragCoord.xy / pixels, size = vec2(textureSize(patches, 0));
        vec2 uv = (at + getShake(gl_FragCoord.xy) * (getFigure(texelFetch(picture, ivec2(at), 0)) == 2 ? 0.5 : 2.4)) / size, next = 1.3 / size;
        vec3 color = texture2D(patches, uv).rgb;

        // The paint collects at the edges
        vec3 across = texture2D(patches, uv + vec2(next.x, 0.0)).rgb - texture2D(patches, uv - vec2(next.x, 0.0)).rgb;
        vec3 along = texture2D(patches, uv + vec2(0.0, next.y)).rgb - texture2D(patches, uv - vec2(0.0, next.y)).rgb;
        float edge = smoothstep(0.06, 0.4, length(across) + length(along));

        // Uneven paint. It stays where it is in the world
        float closeness = getCloseness(ivec2(at));
        vec4 inView = toView * vec4(gl_FragCoord.xy / screenSize * 2.0 - 1.0, 0.0, 1.0);
        vec3 ray = mat3(toWorld) * (inView.xyz / inView.w), direction = normalize(ray);
        bool isSky = closeness < 1.0001 / far;
        vec3 point = (toWorld * vec4(inView.xyz / inView.w / (-inView.z / inView.w) / closeness, 1.0)).xyz + place;
        vec2 spot = isSky ? direction.xz / (direction.y + 0.5) * 7.0 : (point.xz + point.y * 0.6) * 0.035;
        float blotch = noise(spot) * 0.6 + noise(spot * 2.7) * 0.4 - 0.5;

        // The sides of a hill are a bit more different from each other than in the real light
        if (!isSky) color = max(mix(toScreen(textureLod(picture, uv, 5.0).rgb), color, 1.4), 0.0);

        float rough = getPaper(gl_FragCoord.xy / max(pixels * 0.5, 1.0)) - 0.5;
        color = 1.0 - pow(1.0 - clamp(saturate3(color, colorful), 0.0, 1.0), vec3(lightness));
        // More paint is darker and more colorful, less of it lets the white paper shine through
        float paint = 1.0 + edge * 0.75 + blotch * 0.5 + rough * 0.55;
        color = pow(clamp(mix(color, vec3(1.0, 0.985, 0.95), water), 0.001, 1.0), vec3(paint));
        color = mix(color, color * vec3(0.9, 0.93, 1.06), edge * 0.6);

        // Lit windows are wet spots of yellow that run into the dark around them
        if (closeness < 1.0 / 40.0) {
            vec3 here = textureLod(picture, uv, 1.0).rgb, around = textureLod(picture, uv, 3.0).rgb;
            if (isSky) {
                // Stars are dots of white paint. The brush alone would wipe them away
                color = mix(color, vec3(1.0), smoothstep(0.04, 0.2, getLight(here) - getLight(around)) * glow * 0.85);
            } else if (!isMark(texelFetch(picture, ivec2(at), 0))) {
                // Yellow has a lot of green too, unlike red roofs. Fields are yellow as well, but not as bright
                float shine = max(min(here.r, here.g * 1.5) - here.b * 1.6 - 0.07, 0.0) * 6.0 + max(min(around.r, around.g * 1.5) - around.b * 1.6 - 0.07, 0.0) * 11.0;
                color = mix(color, vec3(1.0, 0.8, 0.42), clamp(shine * glow, 0.0, 0.92));
            }
        }
        vec4 drop = texelFetch(picture, ivec2(at), 0);
        if (isDrop(drop)) color = mix(color, vec3(0.97, 0.98, 1.0), clamp((drop.a - 1.0) * 1.1, 0.0, 0.75) * (0.7 + rough));
        gl_FragColor = vec4(color * vec3(1.0, 0.99, 0.965), 1.0);
    }
`;
// The compass and the map, see dashboard.js: the same in small
const MARGIN = 7;           // Around them, for their wobbly edges
const panelBrushShader = brushTools + /* glsl */`
    void main() {
        ivec2 p = ivec2(gl_FragCoord.xy);
        gl_FragColor = vec4(brush(p, 2), texelFetch(picture, p, 0).a);
    }
`;
const panelPaintShader = paperTools + /* glsl */`
    uniform sampler2D patches;
    uniform vec3 wash;
    uniform float lightness, colorful, water, glow;

    void main() {
        vec2 size = vec2(textureSize(patches, 0)), spot = gl_FragCoord.xy, next = 1.2 / size;
        vec2 inside = (vec2(fract(at.x * 2.0), at.y) - 0.5) * size.y, uv = at + getShake(spot) * 3.0 / size;
        vec4 texel = texture2D(patches, uv);
        vec3 color = texel.rgb;
        vec3 across = texture2D(patches, uv + vec2(next.x, 0.0)).rgb - texture2D(patches, uv - vec2(next.x, 0.0)).rgb;
        vec3 along = texture2D(patches, uv + vec2(0.0, next.y)).rgb - texture2D(patches, uv - vec2(0.0, next.y)).rgb;
        float edge = smoothstep(0.08, 0.5, length(across) + length(along));
        float rough = getPaper(spot) - 0.5, blotch = noise(spot * 0.05) * 0.6 + noise(spot * 0.13) * 0.4 - 0.5;

        bool isMap = at.x > 0.5;    // It has no light of the world on it, so it has to get darker at night itself
        color = 1.0 - pow(1.0 - clamp(saturate3(color, isMap ? 1.1 : colorful), 0.0, 1.0), vec3(isMap ? 1.05 : lightness + glow * 0.5));
        if (isMap) color *= mix(vec3(1.0), vec3(0.62, 0.7, 0.98), glow);
        color = pow(clamp(mix(color, vec3(1.0, 0.985, 0.95), water * 0.6), 0.001, 1.0), vec3(1.0 + edge * 0.6 + blotch * 0.45 + rough * 0.45));

        // They are on a piece of paper that's a bit bigger
        vec2 wobble = vec2(noise(spot * 0.06 + 20.0), noise(spot * 0.17 + 60.0)) - 0.5;
        float paper = 1.0 - smoothstep(-0.7, 0.7, length(inside) - size.y * 0.5 + 3.2 + wobble.x * 3.5 + wobble.y * 1.6);
        color = mix(wash * (1.0 + rough * 0.12), color, smoothstep(0.35, 0.65, texel.a));
        if (paper < 0.01) discard;
        gl_FragColor = vec4(color, paper);
    }
`;
const panelBrush = createMaterial(panelBrushShader, []);
const panelPaint = createMaterial(panelPaintShader, ['patches', 'wash', 'lightness', 'colorful', 'water', 'glow'], true);
const brush = createMaterial(brushShader, []);
const paint = createMaterial(paintShader, ['patches', 'screenSize', 'place', 'toView', 'toWorld', 'lightness', 'colorful', 'water', 'glow', 'pixels']);

//===============================================
// Drawing
//===============================================
const screenSize = new THREE.Vector2();
let patches = null, panelPatches = null, pixels = 2;

function createPatches() {
    const options = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    patches ??= createTarget(options);
    panelPatches ??= createTarget(options);
}

// See looks.js
export const watercolor = {
    sharpness: 1,
    setDetail: (pixelSize) => { pixels = Math.max(pixelSize / 2, 1); },
    draw: (renderer, scene, camera, place) => {
        createPatches();
        renderer.getDrawingBufferSize(screenSize);
        const width = Math.ceil(screenSize.x / pixels), height = Math.ceil(screenSize.y / pixels);
        drawPicture(renderer, scene, camera, width, height);
        patches.setSize(width, height);
        drawSheet(renderer, brush, camera, patches, {});
        drawSheet(renderer, paint, camera, null, {
            ...blendBySun(LOOKS), patches: patches.texture, screenSize, place, pixels,
            toView: camera.projectionMatrixInverse, toWorld: camera.matrixWorld
        });
    },
    prepare: (renderer) => {
        createPatches();
        prepareSheet(renderer, brush, patches);
        prepareSheet(renderer, panelBrush, panelPatches);
        prepareSheet(renderer, paint, null);
    },
    getPageColors: () => {
        const { wash, edge, ink } = blendBySun(PAGE);
        return { '--paper': toCss(wash), '--edge': toCss(edge), '--ink': toCss(ink) };
    },
    instruments: {
        pixelSize: 1,
        margin: MARGIN,
        font: HANDWRITING,
        material: panelPaint,
        filter: (renderer, picture) => {
            createPatches();
            panelPatches.setSize(picture.width, picture.height);
            filterPicture(renderer, panelBrush, picture, panelPatches);
            setUniforms(panelPaint, { ...blendBySun(LOOKS), patches: panelPatches.texture, wash: blendBySun(PAGE).wash });
        }
    }
};
