import * as THREE from 'three';
import { weather, applyWeather } from './weather.js';

//===============================================
// Configuration
//===============================================
const DAY_LENGTH = 480;          // Seconds for a whole day and night
const NIGHT_SPEED = 1.7;         // Nights go by faster than days
const FAST_FORWARD = 25;         // How much faster time runs while T is held
const START_TIME = 0.385;        // Mid-morning (0 = midnight, 0.5 = noon)
export const FOG_DENSITY = 0.003;

const SHADOW_REACH = 170;        // Shadows are drawn this far around the plane
const SHADOW_MAP_SIZE = 2048;

// What everything looks like for each height of the sun, blended in between
// (-1 = straight below, 0 = on the horizon, 1 = straight above)
const LOOKS = [
    {   // Night, bright enough to still see where you're flying
        sun: -0.30, zenith: 0x0d1638, middle: 0x1c2c5c, haze: 0x3a4d7c, glow: 0x000000, sunDisc: 0x000000,
        cloudLit: 0x6c80b4, cloudShade: 0x2e3e6e, light: 0xa9c0ff, lightPower: 1.5,
        sky: 0x7f9ae0, ground: 0x3a405c, skyPower: 1.55
    },
    {   // Dusk
        sun: -0.09, zenith: 0x24315f, middle: 0x5a5688, haze: 0x8a7394, glow: 0x7a3a2a, sunDisc: 0x000000,
        cloudLit: 0xc98f9c, cloudShade: 0x5a5584, light: 0xffa070, lightPower: 0,
        sky: 0x9a9bd8, ground: 0x5a4c58, skyPower: 1.6
    },
    {   // Sunset
        sun: 0.04, zenith: 0x47659f, middle: 0xb0899f, haze: 0xe0a488, glow: 0xff7a35, sunDisc: 0xffb060,
        cloudLit: 0xffc9a0, cloudShade: 0x9a7796, light: 0xff9a55, lightPower: 1.9,
        sky: 0xb9b2e0, ground: 0x7d6256, skyPower: 1.45
    },
    {   // Golden hour
        sun: 0.24, zenith: 0x4c7dba, middle: 0x92b0cf, haze: 0xcdbfae, glow: 0x8a5a2a, sunDisc: 0xffe0a0,
        cloudLit: 0xfff0dc, cloudShade: 0xaab4c8, light: 0xffcf95, lightPower: 2.7,
        sky: 0xb8cdf5, ground: 0x857660, skyPower: 1.4
    },
    {   // Day
        sun: 0.5, zenith: 0x4f86c2, middle: 0x86aed6, haze: 0xa3b9cd, glow: 0x1c1812, sunDisc: 0xfff2d0,
        cloudLit: 0xf6f9fc, cloudShade: 0xa9c3df, light: 0xffe6c4, lightPower: 2.75,
        sky: 0xb4d2ff, ground: 0x857660, skyPower: 1.4
    }
];
const COLOR_NAMES = Object.keys(LOOKS[0]).filter(name => name !== 'sun' && !name.endsWith('Power'));
for (const look of LOOKS) {
    for (const name of COLOR_NAMES) look[name] = new THREE.Color(look[name]);
}

//===============================================
// State
//===============================================
// The current look. Other files read this
export const daylight = {
    time: START_TIME,
    night: 0,                                  // 0 during the day, 1 at night
    sunDirection: new THREE.Vector3(),
    lightDirection: new THREE.Vector3(),       // Of the sun or the moon, whichever is up
    colors: Object.fromEntries(COLOR_NAMES.map(name => [name, new THREE.Color()])),
    lightPower: 0,
    skyPower: 0,
    paused: false
};

let sunLight = null;
let skyLight = null;

// The sun rises on one side, passes high over the plane, and sets on the other
const EAST = new THREE.Vector3(-0.88, 0, -0.47).normalize();
const NOON = new THREE.Vector3(0.24, 0.87, -0.43).normalize();

// Shadows end at the edge of their map. Fade them out there instead of cutting them off
const SHADOW_RESULT = 'return mix( 1.0, shadow, shadowIntensity );';
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(SHADOW_RESULT, `
    vec2 shadowEdge = abs( shadowCoord.xy * 2.0 - 1.0 );
    return mix( 1.0, shadow, shadowIntensity * ( 1.0 - smoothstep( 0.75, 1.0, max( shadowEdge.x, shadowEdge.y ) ) ) );
`);

