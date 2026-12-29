// Sebastian Morgese
// smorgese@ucsc.edu

//===============================================
// Global Variables
//===============================================
/** @type {Array} */ let clouds = [];
/** @type {Object} */ let lastNoiseOffset = { x: 0, z: 0, y: 0 };

// Control parameters
/** @type {number} */ export const maxRoll = Math.PI / 4;
/** @type {number} */ export const maxPitch = Math.PI / 4;
/** @type {number} */ export const moveSpeed = 0.03;  // Doubled from 0.015
/** @type {number} */ export const returnSpeed = 0.97;

// Propeller: a separate object inside plane.obj. The nose points slightly up in the
// model, so the propeller has to spin around that tilted axis instead of straight Z.
const PROPELLER = {
    HUB: { x: 0, y: 0.2227, z: 1.0606 },  // Point on the spin axis, between the blades
    TILT: 13.88 * Math.PI / 180,          // Upward tilt of the nose
    IDLE_SPIN: 15,                        // Radians per second
    SPIN_PER_SPEED: 3                     // Extra radians per second for each 1x of speed
};

// State variables that need to be modified
let _currentRoll = 0;
let _currentPitch = 0;
let _currentYaw = 0;
let _currentYawRate = 0; // Current yaw rotation rate (radians per second)

// Getters and setters for the state variables
export function getCurrentRoll() { return _currentRoll; }
export function setCurrentRoll(value) { _currentRoll = value; }
export function getCurrentPitch() { return _currentPitch; }
export function setCurrentPitch(value) { _currentPitch = value; }
export function getCurrentYaw() { return _currentYaw; }
export function setCurrentYaw(value) { _currentYaw = value; }
export function getCurrentYawRate() { return _currentYawRate; }
export function setCurrentYawRate(value) { _currentYawRate = value; }

//===============================================
// Imports
//===============================================
import * as THREE from 'three';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

function loadAirplane(scene, camera, controls, noiseOffset, terrainPlane) {
    return new Promise((resolve) => {
        const axesHelper = new THREE.AxesHelper(5);
        axesHelper.visible = false;
        scene.add(axesHelper);

        const mtlLoader = new MTLLoader();
        const objLoader = new OBJLoader();

        mtlLoader.setPath('../assets/airplane/');
        objLoader.setPath('../assets/airplane/');

        mtlLoader.load(
            'plane.mtl',
            (mtl) => {
                mtl.preload();
                objLoader.setMaterials(mtl);
                objLoader.load(
                    'plane.obj',
                    (root) => {
                        scene.add(root);
                        root.name = 'airplane';

                        root.position.set(0, 0, 0);

                        setupPropeller(root);
                        
                        const localAxesHelper = new THREE.AxesHelper(2);
                        localAxesHelper.name = 'localAxes';
                        localAxesHelper.visible = false;
                        root.add(localAxesHelper);
                        
                        // Create hitboxes for collision detection
                        // Body hitbox (fuselage)
                        const bodyHitboxGeometry = new THREE.BoxGeometry(0.8, 0.4, 2.0);
                        const bodyHitboxMaterial = new THREE.MeshBasicMaterial({
                            color: 0xff0000,
                            transparent: true,
                            opacity: 0.3,
                            wireframe: false,
                            side: THREE.DoubleSide,
                            depthWrite: false
                        });
                        const bodyHitbox = new THREE.Mesh(bodyHitboxGeometry, bodyHitboxMaterial);
                        bodyHitbox.name = 'bodyHitbox';
                        bodyHitbox.position.set(0, 0, 0); // Center of fuselage
                        bodyHitbox.rotation.set(-Math.PI / 12, 0, 0); // 10 degrees pitch up
                        bodyHitbox.visible = false; // Hidden by default
                        root.add(bodyHitbox);
                        
                        // Single wing hitbox covering both wings
                        // Wings span from x=-0.6 to x=0.6, each 2 units wide, so total span is ~3.2 units
                        const wingHitboxGeometry = new THREE.BoxGeometry(3.6, 0.6, 0.5); // width, height, depth
                        const wingHitboxMaterial = new THREE.MeshBasicMaterial({
                            color: 0xff0000,
                            transparent: true,
                            opacity: 0.3,
                            wireframe: false,
                            side: THREE.DoubleSide,
                            depthWrite: false
                        });
                        const wingHitbox = new THREE.Mesh(wingHitboxGeometry, wingHitboxMaterial);
                        wingHitbox.name = 'wingHitbox';
                        wingHitbox.position.set(0, 0.25, 0.4); // Centered, slightly forward
                        wingHitbox.rotation.set(-Math.PI / 12, 0, 0); // Same pitch as body
                        wingHitbox.visible = false;
                        root.add(wingHitbox);
                        
                        const lights = scene.userData.lights; // Attach spotlight to airplane
                        if (lights && lights.spotlight && lights.spotTarget) {
                            lights.spotlight.position.set(0, 0.25, 1.25);
                            lights.spotTarget.position.set(0, 0.25, 15);
                            
                            // Ensure spotlight is visible by default
                            lights.spotlight.visible = true;
                            
                            // Add spotlight and target to the airplane
                            root.add(lights.spotlight);
                            root.add(lights.spotTarget);
                            
                            const coneGeometry = new THREE.ConeGeometry(8, 20, 32); // Cool light cone effect
                            const coneMaterial = new THREE.MeshBasicMaterial({
                                color: 0xEFC576,
                                transparent: true,
                                opacity: 0.08,
                                side: THREE.BackSide,
                                depthWrite: false
                            });
                            const lightCone = new THREE.Mesh(coneGeometry, coneMaterial);
                            lightCone.name = 'lightCone';
                            lightCone.rotation.x = -Math.PI / 2;
                            lightCone.position.set(0, 0.25, 11);
                            lightCone.visible = true; // Visible by default along with spotlight
                            root.add(lightCone);
                        }

                        resolve(root);
                    }
                );
            }
        );
    });
}

