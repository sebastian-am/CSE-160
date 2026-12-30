// Sebastian Morgese
// smorgese@ucsc.edu

//===============================================
// Imports
//===============================================
import * as THREE from 'three';
import { camera, initControls, updateCamera, toggleFreeCamera, setCameraEnabled, resetChase } from './camera.js';
import { createSkybox, updateSkybox } from './skybox.js';
import { createDaylight, updateDaylight, toggleFog, daylight, FOG_DENSITY } from './daylight.js';
import { createWeather, updateWeather, resetWeather, nextWeather, setWeather, isWeatherOn, WEATHER_KINDS, weather } from './weather.js';
import { 
    loadAirplane, 
    handleRollAndYaw, 
    handlePitch, 
    updateHeadlight, 
    applyRotations,
    updateParts,
    maxRoll, 
    maxPitch, 
    moveSpeed,
    getCurrentRoll,
    setCurrentRoll,
    getCurrentPitch,
    setCurrentPitch,
    getCurrentYaw,
    setCurrentYaw,
    setCurrentYawRate
} from './airplane.js';
import { updateTerrain, createTerrainPlane, calculateTerrainHeight, toggleChunkEdges, updateChunkEdgesPosition, resetTerrainChunks, rebuildTerrain, updateDetail, hideFarTrees, FLIGHT_SPEED } from './terrain.js';
import { REGIONS, START_HEIGHT, WATER_LEVEL, findRegionPlace } from './regions.js';
import { updateWater } from './water.js';
import { hitsBuilding, updateTowns, findTownOfSize, TOWN_SIZES } from './towns.js';
import { updateTownLights } from './buildings.js';
import { createDeliveries, updateDeliveries, dropPackage, resetDeliveries, getAim, getDeliverySummary } from './deliveries.js';
import { updateJobTexts, startJob, forgetJob, getTargets, JOBS, JOB_KINDS } from './jobs.js';
import { updateStamps, setStampPictures, showAlbum, isAlbumOpen } from './stamps.js';
import { drawStampPictures } from './stampPictures.js';
import { figureTools } from './figures.js';
import { nameTools, nameUniforms, placeLetters } from './nameTag.js';
import { COMPANION_NAMES, chooseCompanion, getCompanionLabel, getNextCompanion } from './companions.js';
import { showToast } from './hud.js';
import { toggleSound, updateSound, playSound } from './sound.js';
import { createCommandLine, openCommandLine, closeCommandLine } from './commands.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPixelatedPass } from 'three/addons/postprocessing/RenderPixelatedPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOOK_NAMES, LOOK_LABELS, getNextLook, setLook, getSharpness, setLookDetail, drawLook, prepareLooks } from './looks.js';
import { initializeClouds, updateClouds, resetClouds, tintClouds } from './clouds.js';
import { createBirds, updateBirds, resetBirds } from './birds.js';
import { updateTrail, clearTrail, fadeOutTrail } from './planeTrail.js';
import { createDashboard, updateDashboard, prepareDashboard, drawDashboard, resizeDashboard, setDashboardLayout, chooseMapStyle, showMap, DASHBOARD_LAYOUTS } from './dashboard.js';
import { MAP_STYLES } from './map.js';
import { createExplosion, createSplash, updateExplosion, clearExplosion, getExplosionShake } from './explosion.js';

//===============================================
// Global Variables
//===============================================
/** @type {THREE.Scene} */ let scene;
/** @type {THREE.WebGLRenderer} */ let renderer;
/** @type {THREE.EffectComposer} */ let composer;
/** @type {THREE.RenderPixelatedPass} */ let pixelPass;
/** @type {number} */ let g_pixelSize = 4;
/** @type {Object} */ let noiseOffset = { x: 0, y: 0, z: 0 };  // Where the plane is in the world
/** @type {Object} */ let controls;

// Speed
/** @type {number} */ let speedMultiplier = 2.0;  // Default to 2x speed
/** @type {number} */ let boost = 0;              // 0 to 1, builds up while Shift is held
const BOOST_SPEED = 0.9;    // How much faster a full boost is (0.9 = 90%)
const DIVE_SPEED = 0.3;     // How much speed a dive adds and a climb takes away

// Delta time tracking for smooth animations
let lastTime = 0;

// Game state
/** @type {boolean} */ let isReady = false;     // False behind the loading screen, until everything is loaded
/** @type {boolean} */ let isPaused = false;    // True while the menu, the album, or the command line is open
/** @type {boolean} */ let isExploded = false;

