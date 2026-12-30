import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { REGIONS, FROZEN, createWeights, getRegionWeights, mixColor } from './regions.js';
import { playSound } from './sound.js';

//===============================================
// Configuration
//===============================================
const CALM_START = 50;               // Seconds of clear sky at the start of a game
const DURATION = [70, 140];          // How long each kind of weather lasts
const BLEND_SPEED = 0.22, QUICK_BLEND_SPEED = 0.9;  // The quick one is for the R key

// overcast: how gray the sky is. darkness: how much light is missing. fog: compared to a clear day.
// rain, snow, and sand: how much is in the air. wind: how much it's blown sideways
const CLEAR = { overcast: 0, darkness: 0, fog: 1, rain: 0, snow: 0, sand: 0, wind: 0.15 };
const KINDS = {
    clear: { ...CLEAR, label: 'Clear skies' },
    cloudy: { ...CLEAR, label: 'Cloudy', overcast: 0.8, darkness: 0.1, fog: 1.1, wind: 0.25 },
    rain: { ...CLEAR, label: 'Rain', overcast: 0.95, darkness: 0.22, fog: 1.45, rain: 0.6, wind: 0.3 },
    storm: { ...CLEAR, label: 'Thunderstorm', overcast: 1, darkness: 0.45, fog: 1.6, rain: 1, wind: 0.8 },
    fog: { ...CLEAR, label: 'Fog', overcast: 0.75, darkness: -0.04, fog: 2.5, wind: 0 },
    snow: { ...CLEAR, label: 'Snow', overcast: 0.75, darkness: 0, fog: 1.5, snow: 0.5, wind: 0.15 },
    blizzard: { ...CLEAR, label: 'Blizzard', overcast: 1, darkness: 0.06, fog: 2.3, snow: 1, wind: 1 },
    sandstorm: { ...CLEAR, label: 'Sandstorm', overcast: 0.3, darkness: 0.1, fog: 2.4, sand: 1, wind: 1 }
};
const NUMBERS = Object.keys(CLEAR);

const LIGHTNING = { INTERVAL: [3.5, 11], DISTANCE: [170, 420] };
const RAINBOW_TIME = 55;             // Seconds a rainbow stays after the rain

//===============================================
// State
//===============================================
// The current weather, somewhere between two kinds while it's changing. Other files read this
export const weather = {
    ...CLEAR,
    kind: 'clear',
    flash: 0,       // 1 at the moment of a lightning strike
    rainbow: 0,
    aurora: 0,
    waterColor: new THREE.Color()
};

const weights = createWeights();     // How much of each region there is where the plane is
let currentCell = null;
let mode = 'on';                     // 'on': it changes by itself. 'off': always clear. Or a kind that stays
let timeLeft = CALM_START;
let blendSpeed = BLEND_SPEED;
let nextStrike = 0;
let rainbowLeft = 0;
let titleTimer = 0;
const thunder = [];                  // Seconds until each rumble arrives

const between = ([min, max]) => min + Math.random() * (max - min);

//===============================================
// Rain, snow, and sand
//===============================================
// Each one is a box of drops around the camera. Drops that leave the box on one side come back in on
// the other, so a few thousand are enough for the whole world. The shader does all of the moving
const DROPS = {
    rain: { count: 4200, box: [64, 46, 64], fall: 44, blow: 14, width: 0.04, stretch: 0.028, opacity: 0.42, swirl: 0 },
    snow: { count: 6500, box: [54, 40, 54], fall: 5, blow: 24, width: 0.11, stretch: 0.004, opacity: 0.95, swirl: 0.7 },
    sand: { count: 3200, box: [60, 34, 60], fall: 1.5, blow: 46, width: 0.05, stretch: 0.03, opacity: 0.5, swirl: 0.3 }
};
const WIND_DIRECTION = new THREE.Vector3(0.82, 0, -0.57);
const PIXEL = 0.0046;  // Width of one big pixel, for each unit of distance. Thinner drops would flicker

