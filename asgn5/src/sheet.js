import * as THREE from 'three';
import { daylight } from './daylight.js';
import { getTargets } from './jobs.js';
import { figureTools } from './figures.js';

// What all looks except the pixel one need: the world is drawn into a picture, and then a shader
// draws that on a sheet that covers the whole screen

//===============================================
// Shaders
//===============================================
const LIGHTNESS = [0.2126, 0.7152, 0.0722];     // How bright red, green, and blue look

const vertexShader = /* glsl */`
    void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const panelVertexShader = /* glsl */`
    varying vec2 at;
    void main() {
        at = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

// Every look can use these
const tools = /* glsl */`
    uniform sampler2D picture, distances;
    uniform float near, far;
    uniform vec3 jobColors[3];

    // 1 / distance changes evenly along anything flat, so a flat hill seen from the side is no outline
    float getCloseness(ivec2 p) {
        return mix(1.0 / near, 1.0 / far, texelFetch(distances, clamp(p, ivec2(0), textureSize(distances, 0) - 1), 0).r);
    }

    float getLight(vec3 color) {
        return pow(clamp(dot(color, vec3(${LIGHTNESS.join(', ')})), 0.0, 1.0), 0.4545);
    }

    vec3 toScreen(vec3 color) { return pow(clamp(color, 0.0, 1.0), vec3(0.4545)); }

    vec3 saturate3(vec3 color, float amount) {
        return max(mix(vec3(dot(color, vec3(${LIGHTNESS.join(', ')}))), color, amount), 0.0);
    }

    // Raindrops and snowflakes have an alpha above 1 (see weather.js), and the lights of the jobs
    // have one below 1 (see glowing() in jobs.js)
    bool isDrop(vec4 texel) { return texel.a > 1.12; }
    bool isMark(vec4 texel) { return texel.a < 0.92; }

    ${figureTools}
    // Next to the pilot or the companion, and behind them. That's where their outlines go
    bool isBehindFigure(ivec2 p) {
        int own = getFigure(texelFetch(picture, p, 0));
        float closeness = getCloseness(p);
        for (int i = 0; i < 4; i++) {
            ivec2 q = clamp(p + ivec2[](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1))[i], ivec2(0), textureSize(picture, 0) - 1);
            int other = getFigure(texelFetch(picture, q, 0));
            float there = getCloseness(q);
            if (other != 0 && other != own && there > closeness && there > 1.0 / 26.0) return true;
        }
        return false;
    }

    // The color of a light without what's behind it. It has two sides, so that shines through twice. What's left
    // is only about right, so it's the color of the job that's the most like it, or the white of the landing sight
    vec3 getMarkColor(vec4 texel, vec3 behind) {
        float seeThrough = 0.5 + 0.5 * texel.a;
        vec3 color = max(texel.rgb - behind * seeThrough * seeThrough * 0.7, texel.rgb * 0.3);
        if (min(min(color.r, color.g), color.b) > max(max(color.r, color.g), color.b) * 0.6) return vec3(1.0);
        vec3 best = jobColors[0];
        float most = -1.0;
        for (int i = 0; i < 3; i++) {
            float likeness = dot(normalize(color), normalize(jobColors[i]));
            if (likeness > most) { most = likeness; best = jobColors[i]; }
        }
        return best;
    }

    float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
    }

    float noise(vec2 p) {
        vec2 cell = floor(p), f = p - cell;
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x), mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), f.x), f.y);
    }
`;

const jobColors = [0, 1, 2].map(() => new THREE.Color(1, 1, 1));

// names: of the uniforms, on top of the ones in tools. isPanel: for the compass and the map, not for the whole
// screen. at is the place on the picture then
export function createMaterial(fragmentShader, names, isPanel = false) {
    const all = ['picture', 'distances', 'near', 'far', 'jobColors', ...names];
    return new THREE.ShaderMaterial({
        vertexShader: isPanel ? panelVertexShader : vertexShader, fragmentShader: tools + (isPanel ? 'varying vec2 at;\n' : '') + fragmentShader,
        depthTest: false, depthWrite: false, transparent: isPanel,
        uniforms: Object.fromEntries(all.map(name => [name, { value: name === 'jobColors' ? jobColors : null }]))
    });
}

export function setUniforms(material, values) {
    for (const [name, value] of Object.entries(values)) material.uniforms[name].value = value;
}

//===============================================
// The picture
//===============================================
export const createTarget = options => new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...options
});

let picture = null;

export function drawPicture(renderer, scene, camera, width, height) {
    // The small versions of it show what it looks like around a place
    picture ??= createTarget({ depthTexture: new THREE.DepthTexture(1, 1), generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    picture.setSize(width, height);
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
}

//===============================================
// The sheet
//===============================================
const screenView = new THREE.Camera(), screen = new THREE.Scene();
const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
sheet.frustumCulled = false;
screen.add(sheet);

let lastTargets = null;

function updateJobColors() {
    const targets = getTargets();
    if (targets === lastTargets) return;
    lastTargets = targets;
    if (targets.length) jobColors.forEach((color, i) => color.set(targets[Math.min(i, targets.length - 1)].color));
}

// target: null = the screen
export function drawSheet(renderer, material, camera, target, values) {
    updateJobColors();
    setUniforms(material, { picture: picture.texture, distances: picture.depthTexture, near: camera.near, far: camera.far, jobColors, ...values });
    sheet.material = material;
    renderer.setRenderTarget(target);
    renderer.render(screen, screenView);
}

// Puts a picture through a shader. source: { texture }
export function filterPicture(renderer, material, source, target) {
    material.uniforms.picture.value = source.texture;
    sheet.material = material;
    renderer.setRenderTarget(target);
    renderer.render(screen, screenView);
    renderer.setRenderTarget(null);
}

// Gets a shader ready, so turning its look on is no hitch
export function prepareSheet(renderer, material, target) {
    sheet.material = material;
    renderer.setRenderTarget(target);
    renderer.compile(screen, screenView);
    renderer.setRenderTarget(null);
}

//===============================================
// Settings for the time of day
//===============================================
// steps: what it looks like for each height of the sun, { sun, ...values }, from low to high. Numbers, colors,
// and lists of colors get blended in between, like the colors in daylight.js
export function blendBySun(steps) {
    const sun = daylight.sunDirection.y;
    let next = steps.findIndex(step => step.sun > sun);
    if (next < 0) next = steps.length - 1;
    next = Math.max(next, 1);
    const from = steps[next - 1], to = steps[next];
    const amount = THREE.MathUtils.clamp((sun - from.sun) / (to.sun - from.sun), 0, 1);
    const blend = (a, b) => {
        if (Array.isArray(a)) return a.map((value, i) => blend(value, b[i]));
        return a.isColor ? a.clone().lerp(b, amount) : THREE.MathUtils.lerp(a, b, amount);
    };
    return Object.fromEntries(Object.keys(from).filter(name => name !== 'sun').map(name => [name, blend(from[name], to[name])]));
}

// The colors of the shaders are already the ones of the screen
export const toCss = ({ r, g, b }) => `rgb(${[r, g, b].map(value => Math.round(THREE.MathUtils.clamp(value, 0, 1) * 255)).join()})`;