// Key state tracking
/** @type {Object} */ let keyStates = {
    w: false,
    a: false,
    s: false,
    d: false,
    shift: false,
    t: false,
    arrowUp: false,
    arrowDown: false,
    arrowLeft: false,
    arrowRight: false
};

// Respawn: Space only works once the prompt is showing, so a key that was already
// being pressed during the crash can't skip the explosion
const RESPAWN_PROMPT_DELAY = 1000; // Milliseconds after the crash
let canRespawn = false;

// Set by the F key, used up by the next frame
let isHeadlightToggled = false;

// Lighting configuration. The sun, moon, and sky are in daylight.js, since they change all day
export const LIGHT_CONFIG = {
    AMBIENT: {
        color: 0x404040, // gray     
        intensity: 0.5
    },
    SPOTLIGHT: {
        color: 0xEFC576, // warm yellow
        intensity: 1200.0,
        distance: 70,         
        angle: Math.PI / 8,   
        penumbra: 0.3,        
        decay: 2
    }
};

//===============================================
// Main
//===============================================
// The pixel shader draws its outlines on top of the haze, so without this they show up as
// bright scribbles on far mountains. Fades them the same way the fog fades the terrain
const outlineFog = { value: FOG_DENSITY };

function fadeOutlinesWithDistance(pass) {
    const near = camera.near.toFixed(4), far = camera.far.toFixed(4);
    const original = 'gl_FragColor = texel * Strength;';
    const material = pass.pixelatedMaterial;
    Object.assign(material.uniforms, { outlineFog, ...nameUniforms });
    material.fragmentShader = 'uniform float outlineFog;\n' + figureTools + nameTools + material.fragmentShader.replace(original, `
        float outlineDistance = ${near} * ${far} / (${far} - depth * (${far} - ${near}));
        float haze = outlineDistance * outlineFog;
        // Solid, or the page would shine through the lights of the jobs. Their alpha is a mark for the other looks
        gl_FragColor = vec4(texel.rgb * mix(1.0, Strength, exp(-haze * haze * 2.0)), 1.0);

        // Dark pixels around the pilot and the companion, but only on what's behind them
        int figure = getFigure(texel);
        for (int i = 0; i < 4; i++) {
            ivec2 side = ivec2[](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1))[i];
            int other = getFigure(texture2D(tDiffuse, vUv + vec2(side) * resolution.zw));
            if (other != 0 && other != figure && getDepth(side.x, side.y) < depth) {
                gl_FragColor.rgb = texel.rgb * mix(1.0, 0.3, smoothstep(26.0, 16.0, outlineDistance));
                break;
            }
        }
        gl_FragColor.rgb *= mix(1.0, 0.05, getInk(vUv, texel, outlineDistance));
    `);
}

// The pixel shader draws the scene a second time to find the outlines. Things made of light,
// and things that only move in their own shader, would get outlines in the wrong places
function skipOutlinesOfLights() {
    const skipped = [];
    let wasVisible = [];
    scene.traverse(object => { if ('noOutline' in object.userData) skipped.push(object); });
    scene.onBeforeRender = () => {
        if (!scene.overrideMaterial) return;
        wasVisible = skipped.map(object => object.visible);
        for (const object of skipped) if (object.userData.noOutline) object.visible = false;
        hideFarTrees(true);
    };
    scene.onAfterRender = () => {
        if (!scene.overrideMaterial) return;
        skipped.forEach((object, i) => { object.visible = wasVisible[i]; });
        hideFarTrees(false);
    };
}

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

function main() {
    // Scene setup
    scene = new THREE.Scene();

    // Renderer setup
    renderer = new THREE.WebGLRenderer({ antialias: false });  // The pixel shader hides it anyway
    renderer.setSize(window.innerWidth, window.innerHeight);
    document.body.appendChild(renderer.domElement);

    // Setup lighting
    createDaylight(scene, renderer);
    setupLighting();

    // Clear any existing trail particles and explosions
    clearTrail(scene);
    clearExplosion(scene);

    // Create skybox
    const skyboxLoaded = createSkybox(scene);

    // Load the compass and the map
    const dashboardLoaded = createDashboard();

    // Initialize controls with canvas (not document.body) so menu clicks work
    controls = initControls(renderer.domElement);

    // Post-processing setup
    composer = new EffectComposer(renderer);

    // Add pixel shader pass (this one renders the scene itself)
    pixelPass = new RenderPixelatedPass(g_pixelSize, scene, camera);
    pixelPass.normalEdgeStrength = 0.3;
    pixelPass.depthEdgeStrength = 0.4;
    fadeOutlinesWithDistance(pixelPass);
    composer.addPass(pixelPass);

    // Add output pass
    composer.addPass(new OutputPass());
    
    // Set composer size to match renderer
    composer.setSize(window.innerWidth, window.innerHeight);

    // Setup menu (after controls are initialized)
    setupMenu();

    // Create the world
    createTerrainPlane(scene, noiseOffset);
    initializeClouds(scene);
    createBirds(scene);
    createDeliveries(scene);
    createWeather(scene);

    // Load the airplane model
    const airplaneLoaded = loadAirplane(scene).then(moveToStart);

    // Start flying once everything is loaded
    Promise.all([skyboxLoaded, dashboardLoaded, airplaneLoaded]).then(async () => {
        skipOutlinesOfLights();
        setStampPictures(drawStampPictures(renderer, scene.getObjectByName('airplane')));
        await drawEverythingOnce();
        isReady = true;
        document.getElementById('loading').classList.add('done');
        const hint = document.getElementById('hint');
        hint.classList.add('visible');
        setTimeout(() => hint.classList.remove('visible'), 11000);
    });

    animate();
}