const vertexShader = /* glsl */`
    attribute vec4 seed;
    uniform vec3 box, shift, motion;
    uniform float width, stretch, amount, swirl, time;
    varying float strength;

    void main() {
        vec3 place = seed.xyz * box + shift;
        place += swirl * vec3(sin(time * 1.3 + seed.w * 40.0), 0.0, cos(time * 1.1 + seed.w * 70.0));
        place = mod(place, box) - box * 0.5;
        float away = length(place);

        // A quad that points along the way the drop moves and always faces the camera
        float size = max(width, away * ${PIXEL}) * (amount > 0.0 ? 1.0 : 0.0);
        float speed = length(motion);
        vec3 along = motion / max(speed, 0.001);
        vec3 across = normalize(cross(along, place) + vec3(0.0001, 0.0, 0.0));
        vec3 corner = place + across * position.x * size + along * position.y * max(size, speed * stretch);

        strength = smoothstep(1.5, 5.0, away) * (1.0 - smoothstep(0.36, 0.5, away / box.x));
        gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + corner, 1.0);
    }
`;
const fragmentShader = /* glsl */`
    uniform vec3 color;
    uniform float opacity;
    varying float strength;
    void main() {
        gl_FragColor = vec4(color, opacity * strength);
    }
`;

const drops = {};

function createDrops(scene, name) {
    const { count, box, width, stretch, opacity, swirl } = DROPS[name];
    const geometry = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(count * 4).map(() => Math.random()), 4));
    const material = new THREE.ShaderMaterial({
        vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        // Looks like normal blending, but the alpha adds up to more than 1. That's how ascii.js knows where drops are
        blending: THREE.CustomBlending, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
        uniforms: {
            box: { value: new THREE.Vector3(...box) }, shift: { value: new THREE.Vector3() }, motion: { value: new THREE.Vector3(0, -1, 0) },
            width: { value: width }, stretch: { value: stretch }, opacity: { value: opacity }, swirl: { value: swirl },
            amount: { value: 0 }, time: { value: 0 }, color: { value: new THREE.Color() }
        }
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    mesh.userData.noOutline = true;
    scene.add(mesh);
    return { mesh, uniforms: material.uniforms, travel: new THREE.Vector3() };
}

const velocity = new THREE.Vector3(), cameraWorld = new THREE.Vector3();
const DROP_COLORS = { rain: new THREE.Color(0.75, 0.85, 1), snow: new THREE.Color(1, 1, 1.03), sand: new THREE.Color(0.85, 0.55, 0.27) };

function updateDrops(name, camera, noiseOffset, planeVelocity, brightness, deltaTime) {
    const { count, fall, blow } = DROPS[name];
    const { mesh, uniforms, travel } = drops[name];
    const amount = weather[name] > 0.004 ? weather[name] : 0;
    uniforms.amount.value = amount;
    // At least one, so the graphics card has the shader ready before it's needed
    mesh.geometry.instanceCount = Math.max(Math.round(count * amount), 1);
    if (!amount) return;

    velocity.copy(WIND_DIRECTION).multiplyScalar(blow * weather.wind);
    velocity.y = -fall;
    travel.addScaledVector(velocity, deltaTime);
    cameraWorld.copy(camera.position).add(noiseOffset);
    for (const axis of ['x', 'y', 'z']) {
        const size = uniforms.box.value[axis];
        travel[axis] %= size;
        uniforms.shift.value[axis] = (travel[axis] - cameraWorld[axis] % size + size * 3) % size;
    }
    // How the drops move as seen from the plane
    uniforms.motion.value.copy(velocity).sub(planeVelocity);
    uniforms.time.value += deltaTime;
    uniforms.color.value.copy(DROP_COLORS[name]).multiplyScalar(brightness);
}

//===============================================
// Lightning
//===============================================
let bolt = null;

function createBolt(scene) {
    const parts = [];
    const from = new THREE.Vector3(), to = new THREE.Vector3(), middle = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const addPath = (x, y, z, bottom, width) => {
        from.set(x, y, z);
        while (from.y > bottom) {
            to.set(from.x + (Math.random() - 0.5) * 16, from.y - 7 - Math.random() * 9, from.z + (Math.random() - 0.5) * 16);
            const piece = new THREE.BoxGeometry(width, from.distanceTo(to) + width * 0.5, width);
            piece.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, middle.copy(to).sub(from).normalize()));
            piece.translate(...middle.copy(from).lerp(to, 0.5).toArray());
            parts.push(piece);
            from.copy(to);
        }
    };
    addPath(0, 125, 0, -36, 1.5);
    for (const i of [2, 5]) {
        parts[i].computeBoundingBox();
        const { x, y, z } = parts[i].boundingBox.getCenter(new THREE.Vector3());
        addPath(x, y, z, y - 38, 0.8);
    }
    bolt = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.7, 3.4), fog: false }));
    bolt.name = 'lightning';
    bolt.userData = { place: new THREE.Vector3(), noOutline: true };
    bolt.scale.setScalar(0.0001);
    scene.add(bolt);
}

