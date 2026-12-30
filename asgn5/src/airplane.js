// Sebastian Morgese
// smorgese@ucsc.edu

//===============================================
// Global Variables
//===============================================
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
import { addPilot, updatePilot } from './pilot.js';

function loadAirplane(scene) {
    return new Promise((resolve) => {
        const axesHelper = new THREE.AxesHelper(5);
        axesHelper.name = 'globalAxes';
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
                        root.traverse((child) => {
                            if (!child.isMesh) return;
                            child.castShadow = true;
                            // Less shiny, or the wings turn white when the sun hits them
                            for (const material of [child.material].flat()) material.specular?.multiplyScalar(0.3);
                        });
                        addPilot(root);
                        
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
                            
                            // Add spotlight and target to the airplane
                            root.add(lights.spotlight);
                            root.add(lights.spotTarget);
                            
                            // Cool light cone effect. Open at the end and fading toward it, because the
                            // camera looks through it from behind
                            const coneGeometry = new THREE.ConeGeometry(8, 20, 32, 6, true);
                            const { position } = coneGeometry.attributes;
                            const colors = new Float32Array(position.count * 4).fill(1);
                            for (let i = 0; i < position.count; i++) {
                                colors[i * 4 + 3] = ((position.getY(i) + 10) / 20) ** 1.5;
                            }
                            coneGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
                            const coneMaterial = new THREE.MeshBasicMaterial({
                                color: 0xEFC576,
                                vertexColors: true,
                                transparent: true,
                                opacity: 0,  // Set by updateHeadlight
                                side: THREE.BackSide,
                                depthWrite: false
                            });
                            const lightCone = new THREE.Mesh(coneGeometry, coneMaterial);
                            lightCone.name = 'lightCone';
                            lightCone.rotation.x = -Math.PI / 2;
                            lightCone.position.set(0, 0.25, 11);
                            lightCone.userData.noOutline = true;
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

// Everything on the plane that moves by itself: the propeller, which spins faster at higher speeds, and the pilot
export function updateParts(root, speedMultiplier, deltaTime) {
    updatePilot(speedMultiplier, _currentRoll, _currentYawRate, deltaTime);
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

// The headlight turns on by itself at night. F switches it on or off until the next dusk or dawn
const LIGHT_CONE_OPACITY = 0.2;
let isHeadlightOn = false;
let isNight = false;
let brightness = 0;

export function updateHeadlight(root, lights, night, isToggled, hasPower, deltaTime) {
    if (isNight !== night > 0.5) {
        isNight = night > 0.5;
        isHeadlightOn = isNight;
    }
    if (isToggled) isHeadlightOn = !isHeadlightOn;

    // Changes the brightness and never the visibility: hiding a light makes every material
    // recompile, which freezes the game for a moment
    const target = isHeadlightOn ? 1 : 0;
    brightness = hasPower ? THREE.MathUtils.lerp(brightness, target, 1 - Math.exp(-14 * deltaTime)) : 0;
    lights.spotlight.intensity = lights.spotlightIntensity * brightness;

    const lightCone = root.getObjectByName('lightCone');
    if (lightCone) lightCone.material.opacity = LIGHT_CONE_OPACITY * brightness;
}

export { loadAirplane, handleRollAndYaw, handlePitch, applyRotations };