// The first draw of each new thing is slow, so do it behind the loading screen instead of in
// the air. That includes what's behind the camera, which normally isn't drawn at all
async function drawEverythingOnce() {
    const culled = [];
    scene.traverse((object) => {
        if (object.frustumCulled) culled.push(object);
        object.frustumCulled = false;
    });
    await nextFrame();
    await nextFrame();
    for (const object of culled) object.frustumCulled = true;

    // Things that are still hidden, like the job lights, can at least get their shaders ready
    renderer.setRenderTarget(composer.renderTarget1);
    renderer.compile(scene, camera);
    renderer.setRenderTarget(null);
    prepareDashboard(renderer);
    prepareLooks(renderer);
}

// Put the plane high enough above the ground. The plane itself always stays at (0, 0, 0) and
// noiseOffset is its position in the world, which the terrain is moved by
function moveToStart() {
    noiseOffset.x = 0;
    noiseOffset.z = 0;
    noiseOffset.y = calculateTerrainHeight(0, 0, { x: 0, z: 0 }) + START_HEIGHT;
}

// Fly level from a new place. changePlace moves the world there while the loading screen covers it
async function startFlight(changePlace) {
    canRespawn = false;
    isReady = false;
    const loading = document.getElementById('loading');
    document.getElementById('respawnPrompt').classList.remove('visible');
    loading.classList.remove('done');
    await new Promise(resolve => setTimeout(resolve, 450));  // Until the loading screen covers everything

    changePlace();
    clearTrail(scene);
    clearExplosion(scene);
    resetClouds(noiseOffset);
    resetBirds();

    for (const reset of [setCurrentRoll, setCurrentPitch, setCurrentYaw, setCurrentYawRate]) reset(0);
    const airplane = scene.getObjectByName('airplane');
    applyRotations(airplane, 0, 0, 0);
    setAirplaneVisible(airplane, true);
    resetChase(0);
    boost = 0;
    releaseAllKeys();
    isExploded = false;

    await drawEverythingOnce();
    isReady = true;
    loading.classList.add('done');
}

// Start over in a new world
function respawn() {
    return startFlight(() => {
        resetTerrainChunks();
        moveToStart();
        resetDeliveries();
        resetWeather();
    });
}

// Go somewhere else in the same world
function travel(x, z) {
    return startFlight(() => {
        // High enough for whatever comes in the first few seconds
        let highest = calculateTerrainHeight(x, z, { x: 0, z: 0 }) + START_HEIGHT;
        for (let ahead = 0; ahead <= 300; ahead += 10) {
            highest = Math.max(highest, calculateTerrainHeight(x, z + ahead, { x: 0, z: 0 }) + 24);
        }
        Object.assign(noiseOffset, { x, y: highest, z });
        rebuildTerrain(x, z);
        forgetJob();
    });
}

function setAirplaneVisible(airplane, isVisible) {
    airplane.traverse((child) => {
        // Hides the parts and not the whole airplane, because the headlight belongs to it, and
        // removing a light makes every material recompile
        if (child.isMesh) child.visible = isVisible && (!child.name.endsWith('Hitbox') || isOn.hitboxes);
    });
}

