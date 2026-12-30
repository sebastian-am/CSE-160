import * as THREE from 'three';
import { camera } from './camera.js';
import { daylight } from './daylight.js';
import { loadCompass, updateCompass, drawLetters, getCompassFrame } from './compass.js';
import { getInstruments, ALL_INSTRUMENTS } from './looks.js';
import { mapCanvas, getMapVersion, updateMap, setMapSize, setMapStyle, getMapFrameColor } from './map.js';

// The compass and the map. They are drawn after the world, in a small picture of their own. Its pixels are
// as big as the ones of the world, but it has no outlines or haze. Other looks change it with their instruments,
// which can have:
// - pixelSize, margin (empty pixels around them), and font (for the letters of the compass, also makes the map smooth)
// - material: puts the small picture on the screen, and filter(renderer, picture): before that in every frame
// - or resize() and update(), if the look draws its own instead of this. See textHud.js and paperHud.js

//===============================================
// Configuration
//===============================================
const PIXEL_SIZE = 4;               // Screen pixels per pixel of the dashboard, like the world has at first
const RADIUS = { share: 0.088, min: 72, max: 96 };  // In screen pixels. share: of the window's height
const MARGIN = 16;                  // To the edges of the screen
const RIM_RADIUS = 0.983;           // Of the model
const PANEL_WIDTH = 244;            // The name of the next town, in the middle between them

// Where the middles of the compass and the map are, in screen pixels from the top left
const LAYOUTS = {
    top: (width, height, radius) => {
        const side = PANEL_WIDTH / 2 + 12 + radius;
        return [[width / 2 - side, MARGIN + radius], [width / 2 + side, MARGIN + radius]];
    },
    corners: (width, height, radius) => [[MARGIN + radius, height - MARGIN - radius], [width - MARGIN - radius, height - MARGIN - radius]],
    left: (width, height, radius) => [[MARGIN + radius, height - MARGIN - radius], [MARGIN * 1.6 + radius * 3, height - MARGIN - radius]]
};
export const DASHBOARD_LAYOUTS = Object.keys(LAYOUTS);

//===============================================
// Setup
//===============================================
// The small picture: the compass on the left half, the map on the right half. One unit = one pixel
const scene = new THREE.Scene();
const view = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 400);
view.position.z = 200;
const picture = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, samples: 4
});
const sun = new THREE.DirectionalLight(), sky = new THREE.HemisphereLight();
scene.add(sun, sun.target, sky);

// The two halves of it on the screen. One unit = one screen pixel, from the top left
const screen = new THREE.Scene();
const screenView = new THREE.OrthographicCamera(0, 1, 0, -1, -1, 1);
const plainMaterial = new THREE.MeshBasicMaterial({ map: picture.texture, alphaTest: 0.5, depthTest: false });
const halves = [0, 1].map((half) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const { uv } = geometry.attributes;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) + half) / 2);
    const mesh = new THREE.Mesh(geometry, plainMaterial);
    screen.add(mesh);
    return mesh;
});

let compass = null, map = null, mapTexture = null, frame = null;
let layout = 'top', isMapOn = true;

