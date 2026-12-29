// Sebastian Morgese
// smorgese@ucsc.edu

//===============================================
// Imports
//===============================================
import * as THREE from 'three';
import { camera, initControls, toggleCameraLock, updateCameraPosition } from './camera.js';
import { createSkybox } from './skybox.js';
import { 
    loadAirplane, 
    handleRollAndYaw, 
    handlePitch, 
    handleFlashlight, 
    applyRotations,
    updatePropeller,
    maxRoll, 
    maxPitch, 
    moveSpeed,
    getCurrentRoll,
    setCurrentRoll,
    getCurrentPitch,
    setCurrentPitch,
    getCurrentYaw,
    setCurrentYaw
} from './airplane.js';
import { updateTerrain, createTerrainPlane, getAverageTerrainHeight, getMaxTerrainHeight, calculateTerrainHeight, findSafeSpawnLocation, toggleChunkEdges, updateChunkEdgesPosition, resetTerrainChunks } from './terrain.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPixelatedPass } from 'three/addons/postprocessing/RenderPixelatedPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { initializeClouds, updateClouds, resetClouds } from './clouds.js';
import { updateTrail, clearTrail, fadeOutTrail } from './planeTrail.js';
import { loadCompass, updateCompass } from './compass.js';
import { createExplosion, updateExplosion, clearExplosion, getExplosionShake } from './explosion.js';

//===============================================
// Global Variables
//===============================================
/** @type {THREE.Scene} */ let scene;
/** @type {THREE.WebGLRenderer} */ let renderer;
/** @type {THREE.EffectComposer} */ let composer;
/** @type {THREE.RenderPixelatedPass} */ let pixelPass;
/** @type {number} */ let g_pixelSize = 4;
/** @type {Object} */ let noiseOffset = { x: 0, z: 0 };
/** @type {THREE.Mesh} */ let plane;
/** @type {Object} */ let controls;

// Add speed multiplier to global variables
/** @type {number} */ let speedMultiplier = 2.0;  // Default to 2x speed

// Delta time tracking for smooth animations
let lastTime = 0;
let frameCount = 0;

// Spawn configuration
const SAFE_SPAWN_HEIGHT = 31.25; // Desired clearance above terrain (250 / 8)

// Game state
/** @type {boolean} */ let isReady = false; // False behind the loading screen, until everything is loaded
/** @type {boolean} */ let isExploded = false;
/** @type {boolean} */ let isHitboxVisible = false; // Global hitbox visibility state

// Collision visualization

// Key state tracking
/** @type {Object} */ let keyStates = {
    w: false,
    a: false,
    s: false,
    d: false,
    f: false,
    space: false,
    arrowUp: false,
    arrowDown: false,
    arrowLeft: false,
    arrowRight: false
};

// Respawn: Space only works once the prompt is showing, so a key that was already
// being pressed during the crash can't skip the explosion
const RESPAWN_PROMPT_DELAY = 1000; // Milliseconds after the crash
let canRespawn = false;

// Track if F key was just pressed (for flashlight toggle)
let fKeyPressed = false;

export { speedMultiplier }; // for terrain, clouds, and smoke trial

// Lighting configuration
export const LIGHT_CONFIG = {
    AMBIENT: {
        color: 0x404040, // gray     
        intensity: 0.8
    },
    DIRECTIONAL: {
        color: 0xffffff, // white
        intensity: 1.0,
        position: { x: 5, y: 5, z: 5 }
    },
    HEMISPHERE: {
        skyColor: 0xffffff, // white
        groundColor: 0x444444, // dark gray
        intensity: 0.6
    },
    SPOTLIGHT: {
        color: 0xEFC576, // warm yellow
        intensity: 3000.0,
        distance: 50,         
        angle: Math.PI / 8,   
        penumbra: 0.3,        
        decay: 2,
        position: { x: 0, y: 0.25, z: 1.25 },
        targetPosition: { x: 0, y: 0.25, z: 15 },
        coneGeometry: {
            radius: 8,
            height: 20,
            segments: 32
        },
        coneMaterial: {
            opacity: 0.08,
            side: 'BackSide',
            depthWrite: false
        },
        conePosition: { x: 0, y: 0.25, z: 11 }
    }
};