//===============================================
// Lighting Setup
//===============================================
function setupLighting() {
    const ambientLight = new THREE.AmbientLight(
        LIGHT_CONFIG.AMBIENT.color,
        LIGHT_CONFIG.AMBIENT.intensity
    );
    scene.add(ambientLight);

    const spotTarget = new THREE.Object3D();
    const spotlight = new THREE.SpotLight(
        LIGHT_CONFIG.SPOTLIGHT.color,
        0,  // Set by updateHeadlight
        LIGHT_CONFIG.SPOTLIGHT.distance,
        LIGHT_CONFIG.SPOTLIGHT.angle,
        LIGHT_CONFIG.SPOTLIGHT.penumbra,
        LIGHT_CONFIG.SPOTLIGHT.decay
    );
    spotlight.target = spotTarget;
    scene.add(spotlight);
    scene.add(spotlight.target);

    // Storing lights in scene for later access
    scene.userData.lights = {
        spotlight,
        spotTarget,
        spotlightIntensity: LIGHT_CONFIG.SPOTLIGHT.intensity
    };
}


//===============================================
// Menu Setup
//===============================================
function setupMenu() {
    const menu = document.getElementById('escapeMenu');
    const hamburger = document.getElementById('hamburger');
    const externalSourcesBtn = document.getElementById('externalSourcesBtn');
    const externalSourcesContent = document.getElementById('externalSourcesContent');
    const notesBtn = document.getElementById('notesBtn');
    const notesContent = document.getElementById('notesContent');
    const controlsBtn = document.getElementById('controlsBtn');
    const controlsContent = document.getElementById('controlsContent');

    // The game is paused while the menu is open
    function toggleMenu() {
        closeCommandLine();
        toggleAlbum(false);
        isPaused = !isPaused;
        menu.classList.toggle('visible');
        hamburger.classList.toggle('active');
        setCameraEnabled(!isPaused);
        releaseAllKeys();
        
        // Close dropdowns when closing menu
        if (!isPaused) {
            externalSourcesContent.classList.remove('visible');
            notesContent.classList.remove('visible');
            controlsContent.classList.remove('visible');
            externalSourcesBtn.classList.remove('active');
            notesBtn.classList.remove('active');
            controlsBtn.classList.remove('active');
        }
    }

    const speedSlider = document.getElementById('speedSlider');
    speedSlider.addEventListener('input', event => setSpeed(event.target.value));

    const pixelSlider = document.getElementById('pixelSlider');
    pixelSlider.addEventListener('input', event => setPixelSize(event.target.value));

    // Handle escape key and menu click
    window.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (isAlbumOpen()) toggleAlbum(false);
        else toggleMenu();
    });

    // Add key state tracking
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    hamburger.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleMenu();
    });

    // Handle dropdown clicks
    externalSourcesBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        externalSourcesContent.classList.toggle('visible');
        externalSourcesBtn.classList.toggle('active');
        notesContent.classList.remove('visible');
        notesBtn.classList.remove('active');
        controlsContent.classList.remove('visible');
        controlsBtn.classList.remove('active');
    });

    notesBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        notesContent.classList.toggle('visible');
        notesBtn.classList.toggle('active');
        externalSourcesContent.classList.remove('visible');
        externalSourcesBtn.classList.remove('active');
        controlsContent.classList.remove('visible');
        controlsBtn.classList.remove('active');
    });

    controlsBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        controlsContent.classList.toggle('visible');
        controlsBtn.classList.toggle('active');
        externalSourcesContent.classList.remove('visible');
        externalSourcesBtn.classList.remove('active');
        notesContent.classList.remove('visible');
        notesBtn.classList.remove('active');
    });

    // The album opens from the menu, and closes with a click next to it
    document.getElementById('albumBtn').addEventListener('click', (event) => {
        event.stopPropagation();
        toggleMenu();
        toggleAlbum(true);
    });
    document.getElementById('album').addEventListener('click', (event) => {
        if (event.target.id === 'album' || event.target.id === 'closeAlbum') toggleAlbum(false);
    });

    document.getElementById('lookBtn').addEventListener('click', () => chooseLook(getNextLook()));
    document.getElementById('companionBtn').addEventListener('click', () => changeCompanion(getNextCompanion()));
    showCompanionName();

    // Everything that can be turned on and off (sound also has the M key)
    for (const item of document.querySelectorAll('[data-switch]')) {
        item.addEventListener('click', () => setSwitch(item.dataset.switch));
    }
    showSwitches();
    createCommandLine(COMMANDS, (isOpen) => {
        isPaused = isOpen;
        releaseAllKeys();
        document.getElementById('hint').classList.remove('visible');  // It's in the same place
    }, showToast);

    // Prevent clicks on menu from propagating to controls
    menu.addEventListener('mousedown', (event) => {
        event.stopPropagation();
    });
    
    menu.addEventListener('click', (event) => {
        event.stopPropagation();
        // Close menu when clicking on menu background (not on children)
        if (isPaused && event.target === menu) {
            toggleMenu();
        }
    });
}