// Move the propeller's pivot to its hub and line its Z axis up with the engine
function setupPropeller(root) {
    const propeller = root.getObjectByName('Propeller');
    if (!propeller) return;

    const { HUB, TILT } = PROPELLER;
    propeller.geometry.translate(-HUB.x, -HUB.y, -HUB.z);
    propeller.geometry.rotateX(TILT);
    propeller.position.set(HUB.x, HUB.y, HUB.z);
    propeller.rotation.x = -TILT;
}

// Spin the propeller, faster at higher flight speeds
export function updatePropeller(root, speedMultiplier, deltaTime) {
    const propeller = root.getObjectByName('Propeller');
    if (!propeller) return;

    const spinSpeed = PROPELLER.IDLE_SPIN + PROPELLER.SPIN_PER_SPEED * speedMultiplier;
    propeller.rotation.z = (propeller.rotation.z + spinSpeed * deltaTime) % (Math.PI * 2);
}

// Movement control functions
function handleRollAndYaw(root, keys, moveSpeed, maxRoll, currentRoll, currentYaw, speedMultiplier, deltaTime) {
    // Calculate target roll based on input
    let targetRoll = 0;
    let targetYawRate = 0; // Target yaw rotation rate (radians per second)
    
    if (keys.a) {
        // Roll left and turn left
        targetRoll = -maxRoll;
        targetYawRate = moveSpeed * 60; // Convert to radians per second (assuming 60fps base)
    } else if (keys.d) {
        // Roll right and turn right
        targetRoll = maxRoll;
        targetYawRate = -moveSpeed * 60; // Convert to radians per second
    }
    // If neither key is pressed, targetRoll stays 0 (return to level)
    
    // Check if pitch is also active (combining movements)
    const isCombiningMovements = keys.w || keys.s;
    
    // Calculate smoothing factor - much slower for realistic turning
    // Even slower when combining with pitch for smoother transitions
    const baseSmoothingRate = isCombiningMovements ? 1.0 : 1.5; // Slower when combining movements
    // Scale up slightly with speed (slower speeds = slower turning)
    // At speedMultiplier 1.0: rate = 0.7 (combining) or 1.05 (single)
    // At speedMultiplier 2.0: rate = 0.8 (combining) or 1.2 (single)
    // At speedMultiplier 4.0+: rate = 0.9 (combining) or 1.35 (single)
    const speedAdjustedRate = baseSmoothingRate * (0.7 + speedMultiplier * 0.1);
    const smoothingFactor = 1.0 - Math.exp(-speedAdjustedRate * deltaTime);
    
    // Smoothly interpolate roll using exponential smoothing
    const newRoll = THREE.MathUtils.lerp(currentRoll, targetRoll, smoothingFactor);
    currentRoll = newRoll;
    
    // Smoothly interpolate yaw rate to match rotation smoothness
    // This makes the turning movement match the visual rotation
    const newYawRate = THREE.MathUtils.lerp(_currentYawRate, targetYawRate, smoothingFactor);
    _currentYawRate = newYawRate;
    
    // Apply the smoothed yaw rate to update yaw
    currentYaw += newYawRate * deltaTime;
    
    return { roll: currentRoll, yaw: currentYaw };
}