//===============================================
// Main
//===============================================
function main() {
    // Scene setup
    scene = new THREE.Scene();
    
    {
        const lightFogColor = new THREE.Color('white');
        const lightFogDensity = 0.003;
        scene.fog = new THREE.FogExp2(lightFogColor, lightFogDensity);

        // Background color for distance blending
        const backgroundColor = new THREE.Color('lightblue');
        scene.background = backgroundColor;
    }

    // Clear any existing trail particles and explosions
    clearTrail(scene);
    clearExplosion(scene);
    isExploded = false;

    // Create skybox
    const skyboxLoaded = createSkybox(scene);

    // Load the compass
    const compassLoaded = loadCompass(scene);

    // Renderer setup
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    document.body.appendChild(renderer.domElement);

    // Initialize controls with canvas (not document.body) so menu clicks work
    controls = initControls(renderer.domElement);

    // Post-processing setup
    composer = new EffectComposer(renderer);

    // Add pixel shader pass (this one renders the scene itself)
    pixelPass = new RenderPixelatedPass(g_pixelSize, scene, camera);
    pixelPass.normalEdgeStrength = 0.3;
    pixelPass.depthEdgeStrength = 0.4;
    composer.addPass(pixelPass);

    // Add output pass
    composer.addPass(new OutputPass());
    
    // Set composer size to match renderer
    composer.setSize(window.innerWidth, window.innerHeight);

    // Setup lighting
    setupLighting();

    // Setup menu (after controls are initialized)
    setupMenu(controls);

    // Create terrain plane
    plane = createTerrainPlane(scene, noiseOffset);

    // Helper function to spawn airplane at safe height above terrain
    function spawnAirplaneAtSafeHeight(airplane, noiseOffset, logMessage = 'Spawned') {
        // CRITICAL: The airplane is always at world position (0, 0, 0) after updateTerrain
        // Vertical position is tracked by noiseOffset.y
        // Terrain chunks are positioned at -noiseOffset, so terrain at absolute height H appears at world (H - noiseOffset.y)
        // To spawn safely above terrain, we need to set noiseOffset.y to a safe height
        
        // Calculate terrain height at spawn location (absolute world 0, 0)
        const terrainAtSpawn = calculateTerrainHeight(0, 0, { x: 0, z: 0 });
        const SAFE_NOISE_OFFSET_Y = terrainAtSpawn + SAFE_SPAWN_HEIGHT;
        
        // Set noiseOffset.y to spawn height (this is the airplane's "virtual" Y position)
        noiseOffset.y = SAFE_NOISE_OFFSET_Y;
        
        // Reset airplane position to origin (updateTerrain will also do this, but set it explicitly)
        airplane.position.set(0, 0, 0);
        
        console.log(`${logMessage}: terrain height =`, terrainAtSpawn.toFixed(2), 'noiseOffset.y =', SAFE_NOISE_OFFSET_Y.toFixed(2), 'clearance =', SAFE_SPAWN_HEIGHT);
        
        // Store spawn height for reference
        airplane.userData.spawnHeight = SAFE_SPAWN_HEIGHT;
    }

    // Load the airplane model
    const airplaneLoaded = loadAirplane(scene, camera, controls, noiseOffset, plane).then((airplane) => {
        spawnAirplaneAtSafeHeight(airplane, noiseOffset, 'Spawned');
    });

    // Start flying once everything is loaded and has been drawn once. The first draw of each
    // new thing is slow, so do it behind the loading screen instead of in the air
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    Promise.all([skyboxLoaded, compassLoaded, airplaneLoaded]).then(nextFrame).then(nextFrame).then(() => {
        isReady = true;
        document.getElementById('loading').classList.add('done');
    });

    // Initialize clouds
    initializeClouds(scene);
    
    animate();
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

    const directionalLight = new THREE.DirectionalLight(
        LIGHT_CONFIG.DIRECTIONAL.color,
        LIGHT_CONFIG.DIRECTIONAL.intensity
    );
    directionalLight.position.set(
        LIGHT_CONFIG.DIRECTIONAL.position.x,
        LIGHT_CONFIG.DIRECTIONAL.position.y,
        LIGHT_CONFIG.DIRECTIONAL.position.z
    );
    scene.add(directionalLight);

    const hemisphereLight = new THREE.HemisphereLight(
        LIGHT_CONFIG.HEMISPHERE.skyColor,
        LIGHT_CONFIG.HEMISPHERE.groundColor,
        LIGHT_CONFIG.HEMISPHERE.intensity
    );
    scene.add(hemisphereLight);

    const spotTarget = new THREE.Object3D();
    scene.add(spotTarget);

    const spotlight = new THREE.SpotLight(
        LIGHT_CONFIG.SPOTLIGHT.color,
        LIGHT_CONFIG.SPOTLIGHT.intensity,
        LIGHT_CONFIG.SPOTLIGHT.distance,
        LIGHT_CONFIG.SPOTLIGHT.angle,
        LIGHT_CONFIG.SPOTLIGHT.penumbra,
        LIGHT_CONFIG.SPOTLIGHT.decay
    );
    spotlight.target = spotTarget;
    spotlight.visible = true; // Visible by default
    scene.add(spotlight);
    scene.add(spotlight.target);

    // Storing lights in scene for later access
    scene.userData.lights = {
        spotlight,
        spotTarget
    };
}


