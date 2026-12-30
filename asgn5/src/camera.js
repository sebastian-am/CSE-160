import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Main camera setup
const fov = 50;
const aspect = window.innerWidth / window.innerHeight;
const near = 0.1;
const far = 1000;
const camera = new THREE.PerspectiveCamera(fov, aspect, near, far);
camera.position.set(0, 5, -10);  // Position sligthly behind and above the plane
camera.lookAt(0, 0, 0);

// Chase camera: follows behind the plane, always a little late, so turns and dives have weight
const CHASE = {
    DISTANCE: { start: 11, min: 6, max: 40 },
    HEIGHT_ANGLE: 0.2,          // How far above the tail it sits
    LOOK_AHEAD: 7,              // Looks at a point in front of the plane
    LOOK_UP: 1.9,               // and above it, which leaves room for the sky
    TURN_SPEED: 2.6,            // How quickly it catches up with a turn
    PITCH_SPEED: 2.2,
    PITCH_SHARE: 0.55,          // How much of a climb or dive it follows
    ROLL_SHARE: 0.22,           // How much it leans into turns
    BOOST_FOV: 14,              // Wider view while boosting
    AIM: { HEIGHT_ANGLE: 0.2, LOOK_DOWN: 4.6, DISTANCE: 0.15 },  // Changes that show the ground when it's time to drop a package
    LOOK_BACK_DELAY: 1.2,       // Seconds after letting go of the mouse until it looks ahead again
    GROUND_CLEARANCE: 2.2
};

// Controls for the free camera - will be attached to canvas in main()
let controls = null;
let isFree = false;

const chase = { yaw: 0, pitch: 0, roll: 0, distance: CHASE.DISTANCE.start, zoom: CHASE.DISTANCE.start, lookYaw: 0, lookPitch: 0, crash: 0, aim: 0, isDragging: false, idle: 0 };

// Function to initialize controls with canvas
export function initControls(canvas) {
    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.screenSpacePanning = false;
    controls.minDistance = 5;
    controls.maxDistance = 50;
    controls.enabled = false;

    // Looking around and zooming with the chase camera
    canvas.addEventListener('pointerdown', (event) => {
        if (isFree) return;
        chase.isDragging = true;
        canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
        if (!chase.isDragging || isFree) return;
        chase.lookYaw -= event.movementX * 0.006;
        chase.lookPitch = THREE.MathUtils.clamp(chase.lookPitch + event.movementY * 0.005, -0.9, 1.2);
    });
    for (const type of ['pointerup', 'pointercancel']) {
        canvas.addEventListener(type, () => { chase.isDragging = false; chase.idle = 0; });
    }
    canvas.addEventListener('wheel', (event) => {
        if (isFree) return;
        event.preventDefault();
        const { min, max } = CHASE.DISTANCE;
        chase.zoom = THREE.MathUtils.clamp(chase.zoom * Math.exp(event.deltaY * 0.001), min, max);
    }, { passive: false });
    return controls;
}

// Switch between the chase camera and the free camera, which only moves with the mouse
export function toggleFreeCamera() {
    isFree = !isFree;
    if (controls) {
        controls.enabled = isFree;
        controls.target.set(0, 0, 0);
    }
    return isFree;
}

// Stops the free camera while the menu is open
export function setCameraEnabled(isEnabled) {
    if (controls) controls.enabled = isEnabled && isFree;
}

const follow = (speed, deltaTime) => 1 - Math.exp(-speed * deltaTime);
const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const lookTarget = new THREE.Vector3();

// Put the chase camera right behind the plane (used at the start)
export function resetChase(yaw) {
    Object.assign(chase, { yaw, pitch: 0, roll: 0, distance: chase.zoom, lookYaw: 0, lookPitch: 0, crash: 0, aim: 0 });
}

// getGround(x, z) returns the height of the ground compared to the plane. aim (0 to 1) is how much
// of the ground ahead to show
export function updateCamera(airplane, { boost, aim, isCrashed }, getGround, deltaTime) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, fov + CHASE.BOOST_FOV * boost, follow(3, deltaTime));
    camera.updateProjectionMatrix();

    if (isFree) {
        controls.update();
        return;
    }

    const { x: pitch, y: yaw, z: roll } = airplane.rotation;
    chase.yaw += wrapAngle(yaw - chase.yaw) * follow(CHASE.TURN_SPEED, deltaTime);
    chase.pitch += (pitch - chase.pitch) * follow(CHASE.PITCH_SPEED, deltaTime);
    chase.roll += (roll - chase.roll) * follow(3, deltaTime);
    chase.aim += (aim - chase.aim) * follow(1.8, deltaTime);
    // After a crash it backs up and watches the fire
    chase.crash += ((isCrashed ? 1 : 0) - chase.crash) * follow(1.6, deltaTime);
    chase.distance += (chase.zoom * (1 + chase.crash * 0.5 + chase.aim * CHASE.AIM.DISTANCE) + boost * 1.5 - chase.distance) * follow(4, deltaTime);
    if (!chase.isDragging) {
        chase.idle += deltaTime;
        if (chase.idle > CHASE.LOOK_BACK_DELAY) {
            chase.lookYaw = wrapAngle(chase.lookYaw) * (1 - follow(2.5, deltaTime));
            chase.lookPitch *= 1 - follow(2.5, deltaTime);
        }
    }

    // pitch is positive when the nose points down
    const angle = chase.yaw + chase.lookYaw;
    const height = THREE.MathUtils.clamp(CHASE.HEIGHT_ANGLE + chase.pitch * CHASE.PITCH_SHARE * (1 - chase.crash) + chase.crash * 0.2 + chase.aim * CHASE.AIM.HEIGHT_ANGLE + chase.lookPitch, -1.3, 1.45);
    camera.position.set(
        -Math.sin(angle) * Math.cos(height) * chase.distance,
        Math.sin(height) * chase.distance,
        -Math.cos(angle) * Math.cos(height) * chase.distance
    );
    camera.position.y = Math.max(camera.position.y, getGround(camera.position.x, camera.position.z) + CHASE.GROUND_CLEARANCE);

    // Look ahead of the plane, or at the plane itself while looking around
    const ahead = Math.max(Math.cos(chase.lookYaw), 0) * Math.max(1 - Math.abs(chase.lookPitch) * 1.2, 0) * (1 - chase.crash);
    lookTarget.set(
        Math.sin(chase.yaw) * CHASE.LOOK_AHEAD * ahead,
        (CHASE.LOOK_UP - chase.aim * CHASE.AIM.LOOK_DOWN - Math.sin(chase.pitch) * CHASE.LOOK_AHEAD * CHASE.PITCH_SHARE) * ahead,
        Math.cos(chase.yaw) * CHASE.LOOK_AHEAD * ahead
    );
    camera.lookAt(lookTarget);
    camera.rotateZ(-chase.roll * CHASE.ROLL_SHARE * ahead);
}

export { camera };