// The game waits while the album is open
function toggleAlbum(isVisible) {
    if (isVisible === isAlbumOpen()) return;
    isPaused = isVisible;
    setCameraEnabled(!isVisible);
    releaseAllKeys();
    document.getElementById('hint').classList.remove('visible');
    showAlbum(isVisible);
}

//===============================================
// Settings, for the menu and the command line
//===============================================
const isOn = { weather: true, sound: false, map: true, fog: true, axis: false, hitboxes: false, chunks: false };

function showObjects(names, isVisible) {
    for (const name of names) {
        const object = scene.getObjectByName(name);
        if (object) object.visible = isVisible;  // It's missing until the plane is loaded
    }
}

// Does the work when one of them changes
const SWITCHES = {
    weather: value => setWeather(value ? 'on' : 'off'),
    sound: toggleSound,
    map: showMap,
    fog: () => toggleFog(scene),
    axis: value => showObjects(['globalAxes', 'localAxes'], value),
    hitboxes: value => showObjects(['bodyHitbox', 'wingHitbox'], value && !isExploded),
    chunks: () => toggleChunkEdges(scene)
};
const LABELS = { weather: 'Weather', sound: 'Sound', map: 'Map', fog: 'Fog', axis: 'Axis', hitboxes: 'Hitboxes', chunks: 'Chunk edges' };

function showSwitches() {
    for (const item of document.querySelectorAll('[data-switch]')) {
        item.querySelector('span').textContent = isOn[item.dataset.switch] ? 'On' : 'Off';
    }
}

// Turns it to the other side if there's no value. Returns a text to show
function setSwitch(name, value = !isOn[name]) {
    if (value !== isOn[name]) {
        isOn[name] = value;
        SWITCHES[name](value);
        showSwitches();
    }
    return `${LABELS[name]} ${value ? 'on' : 'off'}`;
}

function setSpeed(value) {
    speedMultiplier = Number(value);
    document.getElementById('speedSlider').value = value;
    document.getElementById('speedValue').textContent = `${speedMultiplier}x`;
    return `Speed ${speedMultiplier}x`;
}

// How the world is drawn, see looks.js
function chooseLook(name) {
    setLook(name);
    renderer.setPixelRatio(getSharpness());
    resizeDashboard();
    document.querySelector('#lookBtn span').textContent = LOOK_LABELS[name];
    return `Look: ${LOOK_LABELS[name]}`;
}

// Who rides along, see companions.js
function changeCompanion(name) {
    chooseCompanion(name);
    showCompanionName();
    return `Companion: ${getCompanionLabel()}`;
}

function showCompanionName() {
    document.querySelector('#companionBtn span').textContent = getCompanionLabel();
}

function setPixelSize(value) {
    g_pixelSize = Math.round(value);
    pixelPass.setPixelSize(g_pixelSize);
    setLookDetail(g_pixelSize);
    document.getElementById('pixelSlider').value = g_pixelSize;
    document.getElementById('pixelValue').textContent = g_pixelSize;
    return `Pixel size ${g_pixelSize}`;
}

//===============================================
// Commands
//===============================================
const TIMES = { sunrise: 0.262, morning: 0.385, noon: 0.5, sunset: 0.735, night: 0.95 };
const REGION_NAMES = REGIONS.map(region => region.name);

function goTo(name) {
    if (!name) throw new Error(`Where to? Try: ${[...REGION_NAMES, ...TOWN_SIZES].join(', ')}`);
    if (TOWN_SIZES.includes(name)) {
        const town = findTownOfSize(name, noiseOffset.x, noiseOffset.z);
        if (!town) throw new Error(`There is no ${name} around here`);
        travel(town.x, town.z - town.radius - 130);  // The plane starts out facing it
        return town.name;
    }
    const place = findRegionPlace(REGION_NAMES.indexOf(name), noiseOffset.x, noiseOffset.z);
    if (!place) throw new Error(`There is no such region around here`);
    travel(place.x, place.z);
}

const createSwitchCommand = (name, help) => ({ help, options: ['on', 'off'], run: value => setSwitch(name, value && value === 'on') });