//===============================================
// Menu Setup
//===============================================
function setupMenu(controls) {
    const menu = document.getElementById('escapeMenu');
    const hamburger = document.getElementById('hamburger');
    const externalSourcesBtn = document.getElementById('externalSourcesBtn');
    const externalSourcesContent = document.getElementById('externalSourcesContent');
    const notesBtn = document.getElementById('notesBtn');
    const notesContent = document.getElementById('notesContent');
    const controlsBtn = document.getElementById('controlsBtn');
    const controlsContent = document.getElementById('controlsContent');
    let isMenuVisible = false;
    let isAxisVisible = false;
    // isHitboxVisible is now global, defined above

    function toggleMenu() {
        isMenuVisible = !isMenuVisible;
        menu.classList.toggle('visible');
        hamburger.classList.toggle('active');
        if (controls) {
            controls.enabled = !isMenuVisible;
        }
        
        // Close dropdowns when closing menu
        if (!isMenuVisible) {
            externalSourcesContent.classList.remove('visible');
            notesContent.classList.remove('visible');
            controlsContent.classList.remove('visible');
            externalSourcesBtn.classList.remove('active');
            notesBtn.classList.remove('active');
            controlsBtn.classList.remove('active');
        }
    }

    // Add speed slider handler
    const speedSlider = document.getElementById('speedSlider');
    const speedValue = document.getElementById('speedValue');
    
    speedSlider.addEventListener('input', (event) => {
        speedMultiplier = parseFloat(event.target.value);
        speedValue.textContent = speedMultiplier + 'x';
    });

    // Handle escape key and menu click
    window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            toggleMenu();
        }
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

    // Menu item handlers - use mousedown to ensure it fires before controls
    const toggleFogBtn = document.getElementById('toggleFog');
    const toggleAxisBtn = document.getElementById('toggleAxis');
    
    toggleFogBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        scene.fog = scene.fog ? null : new THREE.FogExp2(0xffffff, 0.003);
    });
    
    toggleFogBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });

    toggleAxisBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        isAxisVisible = !isAxisVisible;
        const globalAxes = scene.getObjectByName('axesHelper');
        const localAxes = scene.getObjectByName('localAxes');
        
        if (globalAxes) {
            globalAxes.visible = isAxisVisible;
        }
        if (localAxes) {
            localAxes.visible = isAxisVisible;
        }
    });
    
    toggleAxisBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });

    // Hitbox toggle
    const toggleHitboxBtn = document.getElementById('toggleHitbox');
    
    toggleHitboxBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        isHitboxVisible = !isHitboxVisible;
        const airplane = scene.getObjectByName('airplane');
        
        if (airplane) {
            const bodyHitbox = airplane.getObjectByName('bodyHitbox');
            const wingHitbox = airplane.getObjectByName('wingHitbox');
            
            if (bodyHitbox) bodyHitbox.visible = isHitboxVisible;
            if (wingHitbox) wingHitbox.visible = isHitboxVisible;
        }
    });
    
    toggleHitboxBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });

    // Chunk edges toggle
    const toggleChunkEdgesBtn = document.getElementById('toggleChunkEdges');
    
    toggleChunkEdgesBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleChunkEdges(scene);
    });
    
    toggleChunkEdgesBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
    });


    // Prevent clicks on menu from propagating to controls
    menu.addEventListener('mousedown', (event) => {
        event.stopPropagation();
    });
    
    menu.addEventListener('click', (event) => {
        event.stopPropagation();
        // Close menu when clicking on menu background (not on children)
        if (isMenuVisible && event.target === menu) {
            toggleMenu();
        }
    });
}