export async function createDashboard() {
    compass = await loadCompass();
    scene.add(compass);

    // The map gets a frame like the one of the compass
    mapTexture = new THREE.CanvasTexture(mapCanvas);
    Object.assign(mapTexture, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    const paper = new THREE.Mesh(new THREE.CircleGeometry(0.93, 48), new THREE.MeshBasicMaterial({ map: mapTexture }));
    paper.position.z = 0.04;
    frame = getCompassFrame();
    map = new THREE.Group();
    map.add(frame, paper);
    scene.add(map);
    map.userData.paper = paper;
    resizeDashboard();
}

export function chooseMapStyle(name) {
    setMapStyle(name);
    frame.material.color.set(getMapFrameColor());
}

export function showMap(isVisible) {
    isMapOn = isVisible;
    resizeDashboard();
}

export function setDashboardLayout(name) {
    layout = name;
    resizeDashboard();
}

export function resizeDashboard() {
    if (!compass) return;
    const { pixelSize = PIXEL_SIZE, margin = 0, font, material = plainMaterial, resize } = getInstruments();
    const { innerWidth: width, innerHeight: height } = window;
    // The number of pixels is odd, so there is one in the middle
    const size = Math.round((THREE.MathUtils.clamp(height * RADIUS.share, RADIUS.min, RADIUS.max) + margin * pixelSize) / pixelSize) * 2 + 1;
    const radius = size * pixelSize / 2;
    const isNarrow = width < PANEL_WIDTH + radius * 4 + 260;  // The menu button and the score need some space too
    const places = LAYOUTS[layout === 'top' && isNarrow ? 'corners' : layout](width, height, radius);
    if (resize) return resize(places, radius, isMapOn);

    picture.setSize(size * 2, size);
    Object.assign(view, { left: -size, right: size, top: size / 2, bottom: -size / 2 });
    view.updateProjectionMatrix();
    // The rim ends in the middle between two pixels, otherwise single ones would stick out of it
    const scale = (size / 2 - 0.8 - margin) / RIM_RADIUS;
    compass.scale.setScalar(scale);
    map.scale.setScalar(scale);
    compass.position.x = -size / 2;
    compass.userData.letters.scale.setScalar(size / 2 / scale);
    drawLetters(size, font, size / 2 - margin);
    map.position.x = size / 2;

    // A pixel of the map is exactly as big as one of the picture
    const mapSize = Math.round(scale * 0.93) * 2 - 1;
    map.userData.paper.scale.setScalar(mapSize / 2 / scale / 0.93);
    setMapSize(mapSize, Math.floor(scale * 0.85), font ? PIXEL_SIZE / pixelSize : 1);
    mapTexture.dispose();

    Object.assign(screenView, { right: width, bottom: -height });
    screenView.updateProjectionMatrix();
    halves.forEach((half, i) => {
        half.material = material;
        half.scale.set(size * pixelSize, size * pixelSize, 1);
        half.position.set(Math.round(places[i][0] - radius) + radius, -Math.round(places[i][1] - radius) - radius, 0);
    });
    map.visible = halves[1].visible = isMapOn;
}

//===============================================
// Every frame
//===============================================
const planeForward = new THREE.Vector3(), toCamera = new THREE.Quaternion();

// targets: the places to fly to, see jobs.js
export function updateDashboard(airplane, noiseOffset, targets, deltaTime) {
    if (!compass || !airplane) return;
    planeForward.set(0, 0, 1).applyQuaternion(airplane.quaternion);
    const heading = Math.atan2(planeForward.x, planeForward.z);
    updateCompass(heading, noiseOffset, targets, deltaTime);
    const { update } = getInstruments();
    if (update) return update(noiseOffset, heading, targets, getMapVersion());
    if (isMapOn && updateMap(noiseOffset, heading, targets)) mapTexture.needsUpdate = true;
    map.userData.paper.material.color.setScalar(1 - 0.45 * daylight.night);

    // The same light as in the world, from the same side
    toCamera.copy(camera.quaternion).invert();
    sun.position.copy(daylight.lightDirection).applyQuaternion(toCamera);
    sun.color.copy(daylight.colors.light);
    sun.intensity = daylight.lightPower;
    sky.position.set(0, 1, 0).applyQuaternion(toCamera);
    sky.color.copy(daylight.colors.sky);
    sky.groundColor.copy(daylight.colors.ground);
    sky.intensity = daylight.skyPower;
}

const oldColor = new THREE.Color();

// Get the shaders ready, also of the marks for jobs that are hidden at first
export function prepareDashboard(renderer) {
    renderer.setRenderTarget(picture);
    renderer.compile(scene, view);
    renderer.setRenderTarget(null);
    for (const { material = plainMaterial } of ALL_INSTRUMENTS) {
        halves[0].material = material;
        renderer.compile(screen, screenView);
    }
    halves[0].material = getInstruments().material ?? plainMaterial;
}

// Draws on top of what's already on the screen
export function drawDashboard(renderer) {
    const { resize, filter } = getInstruments();
    if (!compass || resize) return;
    renderer.getClearColor(oldColor);
    const oldAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(picture);
    renderer.clear();
    renderer.render(scene, view);
    renderer.setRenderTarget(null);
    filter?.(renderer, picture);
    renderer.setClearColor(oldColor, oldAlpha);

    renderer.autoClear = false;
    renderer.render(screen, screenView);
    renderer.autoClear = true;
}