const COMMANDS = {
    look: {
        help: `how the world is drawn: ${LOOK_NAMES.join(', ')}`, options: LOOK_NAMES,
        run: value => chooseLook(value ?? getNextLook())
    },
    companion: {
        help: `who rides along: ${COMPANION_NAMES.join(', ')}`, options: COMPANION_NAMES,
        run: value => changeCompanion(value ?? getNextCompanion())
    },
    weather: {
        help: 'on, off, or one that stays, like rain', options: ['on', 'off', ...WEATHER_KINDS],
        run: (value) => {
            if (!value || value === 'on' || value === 'off') return setSwitch('weather', value && value === 'on');
            const label = setWeather(value);
            isOn.weather = isWeatherOn();
            showSwitches();
            return label;
        }
    },
    time: {
        help: 'sunrise, noon, night, stop, or an hour', options: [...Object.keys(TIMES), 'stop', 'go'], number: [0, 24],
        run: (value) => {
            if (value === undefined) throw new Error(`Try: ${[...Object.keys(TIMES), 'stop', 'go'].join(', ')}, or an hour like 18`);
            if (value === 'stop' || value === 'go') {
                daylight.paused = value === 'stop';
                return daylight.paused ? 'Time stands still' : 'Time goes on';
            }
            daylight.time = typeof value === 'number' ? value / 24 % 1 : TIMES[value];
            return typeof value === 'number' ? `${value}:00` : value[0].toUpperCase() + value.slice(1);
        }
    },
    map: {
        help: `on, off, or how it looks: ${MAP_STYLES.join(', ')}`, options: ['on', 'off', ...MAP_STYLES],
        run: (value) => {
            if (!value || value === 'on' || value === 'off') return setSwitch('map', value && value === 'on');
            chooseMapStyle(value);
            setSwitch('map', true);
            return `Map: ${value}`;
        }
    },
    layout: {
        help: 'where the compass and the map are', options: DASHBOARD_LAYOUTS,
        run: (value) => {
            if (!value) throw new Error(`Try: ${DASHBOARD_LAYOUTS.join(', ')}`);
            setDashboardLayout(value);
            return `Layout: ${value}`;
        }
    },
    go: { help: 'travel to a region or a town, like desert or city', options: [...REGION_NAMES, ...TOWN_SIZES], run: goTo },
    job: {
        help: `start one right away: ${JOB_KINDS.join(', ')}`, options: JOB_KINDS,
        run: (value) => {
            if (!value) throw new Error(`Try: ${JOB_KINDS.join(', ')}`);
            if (!startJob(value, noiseOffset, forward)) throw new Error('There is no place for this around here. Fly on a bit and try again');
            return JOBS[value].start;
        }
    },
    album: { help: 'look at your stamps', run: () => { toggleAlbum(true); } },
    speed: { help: 'how fast the plane is', number: [0.5, 8], run: setSpeed },
    pixels: { help: 'how big the pixels or letters are', number: [1, 8], run: setPixelSize },
    hitboxes: createSwitchCommand('hitboxes', 'show what counts as a crash'),
    chunks: createSwitchCommand('chunks', 'show the squares the land is made of'),
    axis: createSwitchCommand('axis', 'show the directions'),
    fog: createSwitchCommand('fog', 'on or off'),
    sound: createSwitchCommand('sound', 'on or off'),
    respawn: { help: 'start over in a new world', run: () => { respawn(); } }
};

//===============================================
// Collisions
//===============================================
const hitboxBounds = new THREE.Box3();

// Checks a grid of points under a hitbox. The hitbox is in the scene, where the plane is at
// (0, 0, 0), so noiseOffset is added to get the same point in the world
function isHitboxTouching(hitbox) {
    hitboxBounds.setFromObject(hitbox);
    const { min, max } = hitboxBounds;
    const bottom = min.y + noiseOffset.y;
    const gridSize = 5; // 5x5 grid = 25 sample points
    const tolerance = 0.1;

    for (let i = 0; i < gridSize; i++) {
        for (let j = 0; j < gridSize; j++) {
            const x = THREE.MathUtils.lerp(min.x, max.x, i / (gridSize - 1)) + noiseOffset.x;
            const z = THREE.MathUtils.lerp(min.z, max.z, j / (gridSize - 1)) + noiseOffset.z;
            if (bottom <= calculateTerrainHeight(x, z, { x: 0, z: 0 }) + tolerance) return true;
            if (hitsBuilding(x, bottom, z)) return true;
        }
    }
    return false;
}

function hasCrashed(airplane) {
    airplane.updateMatrixWorld(true);
    return ['bodyHitbox', 'wingHitbox'].some(name => isHitboxTouching(airplane.getObjectByName(name)));
}