//===============================================
// Animation and Rendering
//===============================================
function animate(currentTime = performance.now()) {
    requestAnimationFrame(animate);
    
    // Increment frame counter for debug logging
    frameCount++;
    
    // Calculate delta time for smooth animations. currentTime is the browser's frame
    // timestamp, which is steadier than reading the clock in here
    const deltaTime = THREE.MathUtils.clamp((currentTime - lastTime) / 1000, 0, 0.1); // Cap at 100ms to prevent large jumps
    lastTime = currentTime;
    
    if (controls) {
        controls.update();
    }

    // Update terrain if airplane is loaded
    const airplane = scene.getObjectByName('airplane');
    if (airplane && isReady && !isExploded) {
        // Combine WASD and arrow keys for unified control
        const combinedKeyStates = {
            w: keyStates.w || keyStates.arrowUp,
            a: keyStates.a || keyStates.arrowLeft,
            s: keyStates.s || keyStates.arrowDown,
            d: keyStates.d || keyStates.arrowRight,
            f: keyStates.f,
            space: keyStates.space,
            fPressed: fKeyPressed  // Pass the persistent fPressed state
        };
        
        // Handle roll and yaw (returns { roll, yaw } object)
        const rollYawResult = handleRollAndYaw(airplane, combinedKeyStates, moveSpeed, maxRoll, getCurrentRoll(), getCurrentYaw(), speedMultiplier, deltaTime);
        setCurrentRoll(rollYawResult.roll);
        setCurrentYaw(rollYawResult.yaw);
        // Note: yaw rate is updated inside handleRollAndYaw
        
        // Handle pitch
        const newPitch = handlePitch(airplane, combinedKeyStates, moveSpeed, maxPitch, getCurrentPitch(), speedMultiplier, deltaTime);
        setCurrentPitch(newPitch);
        
        // Apply all rotations to the airplane
        applyRotations(airplane, getCurrentRoll(), getCurrentPitch(), getCurrentYaw());
        updatePropeller(airplane, speedMultiplier, deltaTime);
        
        handleFlashlight(airplane, combinedKeyStates, scene.userData.lights);
        
        // Update fKeyPressed state after handling flashlight
        fKeyPressed = combinedKeyStates.fPressed;

        // Update terrain first so noiseOffset is current for collision detection
        updateTerrain(airplane, noiseOffset, deltaTime);
        
        // Update chunk edges position if visible
        updateChunkEdgesPosition();
        
        // Collision detection using hitboxes - check multiple points on the plane
        // Airplane is always at world position (0, 0, airplane.position.y)
        // Hitbox AABB gives world positions (since airplane is at origin, these are absolute world coords)
        // Terrain chunks use absolute world coordinates, then chunkGroup is positioned at -noiseOffset
        // So we sample terrain at the hitbox's absolute world coordinates directly
        
        // Check if hitboxes intersect with terrain
        const bodyHitbox = airplane.getObjectByName('bodyHitbox');
        const wingHitbox = airplane.getObjectByName('wingHitbox');
        
        let collisionDetected = false;
        const hitboxPoints = [];
        
        // Improved collision detection using grid sampling
        // Based on Three.js Box3 and terrain height sampling
        function checkHitboxCollision(hitbox, name) {
            if (!hitbox || !airplane) return false;
            
            // Ensure world matrices are updated
            hitbox.updateMatrixWorld(true);
            airplane.updateMatrixWorld(true);
            
            // Get AABB of hitbox in world space
            const hitboxAABB = new THREE.Box3().setFromObject(hitbox);
            
            // CRITICAL: The airplane is always at world position (0, 0, 0) after updateTerrain
            // But the airplane's "virtual" vertical position is tracked by noiseOffset.y
            // The terrain chunks are positioned at -noiseOffset.y, which moves them vertically
            // So the hitbox's world Y position needs to be compared to terrain height + noiseOffset.y
            // to account for the terrain's vertical offset
            
            // Get the bottom of the hitbox (lowest Y coordinate in world space)
            // Since airplane is at (0,0,0), hitbox Y is relative to that
            const hitboxBottomY = hitboxAABB.min.y;
            
            // The airplane's "virtual" Y position in absolute world space
            // This accounts for vertical movement through noiseOffset.y
            const airplaneVirtualY = noiseOffset.y || 0;
            
            // Sample a grid of points across the hitbox's XZ footprint
            // This ensures we catch collisions even if only part of the hitbox intersects terrain
            const gridSize = 5; // 5x5 grid = 25 sample points
            const xStep = (hitboxAABB.max.x - hitboxAABB.min.x) / (gridSize - 1);
            const zStep = (hitboxAABB.max.z - hitboxAABB.min.z) / (gridSize - 1);
            
            let maxTerrainHeight = -Infinity;
            let minDistanceAbove = Infinity;
            
            // Sample terrain at grid points
            for (let i = 0; i < gridSize; i++) {
                for (let j = 0; j < gridSize; j++) {
                    // Calculate world position of this grid point
                    const worldX = hitboxAABB.min.x + (i * xStep);
                    const worldZ = hitboxAABB.min.z + (j * zStep);
                    
                    // Convert to absolute terrain coordinates
                    // The airplane is at world (0, 0, 0), so hitbox world positions are small
                    // Terrain chunks are positioned at -noiseOffset, so terrain at absolute world W
                    // appears at screen position (W - noiseOffset)
                    // Therefore: screen position S = absolute world A - noiseOffset
                    // So: absolute world A = screen position S + noiseOffset
                    const absoluteWorldX = worldX + noiseOffset.x;
                    const absoluteWorldZ = worldZ + noiseOffset.z;
                    
                    // Sample terrain height at this absolute world position
                    // Terrain is a 2D heightmap, so height is only a function of X/Z
                    const terrainHeightAtPoint = calculateTerrainHeight(absoluteWorldX, absoluteWorldZ, { x: 0, z: 0 });
                    
                    // CRITICAL COORDINATE SYSTEM EXPLANATION:
                    // - Airplane is always at world position (0, 0, 0) after updateTerrain
                    // - Terrain chunks are positioned at -noiseOffset to move them visually
                    // - Terrain at absolute world (X, Z) has height H (from calculateTerrainHeight)
                    // - This terrain point appears in world space at: (X - noiseOffset.x, H - noiseOffset.y, Z - noiseOffset.z)
                    // - Since airplane is at (0, 0, 0), we compare hitbox world Y to (H - noiseOffset.y)
                    // - Therefore: terrainSurfaceY = terrainHeight - noiseOffset.y
                    const terrainSurfaceY = terrainHeightAtPoint - airplaneVirtualY;
                    
                    maxTerrainHeight = Math.max(maxTerrainHeight, terrainSurfaceY);
                    
                    // Track minimum distance above terrain for debugging
                    const distanceAbove = hitboxBottomY - terrainSurfaceY;
                    minDistanceAbove = Math.min(minDistanceAbove, distanceAbove);
                }
            }
            
            // Calculate distance from hitbox bottom to terrain surface
            const distanceAbove = hitboxBottomY - maxTerrainHeight;
            
            // Safety checks to prevent false positives
            // If clearly above terrain, no collision
            if (distanceAbove > 1.0) {
                return false;
            }
            
            // Additional safety for high altitude (prevent false positives in sky)
            if (hitboxBottomY > 100 && distanceAbove > 0.3) {
                return false;
            }
            
            // Check if hitbox intersects terrain
            // Use a small tolerance for floating point precision
            const tolerance = 0.1;
            const collision = hitboxBottomY <= (maxTerrainHeight + tolerance);
            
            // Debug logging
            if (collision) {
                hitboxPoints.push({ 
                    name: name, 
                    hitboxBottom: hitboxBottomY.toFixed(2), 
                    terrainHeight: maxTerrainHeight.toFixed(2),
                    clearance: distanceAbove.toFixed(2),
                    minDistance: minDistanceAbove.toFixed(2),
                    worldPos: `(${hitboxAABB.min.x.toFixed(1)}, ${hitboxAABB.min.z.toFixed(1)})`,
                    absWorldPos: `(${(hitboxAABB.min.x + noiseOffset.x).toFixed(1)}, ${(hitboxAABB.min.z + noiseOffset.z).toFixed(1)})`
                });
            }
            
            return collision;
        }
        
        // Check collision for both hitboxes
        if (bodyHitbox && wingHitbox) {
            const bodyCollision = checkHitboxCollision(bodyHitbox, 'body');
            const wingCollision = checkHitboxCollision(wingHitbox, 'wing');
            
            if (bodyCollision || wingCollision) {
                collisionDetected = true;
            }
        } else {
            // Fallback to simple collision check if hitboxes aren't loaded
            const terrainHeight = calculateTerrainHeight(noiseOffset.x, noiseOffset.z, { x: 0, z: 0 });
            if (airplane.position.y <= terrainHeight) {
                collisionDetected = true;
            }
        }
        
        // Debug logging for collision
        if (collisionDetected && !isExploded) {
            console.log('COLLISION DETECTED!', hitboxPoints.map(p => 
                `${p.name}: HitboxBottom=${p.hitboxBottom}, Terrain=${p.terrainHeight}, Clearance=${p.clearance}, World=${p.worldPos}, AbsWorld=${p.absWorldPos}`
            ).join(', '));
        }
        
        // Periodic debug logging to verify coordinate system (every 60 frames)
        if (frameCount % 60 === 0 && bodyHitbox && wingHitbox && !isExploded) {
            bodyHitbox.updateMatrixWorld(true);
            const bodyAABB = new THREE.Box3().setFromObject(bodyHitbox);
            const centerX = (bodyAABB.min.x + bodyAABB.max.x) / 2;
            const centerZ = (bodyAABB.min.z + bodyAABB.max.z) / 2;
            const absX = centerX + noiseOffset.x;
            const absZ = centerZ + noiseOffset.z;
            const terrainAtCenter = calculateTerrainHeight(absX, absZ, { x: 0, z: 0 });
            const distance = bodyAABB.min.y - terrainAtCenter;
            console.log(`[Debug] Body hitbox: world(${centerX.toFixed(1)}, ${centerZ.toFixed(1)}) abs(${absX.toFixed(1)}, ${absZ.toFixed(1)}) terrain=${terrainAtCenter.toFixed(1)} hitboxBottom=${bodyAABB.min.y.toFixed(1)} distance=${distance.toFixed(2)}`);
        }
        
        if (collisionDetected && !isExploded) {
            // Trigger explosion
            isExploded = true;
            // Create explosion lower (below plane center) for more grounded effect
            createExplosion(scene, 0, airplane.position.y - 0.5, 0, noiseOffset);
            setTimeout(showRespawnPrompt, RESPAWN_PROMPT_DELAY);
            
            // Fade out trail
            fadeOutTrail();
            
            // Turn off spotlight (by intensity: hiding a light makes every material recompile,
            // which would freeze the first frame of the explosion)
            const lights = scene.userData.lights;
            if (lights && lights.spotlight) {
                lights.spotlight.intensity = 0;
            }
            
            // Make plane disappear (fade out)
            airplane.traverse((child) => {
                if (child.isMesh) {
                    child.material.transparent = true;
                    child.material.opacity = 0;
                    child.visible = false;
                }
            });
        }
        
        if (!isExploded) {
            updateClouds(scene, noiseOffset);
            updateTrail(scene, airplane, noiseOffset);
        }

        // Update camera position based on lock state
        updateCameraPosition(airplane);
        
        // Adaptive pixelation based on camera distance to terrain
        // When close to terrain, reduce pixel size for more detail
        // When far, increase pixel size for better performance and retro look
        if (pixelPass) {
            // Get camera position in world space
            const cameraWorldPos = camera.position.clone();
            
            // Calculate terrain height at camera's X/Z position
            // Camera is in world space, terrain is at -noiseOffset, so we need to convert
            const cameraAbsoluteX = cameraWorldPos.x + noiseOffset.x;
            const cameraAbsoluteZ = cameraWorldPos.z + noiseOffset.z;
            const terrainHeightAtCamera = calculateTerrainHeight(cameraAbsoluteX, cameraAbsoluteZ, { x: 0, z: 0 });
            const terrainSurfaceY = terrainHeightAtCamera - (noiseOffset.y || 0);
            
            // Calculate distance from camera to terrain surface
            const distanceToTerrain = Math.abs(cameraWorldPos.y - terrainSurfaceY);
            
            // Adaptive pixel size: smaller when close, larger when far
            // Clamp between 1 (very close, high detail) and 8 (far, retro look)
            // Use logarithmic scaling for smooth transitions
            const minPixelSize = 1;
            const maxPixelSize = 8;
            const minDistance = 10;   // Very close - reduced from 5 for more noticeable effect
            const maxDistance = 150;  // Far away - reduced from 200 for more noticeable effect
            
            let adaptivePixelSize;
            if (distanceToTerrain < minDistance) {
                adaptivePixelSize = minPixelSize;
            } else if (distanceToTerrain > maxDistance) {
                adaptivePixelSize = maxPixelSize;
            } else {
                // Logarithmic interpolation for smooth transition
                const t = (distanceToTerrain - minDistance) / (maxDistance - minDistance);
                const logT = Math.log(1 + t * (Math.E - 1)); // Map 0-1 to log scale
                adaptivePixelSize = minPixelSize + (maxPixelSize - minPixelSize) * logT;
            }
            
            // Update pixel size (only if changed significantly to avoid constant updates)
            const currentPixelSize = pixelPass.pixelSize || g_pixelSize;
            const newPixelSize = Math.round(adaptivePixelSize);
            if (Math.abs(currentPixelSize - newPixelSize) > 0.1) {
                pixelPass.pixelSize = newPixelSize;
                
                // Debug logging every 60 frames (about once per second) to verify it's working
                if (frameCount % 60 === 0) {
                    console.log(`Adaptive pixelation: distance=${distanceToTerrain.toFixed(1)}, pixelSize=${newPixelSize}`);
                }
            }
        }
    }
    
    // Update explosion particles, and let the smoke trail finish fading out
    if (isExploded) {
        updateExplosion(deltaTime);
        updateTrail(scene, airplane, noiseOffset);
    }

    // Shake the camera for this frame only, so the player's view ends up where it was
    const shake = getExplosionShake();
    camera.position.add(shake);

    // Update compass position and rotation
    updateCompass();

    // Render the scene
    try {
        if (composer) {
            composer.render();
        } else if (renderer && scene && camera) {
            renderer.render(scene, camera);
        }
    } catch (renderError) {
        console.error('Render error:', renderError);
        // Fallback to basic renderer
        if (renderer && scene && camera) {
            renderer.render(scene, camera);
        }
    }

    camera.position.sub(shake);
}