//===============================================
// Main Functions
//===============================================
export function createDaylight(scene, renderer) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // The pixel shader draws the scene twice per frame, but the shadows are only needed once
    renderer.shadowMap.autoUpdate = false;

    sunLight = new THREE.DirectionalLight();
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    sunLight.shadow.bias = -0.0006;
    sunLight.shadow.normalBias = 0.35;
    Object.assign(sunLight.shadow.camera, {
        left: -SHADOW_REACH, right: SHADOW_REACH, top: SHADOW_REACH, bottom: -SHADOW_REACH, near: 1, far: 900
    });
    scene.add(sunLight, sunLight.target);

    skyLight = new THREE.HemisphereLight();
    scene.add(skyLight);

    scene.background = new THREE.Color();
    scene.fog = new THREE.FogExp2(0xffffff, FOG_DENSITY);
    calculateLook();
}

export function toggleFog(scene) {
    scene.fog = scene.fog ? null : new THREE.FogExp2(daylight.colors.haze, FOG_DENSITY);
}

// Work out where the sun is and blend the two closest looks
function calculateLook() {
    const angle = (daylight.time - 0.25) * Math.PI * 2;
    daylight.sunDirection.copy(EAST).multiplyScalar(Math.cos(angle)).addScaledVector(NOON, Math.sin(angle)).normalize();

    const sun = daylight.sunDirection.y;
    let i = 0;
    while (i < LOOKS.length - 2 && sun > LOOKS[i + 1].sun) i++;
    const from = LOOKS[i], to = LOOKS[i + 1];
    const t = THREE.MathUtils.clamp((sun - from.sun) / (to.sun - from.sun), 0, 1);

    for (const name of COLOR_NAMES) daylight.colors[name].lerpColors(from[name], to[name], t);
    daylight.lightPower = THREE.MathUtils.lerp(from.lightPower, to.lightPower, t);
    daylight.skyPower = THREE.MathUtils.lerp(from.skyPower, to.skyPower, t);
    daylight.night = 1 - THREE.MathUtils.smoothstep(sun, -0.2, 0.02);
}

const { lightDirection } = daylight, right = new THREE.Vector3(), up = new THREE.Vector3();
const center = new THREE.Vector3();

export function updateDaylight(scene, renderer, noiseOffset, forward, deltaTime, isFastForward) {
    if (!daylight.paused || isFastForward) {
        const speed = (isFastForward ? FAST_FORWARD : 1) * (daylight.sunDirection.y < -0.05 ? NIGHT_SPEED : 1);
        daylight.time = (daylight.time + deltaTime * speed / DAY_LENGTH) % 1;
    }
    calculateLook();
    applyWeather(daylight);

    const { colors } = daylight;
    scene.background.copy(colors.haze);
    if (scene.fog) {
        scene.fog.color.copy(colors.haze);
        scene.fog.density = FOG_DENSITY * weather.fog;
    }
    skyLight.color.copy(colors.sky);
    skyLight.groundColor.copy(colors.ground);
    skyLight.intensity = daylight.skyPower;
    sunLight.color.copy(colors.light);
    sunLight.intensity = daylight.lightPower;

    // At dusk the light fades to nothing, and that's when it switches from the sun to the moon
    lightDirection.copy(daylight.sunDirection);
    if (lightDirection.y < LOOKS[1].sun) lightDirection.negate();
    lightDirection.y = Math.max(lightDirection.y, 0.12);  // Endless shadows look like glitches
    lightDirection.normalize();

    // Center the shadows a bit ahead of the plane. They move in whole shadow pixels compared to
    // the ground, otherwise their edges would crawl while flying
    center.copy(forward).setY(0).multiplyScalar(60);
    center.x += noiseOffset.x;
    center.y = noiseOffset.y - 20;
    center.z += noiseOffset.z;
    right.set(0, 1, 0).cross(lightDirection).normalize();
    up.crossVectors(lightDirection, right);
    const pixel = SHADOW_REACH * 2 / SHADOW_MAP_SIZE;
    for (const axis of [right, up]) {
        const position = center.dot(axis);
        center.addScaledVector(axis, Math.round(position / pixel) * pixel - position);
    }
    sunLight.target.position.set(center.x - noiseOffset.x, center.y - noiseOffset.y, center.z - noiseOffset.z);
    sunLight.position.copy(sunLight.target.position).addScaledVector(lightDirection, 450);
    renderer.shadowMap.needsUpdate = true;
}