function crash(airplane) {
    isExploded = true;
    const { x, y, z } = noiseOffset;
    const isInWater = y - WATER_LEVEL < 3 && calculateTerrainHeight(x, z, { x: 0, z: 0 }) <= WATER_LEVEL;
    if (isInWater) {
        createSplash(noiseOffset, planeVelocity);
    } else {
        // Create explosion lower (below plane center) for more grounded effect
        createExplosion(scene, 0, -0.5, 0, noiseOffset);
    }
    fadeOutTrail();
    setAirplaneVisible(airplane, false);
    playSound(isInWater ? 'splash' : 'crash');
    setTimeout(showRespawnPrompt, RESPAWN_PROMPT_DELAY);
}

//===============================================
// Animation and Rendering
//===============================================
const forward = new THREE.Vector3(0, 0, 1);  // Direction the plane is flying in

// Turns the plane and moves the world past it. Returns its speed compared to 1x
function fly(airplane, deltaTime) {
    // Combine WASD and arrow keys for unified control
    const combinedKeyStates = {
        w: keyStates.w || keyStates.arrowUp,
        a: keyStates.a || keyStates.arrowLeft,
        s: keyStates.s || keyStates.arrowDown,
        d: keyStates.d || keyStates.arrowRight
    };

    // Handle roll and yaw (returns { roll, yaw } object)
    const rollYawResult = handleRollAndYaw(airplane, combinedKeyStates, moveSpeed, maxRoll, getCurrentRoll(), getCurrentYaw(), speedMultiplier, deltaTime);
    setCurrentRoll(rollYawResult.roll);
    setCurrentYaw(rollYawResult.yaw);
    // Note: yaw rate is updated inside handleRollAndYaw

    // Handle pitch
    setCurrentPitch(handlePitch(airplane, combinedKeyStates, moveSpeed, maxPitch, getCurrentPitch(), speedMultiplier, deltaTime));

    // Apply all rotations to the airplane
    applyRotations(airplane, getCurrentRoll(), getCurrentPitch(), getCurrentYaw());
    forward.set(0, 0, 1).applyQuaternion(airplane.quaternion);

    boost = THREE.MathUtils.lerp(boost, keyStates.shift ? 1 : 0, 1 - Math.exp(-2.5 * deltaTime));
    const speed = speedMultiplier * (1 + boost * BOOST_SPEED) * (1 - forward.y * DIVE_SPEED);
    updateParts(airplane, speed, deltaTime);
    updateTerrain(airplane, noiseOffset, FLIGHT_SPEED * speed * deltaTime);
    updateChunkEdgesPosition();
    return speed;
}

// Height of the ground (or water) in the scene, compared to the plane
function getGround(x, z) {
    return calculateTerrainHeight(x + noiseOffset.x, z + noiseOffset.z, { x: 0, z: 0 }) - noiseOffset.y;
}

let currentSpeed = speedMultiplier;
const planeVelocity = new THREE.Vector3();  // Units per second, zero when it isn't flying

function animate(currentTime = performance.now()) {
    requestAnimationFrame(animate);

    // Calculate delta time for smooth animations. currentTime is the browser's frame
    // timestamp, which is steadier than reading the clock in here
    const frameTime = THREE.MathUtils.clamp((currentTime - lastTime) / 1000, 0, 0.1); // Cap at 100ms to prevent large jumps
    lastTime = currentTime;
    const deltaTime = isPaused ? 0 : frameTime;

    const airplane = scene.getObjectByName('airplane');
    const wasFlying = airplane && isReady && !isExploded;
    if (wasFlying) {
        currentSpeed = fly(airplane, deltaTime);
        planeVelocity.copy(forward).multiplyScalar(FLIGHT_SPEED * currentSpeed);
        if (hasCrashed(airplane)) crash(airplane);
    }
    const isFlying = wasFlying && !isExploded;
    if (!isFlying) planeVelocity.set(0, 0, 0);

    // The world keeps moving after a crash
    updateWeather(camera, noiseOffset, planeVelocity, forward, daylight.night, isFlying, deltaTime);
    outlineFog.value = FOG_DENSITY * weather.fog;
    if (isReady) updateDetail(noiseOffset, scene.fog ? scene.fog.density : 0);
    updateDaylight(scene, renderer, noiseOffset, forward, deltaTime, keyStates.t);
    updateTownLights(Math.max(daylight.night, weather.darkness * 1.3));
    updateTowns(noiseOffset, deltaTime);
    updateWater(noiseOffset, weather.waterColor, deltaTime);
    updateClouds(noiseOffset, forward, deltaTime);
    tintClouds(daylight.colors.cloudShade, daylight.night, weather.overcast);
    updateBirds(noiseOffset, forward, deltaTime);
    const motion = { roll: Math.abs(getCurrentRoll()) / maxRoll, pitch: Math.abs(getCurrentPitch()) / maxPitch };
    updateDeliveries(noiseOffset, forward, FLIGHT_SPEED * currentSpeed, motion, deltaTime, isFlying);
    updateStamps(noiseOffset, daylight.night, deltaTime, isFlying);
    updateSound(isPaused ? 0 : currentSpeed / 2, isFlying && !isPaused, weather);

    if (airplane) {
        if (isReady) updateTrail(airplane, noiseOffset, deltaTime);
        updateHeadlight(airplane, scene.userData.lights, daylight.night, isHeadlightToggled, !isExploded, frameTime);
        isHeadlightToggled = false;
        updateCamera(airplane, { boost, aim: isFlying ? getAim() : 0, isCrashed: isExploded }, getGround, frameTime);
    }
    if (isExploded) updateExplosion(deltaTime);
    updateSkybox(camera, daylight.colors, daylight.sunDirection, daylight.night, weather, deltaTime);

    // Shake the camera for this frame only, so the player's view ends up where it was
    const shake = getExplosionShake();
    camera.position.add(shake);

    updateJobTexts(noiseOffset, forward, camera);
    updateDashboard(airplane, noiseOffset, getTargets(), deltaTime);

    // Render the scene
    if (!drawLook(renderer, scene, camera, noiseOffset, scene.fog ? scene.fog.density : 0)) {
        placeLetters(camera);
        composer.render();
    }
    drawDashboard(renderer);

    camera.position.sub(shake);
}