//===============================================
// Event Handlers
//===============================================
function resizeRendererToDisplaySize(renderer) {
    const canvas = renderer.domElement;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const needResize = canvas.width !== width || canvas.height !== height;
    if (needResize) {
        renderer.setSize(width, height, false);
        composer.setSize(width, height);
    }
    return needResize;
}

window.addEventListener('resize', () => {
    if (resizeRendererToDisplaySize(renderer)) {
        const canvas = renderer.domElement;
        camera.aspect = canvas.clientWidth / canvas.clientHeight;
        camera.updateProjectionMatrix();
    }
});

// The browser never sends a key release if the window loses focus while the key is
// down, which left the plane tilted instead of returning to level
function releaseAllKeys() {
    Object.keys(keyStates).forEach(key => { keyStates[key] = false; });
    fKeyPressed = false;
}
window.addEventListener('blur', releaseAllKeys);

function showRespawnPrompt() {
    document.getElementById('respawnPrompt').classList.add('visible');
    canRespawn = true;
}

// Update key handlers
function onKeyDown(event) {
    // If dead, only a fresh press of Space does anything (Escape still opens the menu)
    if (isExploded) {
        if (event.key === ' ') {
            event.preventDefault(); // Prevent default behavior
            if (canRespawn && !event.repeat) {
                location.reload(); // Reload page to fully regenerate everything
            }
        }
        return; // Don't process other key functions when dead
    }
    
    const key = event.key.toLowerCase();
    switch(key) {
        case 'w': keyStates.w = true; break;
        case 'a': keyStates.a = true; break;
        case 's': keyStates.s = true; break;
        case 'd': keyStates.d = true; break;
        case 'f': keyStates.f = true; break;
        case ' ': 
            if (!keyStates.space) {  // toggle once per press only
                keyStates.space = true;
                toggleCameraLock();
            }
            break;
    }
    
    // Handle arrow keys (they don't lowercase properly)
    switch(event.key) {
        case 'ArrowUp': 
            event.preventDefault(); // Prevent page scrolling
            keyStates.arrowUp = true; 
            break;
        case 'ArrowDown': 
            event.preventDefault(); // Prevent page scrolling
            keyStates.arrowDown = true; 
            break;
        case 'ArrowLeft': 
            event.preventDefault(); // Prevent page scrolling
            keyStates.arrowLeft = true; 
            break;
        case 'ArrowRight': 
            event.preventDefault(); // Prevent page scrolling
            keyStates.arrowRight = true; 
            break;
    }
}

function onKeyUp(event) {
    // If dead, don't process key releases (except Escape for menu)
    if (isExploded && event.key !== 'Escape') {
        return;
    }
    
    // macOS also skips key releases while Cmd is held
    if (event.key === 'Meta') releaseAllKeys();

    const key = event.key.toLowerCase();
    switch(key) {
        case 'w': keyStates.w = false; break;
        case 'a': keyStates.a = false; break;
        case 's': keyStates.s = false; break;
        case 'd': keyStates.d = false; break;
        case 'f': 
            keyStates.f = false;
            fKeyPressed = false;  // Reset fPressed when key is released
            break;
        case ' ': keyStates.space = false; break;
    }
    
    // Handle arrow keys (they don't lowercase properly)
    switch(event.key) {
        case 'ArrowUp': keyStates.arrowUp = false; break;
        case 'ArrowDown': keyStates.arrowDown = false; break;
        case 'ArrowLeft': keyStates.arrowLeft = false; break;
        case 'ArrowRight': keyStates.arrowRight = false; break;
    }
}

// Start the application with error handling
try {
    main();
} catch (error) {
    console.error('Error initializing application:', error);
    // Fallback: try to render a basic scene
    if (renderer && scene && camera) {
        renderer.render(scene, camera);
    }
}