function handlePitch(root, keys, moveSpeed, maxPitch, currentPitch, speedMultiplier, deltaTime) {
    // Calculate target pitch based on input
    let targetPitch = 0;
    
    if (keys.w) {
        // Pitch up
        targetPitch = -maxPitch;
    } else if (keys.s) {
        // Pitch down
        targetPitch = maxPitch;
    }
    // If neither key is pressed, targetPitch stays 0 (return to level)
    
    // Check if roll/yaw is also active (combining movements)
    const isCombiningMovements = keys.a || keys.d;
    
    // Calculate smoothing factor - even slower for pitch (up/down feels snappier)
    // Even slower when combining with roll/yaw for smoother transitions
    const baseSmoothingRate = isCombiningMovements ? 0.7 : 1.0; // Slower when combining movements
    // Scale up slightly with speed (slower speeds = slower turning)
    // At speedMultiplier 1.0: rate = 0.49 (combining) or 0.7 (single)
    // At speedMultiplier 2.0: rate = 0.56 (combining) or 0.8 (single)
    // At speedMultiplier 4.0+: rate = 0.63 (combining) or 0.9 (single)
    const speedAdjustedRate = baseSmoothingRate * (0.7 + speedMultiplier * 0.1);
    const smoothingFactor = 1.0 - Math.exp(-speedAdjustedRate * deltaTime);
    
    // Smoothly interpolate pitch using exponential smoothing
    const newPitch = THREE.MathUtils.lerp(currentPitch, targetPitch, smoothingFactor);
    
    return newPitch;
}

// New function to apply rotations in correct order
function applyRotations(root, currentRoll, currentPitch, currentYaw) {
    // Set rotation order first (important for correct interpretation)
    root.rotation.order = 'YXZ';
    
    // Apply rotations in YXZ order (yaw-pitch-roll)
    // This ensures that:
    // 1. Yaw (Y-axis) is applied first (turning left/right)
    // 2. Pitch (X-axis) is applied second (pitching up/down)  
    // 3. Roll (Z-axis) is applied last (rolling left/right)
    // The set() method takes (x, y, z) which correspond to rotations around X, Y, Z axes
    root.rotation.set(currentPitch, currentYaw, currentRoll);
}

function handleFlashlight(root, keys, lights) {
    if (keys.f) {
        // Only toggle if this is the first frame the key is pressed
        if (!keys.fPressed) {
            keys.fPressed = true;  // Mark as pressed
            if (lights && lights.spotlight) {
                lights.spotlight.visible = !lights.spotlight.visible;
                // Find the light cone in the scene
                const lightCone = root.getObjectByName('lightCone', true);  // true means search recursively
                if (lightCone) {
                    lightCone.visible = !lightCone.visible;
                }
            }
        }
        // Keep fPressed true while key is held
    } else {
        // Key is released, reset the pressed flag
        keys.fPressed = false;
    }
}

export { loadAirplane, handleRollAndYaw, handlePitch, handleFlashlight, applyRotations }; 