//===============================================
// Event Handlers
//===============================================
window.addEventListener('resize', () => {
    const { innerWidth: width, innerHeight: height } = window;
    renderer.setPixelRatio(getSharpness());  // It changes when the window moves to another screen
    renderer.setSize(width, height);
    composer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    resizeDashboard();
});

// The browser never sends a key release if the window loses focus while the key is
// down, which left the plane tilted instead of returning to level
function releaseAllKeys() {
    Object.keys(keyStates).forEach(key => { keyStates[key] = false; });
}
window.addEventListener('blur', releaseAllKeys);

function showRespawnPrompt() {
    document.getElementById('deliverySummary').textContent = getDeliverySummary();
    document.getElementById('respawnPrompt').classList.add('visible');
    canRespawn = true;
}

const ARROW_KEYS = { ArrowUp: 'arrowUp', ArrowDown: 'arrowDown', ArrowLeft: 'arrowLeft', ArrowRight: 'arrowRight' };

// The name of a key in keyStates
function getKeyName(event) {
    return ARROW_KEYS[event.key] || event.key.toLowerCase();
}

// Update key handlers
function onKeyDown(event) {
    // Leave browser shortcuts like Cmd+R alone, and keep the menu usable with the keyboard
    if (event.metaKey || event.ctrlKey) return;
    if (isAlbumOpen() && getKeyName(event) === 'b' && !event.repeat) return toggleAlbum(false);
    if (isPaused) return;
    if (event.key === ' ' || ARROW_KEYS[event.key]) event.preventDefault(); // Prevent page scrolling

    const key = getKeyName(event);
    if (key === 'm' && !event.repeat) showToast(setSwitch('sound'), 1.2);

    // If dead, only a fresh press of Space does anything else (Escape still opens the menu)
    if (isExploded) {
        if (key === ' ' && canRespawn && !event.repeat) respawn();
        return;
    }

    if (key in keyStates) keyStates[key] = true;
    if (!isReady || event.repeat) return;
    if (key === 'b') return toggleAlbum(true);
    if (key === '/') {
        event.preventDefault();
        openCommandLine();
        return;
    }
    if (key === ' ') dropPackage(noiseOffset, forward, FLIGHT_SPEED * currentSpeed);
    if (key === 'j') {
        forgetJob(0.3);
        showToast('Looking for other jobs', 1.4);
    }
    if (key === 'f') isHeadlightToggled = true;
    if (key === 'r') showToast(isOn.weather ? nextWeather() : 'The weather is turned off', 1.6);
    if (key === 'l') showToast(chooseLook(getNextLook()), 1.6);
    if (key === 'p') showToast(changeCompanion(getNextCompanion()), 1.6);
    if (key === 'c') showToast(toggleFreeCamera() ? 'Free camera' : 'Chase camera', 1.2);
}

function onKeyUp(event) {
    // macOS skips key releases while Cmd is held
    if (event.key === 'Meta') releaseAllKeys();

    const key = getKeyName(event);
    if (key in keyStates) keyStates[key] = false;
}

// Start the application with error handling
try {
    main();
} catch (error) {
    console.error('Error initializing application:', error);
    document.getElementById('loading').textContent = 'The game could not start. Is WebGL turned on in this browser?';
}