function updateLightning(noiseOffset, forward, deltaTime) {
    weather.flash *= Math.exp(-5.5 * deltaTime);
    if (weather.kind === 'storm' && weather.rain > 0.6) {
        nextStrike -= deltaTime;
        if (nextStrike <= 0) {
            nextStrike = between(LIGHTNING.INTERVAL);
            weather.flash = 1;
            const distance = between(LIGHTNING.DISTANCE);
            const angle = Math.atan2(forward.x, forward.z) + (Math.random() - 0.5) * 2.4;
            bolt.userData.place.set(noiseOffset.x + Math.sin(angle) * distance, 0, noiseOffset.z + Math.cos(angle) * distance);
            bolt.rotation.y = Math.random() * 6;
            thunder.push({ wait: distance * 3 / 340, volume: 1.2 - distance / 500 });  // Sound is slower than light
        }
    }
    bolt.position.copy(bolt.userData.place).sub(noiseOffset);
    bolt.scale.setScalar(weather.flash > 0.35 ? 1 : 0.0001);

    for (const rumble of thunder) rumble.wait -= deltaTime;
    while (thunder.length && thunder[0].wait <= 0) playSound('thunder', thunder.shift().volume);
}

//===============================================
// Choosing the weather
//===============================================
function changeWeather(kind, isQuick = false) {
    const wasRaining = weather.kind === 'rain' || weather.kind === 'storm';
    if (wasRaining && (kind === 'clear' || kind === 'cloudy')) rainbowLeft = RAINBOW_TIME;
    weather.kind = kind;
    timeLeft = between(DURATION);
    blendSpeed = isQuick ? QUICK_BLEND_SPEED : BLEND_SPEED;
    nextStrike = 2;
}

function chooseWeather(chances) {
    // Something else than now, unless nothing else happens here
    const options = Object.entries(chances).filter(([kind]) => kind !== weather.kind);
    let pick = Math.random() * options.reduce((sum, [, chance]) => sum + chance, 0);
    for (const [kind, chance] of options) {
        pick -= chance;
        if (pick <= 0) return kind;
    }
    return 'clear';
}

// Bad weather for a rescue, if this region has some. Returns if there is
const ROUGH = ['storm', 'blizzard', 'sandstorm'];
export function sendStorm() {
    const kind = ROUGH.find(kind => kind in REGIONS[currentCell?.type ?? 0].weather);
    if (mode !== 'on' || !kind) return false;
    if (weather.kind !== kind) changeWeather(kind);
    return true;
}
export const isStormy = () => ROUGH.includes(weather.kind) && weather.wind > 0.5;

export const WEATHER_KINDS = Object.keys(KINDS);
export const isWeatherOn = () => mode !== 'off';

// 'on', 'off', or a kind of weather that stays until it's changed again. Returns its name
export function setWeather(newMode) {
    mode = newMode;
    if (mode === 'on') changeWeather(chooseWeather(REGIONS[currentCell?.type ?? 0].weather), true);
    else changeWeather(mode === 'off' ? 'clear' : mode, true);
    return KINDS[weather.kind].label;
}

// Go to the next kind of weather that this region has. Returns its name
export function nextWeather() {
    mode = 'on';
    const kinds = Object.keys(REGIONS[currentCell?.type ?? 0].weather);
    changeWeather(kinds[(kinds.indexOf(weather.kind) + 1) % kinds.length], true);
    return KINDS[weather.kind].label;
}

function enterRegion(cell) {
    currentCell = cell;
    const title = document.getElementById('regionTitle');
    title.textContent = cell.title;
    title.classList.add('visible');
    clearTimeout(titleTimer);
    titleTimer = setTimeout(() => title.classList.remove('visible'), 4200);
    // No snow in the desert
    if (mode === 'on' && !(weather.kind in REGIONS[cell.type].weather)) changeWeather(chooseWeather(REGIONS[cell.type].weather));
}

//===============================================
// Main Functions
//===============================================
export function createWeather(scene) {
    for (const name of Object.keys(DROPS)) drops[name] = createDrops(scene, name);
    createBolt(scene);
}

export function resetWeather() {
    const kind = mode === 'on' || mode === 'off' ? 'clear' : mode;
    Object.assign(weather, KINDS[kind], { kind, flash: 0, rainbow: 0, aurora: 0 });
    timeLeft = CALM_START;
    rainbowLeft = 0;
    currentCell = null;
    thunder.length = 0;
}

const blend = (from, to, speed, deltaTime) => THREE.MathUtils.lerp(from, to, 1 - Math.exp(-speed * deltaTime));

// night: 0 to 1. planeVelocity: in units per second
export function updateWeather(camera, noiseOffset, planeVelocity, forward, night, isFlying, deltaTime) {
    const cell = getRegionWeights(noiseOffset.x, noiseOffset.z, weights);
    if (isFlying && cell !== currentCell && weights[cell.type] > 0.7) enterRegion(cell);

    timeLeft -= deltaTime;
    if (timeLeft <= 0 && mode === 'on') changeWeather(chooseWeather(REGIONS[cell.type].weather));
    for (const name of NUMBERS) weather[name] = blend(weather[name], KINDS[weather.kind][name], blendSpeed, deltaTime);

    rainbowLeft -= deltaTime;
    const hasRainbow = rainbowLeft > 0 && weather.overcast < 0.85;
    weather.rainbow = blend(weather.rainbow, hasRainbow ? 1 - night : 0, 0.25, deltaTime);
    weather.aurora = weights[FROZEN] * night * (1 - weather.overcast);
    mixColor(weights, region => region.water, weather.waterColor);

    const brightness = THREE.MathUtils.lerp(0.95, 0.32, night) * (1 - weather.darkness * 0.5) + weather.flash * 0.6;
    for (const name of Object.keys(DROPS)) updateDrops(name, camera, noiseOffset, planeVelocity, brightness, deltaTime);
    updateLightning(noiseOffset, forward, deltaTime);
}

// The air has a different color in each region, compared to the mountains
const NORMAL_HAZE = REGIONS[0].haze;
const AIR = new Map(REGIONS.map(region => [region, new THREE.Color(1, 1, 1).lerp(
    new THREE.Color(region.haze.r / NORMAL_HAZE.r, region.haze.g / NORMAL_HAZE.g, region.haze.b / NORMAL_HAZE.b), region.hazeAmount)]));
const SAND_AIR = new THREE.Color(1.35, 0.95, 0.55);
const GRAY_AIR = new THREE.Color(0.95, 1, 1.07);
const FLASH = new THREE.Color(0.3, 0.34, 0.42);
// How bright each part of an overcast sky is, compared to the haze
const OVERCAST = { zenith: 0.7, middle: 0.85, haze: 1, cloudLit: 1.02, cloudShade: 0.66 };

const air = new THREE.Color(), gray = new THREE.Color(), white = new THREE.Color(1, 1, 1);

// Change the look of the day (from daylight.js) to fit the region and the weather
export function applyWeather(look) {
    const { colors } = look;
    mixColor(weights, region => AIR.get(region), air);
    colors.haze.multiply(air);
    colors.middle.multiply(air.lerp(white, 0.5));

    const brightness = (colors.haze.r * 0.21 + colors.haze.g * 0.72 + colors.haze.b * 0.07) * (1 - weather.darkness);
    const tint = Math.max(weather.overcast, weather.sand * 0.92);
    for (const name of Object.keys(OVERCAST)) {
        gray.copy(GRAY_AIR).lerp(SAND_AIR, weather.sand).multiplyScalar(brightness * OVERCAST[name]);
        colors[name].lerp(gray, tint);
        colors[name].r += FLASH.r * weather.flash;
        colors[name].g += FLASH.g * weather.flash;
        colors[name].b += FLASH.b * weather.flash;
    }
    colors.glow.multiplyScalar(1 - tint);
    colors.sunDisc.multiplyScalar(1 - tint);
    look.lightPower *= 1 - tint * 0.62;
    look.skyPower = look.skyPower * (1 + tint * 0.22 - weather.darkness * 0.45) + weather.flash * 2.2;
}
