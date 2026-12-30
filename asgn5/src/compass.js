// Sebastian Morgese
// smorgese@ucsc.edu

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Sizes are compared to the radius of the compass. North (+Z) is at the top, and east (-X) is on the right
const COMPASS_CONFIG = {
    needleLength: 0.54,     // Ends before the letters
    needleWidth: 0.9,
    letterRadius: 0.67,     // From the center to the middle of the letters
    markerRadius: 0.89,     // From the center to the dots on the rim
    // Compass swing parameters
    swingStrength: 60,      // Strength of the spring
    swingDamping: 6         // Resistance of the spring
};

let compassNeedle;
let frame = new THREE.Mesh();

// Variables for compass swing
let currentHeading = 0;  // North
let headingVelocity = 0;

// Dots on the rim, in the direction of the places to fly to
const markers = [0, 1, 2].map(() => new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), new THREE.MeshBasicMaterial()));

// The letters of the model are too thin for the pixels, so these are drawn in their place, pixel by pixel
const LETTERS = {
    N: ['#...#', '##..#', '#.#.#', '#..##', '#...#'],
    E: ['####', '#...', '###.', '#...', '####'],
    S: ['.####', '#....', '.###.', '....#', '####.'],
    W: ['#...#', '#...#', '#.#.#', '##.##', '#...#']
};
const LETTER_PLACES = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const LETTER_COLORS = { N: '#b0382c', E: '#33261d', S: '#33261d', W: '#33261d' };
const letterCanvas = document.createElement('canvas');
const letterTexture = new THREE.CanvasTexture(letterCanvas);
Object.assign(letterTexture, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });

// size: of the whole compass in pixels. One pixel of the letters is one pixel of the picture. font: for smooth ones.
// radius: of the compass, if there's space around it
export function drawLetters(size, font, radius = size / 2) {
    letterCanvas.width = letterCanvas.height = size;
    const context = letterCanvas.getContext('2d');
    if (font) return drawSmoothLetters(context, size, font, radius);
    for (const [letter, rows] of Object.entries(LETTERS)) {
        const [x, y] = LETTER_PLACES[letter].map(side => (size - 1) / 2 + Math.round(side * COMPASS_CONFIG.letterRadius * size / 2));
        context.fillStyle = LETTER_COLORS[letter];
        rows.forEach((row, j) => [...row].forEach((dot, i) => {
            if (dot === '#') context.fillRect(x - Math.floor(row.length / 2) + i, y - Math.floor(rows.length / 2) + j, 1, 1);
        }));
    }
    letterTexture.dispose();
    letterTexture.needsUpdate = true;
}

function drawSmoothLetters(context, size, font, radius) {
    context.font = `bold ${Math.round(radius * 0.34)}px ${font}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const [letter, place] of Object.entries(LETTER_PLACES)) {
        const [x, y] = place.map(side => size / 2 + side * COMPASS_CONFIG.letterRadius * radius);
        context.fillStyle = LETTER_COLORS[letter];
        context.fillText(letter, x, y + radius * 0.02);
    }
    letterTexture.dispose();
    letterTexture.needsUpdate = true;
}

// Leaves out the letters of the model, which are farther from the middle than the star
function removeLetters(geometry) {
    const { position } = geometry.attributes, index = [];
    const isLetter = i => Math.hypot(position.getY(i), position.getZ(i)) > 0.58;
    const count = geometry.index ? geometry.index.count : position.count;
    for (let i = 0; i < count; i += 3) {
        const corners = [i, i + 1, i + 2].map(j => geometry.index ? geometry.index.getX(j) : j);
        if (!corners.some(isLetter)) index.push(...corners);
    }
    geometry.setIndex(index);
}

const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Load the compass model. It's one unit big and looks toward +Z
export async function loadCompass() {
    const loader = new GLTFLoader().setPath('../assets/compass/');
    const compass = new THREE.Group();
    compass.add(...markers);
    try {
        const [body, needle] = await Promise.all([loader.loadAsync('body.glb'), loader.loadAsync('needle.glb')]);
        body.scene.rotation.y = needle.scene.rotation.y = Math.PI;
        body.scene.updateMatrixWorld(true);
        body.scene.traverse((object) => {
            if (!object.isMesh) return;
            if (object.material.name === 'gray') {
                removeLetters(object.geometry);
                object.material.color.set(0x5a4c44);
            }
            if (object.material.name === 'Dark_blue') {
                frame = object.clone();
                frame.material = object.material.clone();
                object.matrixWorld.decompose(frame.position, frame.quaternion, frame.scale);
            }
        });
        compass.add(body.scene);

        const letters = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardMaterial({ map: letterTexture, alphaTest: 0.5 }));
        letters.position.z = 0.065;
        compass.add(letters);
        compass.userData.letters = letters;

        compassNeedle = new THREE.Group();
        compassNeedle.add(needle.scene);
        needle.scene.scale.set(COMPASS_CONFIG.needleWidth, COMPASS_CONFIG.needleLength, 1);
        compass.add(compassNeedle);
    } catch (error) {
        console.error('Error loading the compass:', error);
    }
    return compass;
}

export const getNeedleAngle = () => currentHeading;

// A copy of the rim without the dial, for the map
export const getCompassFrame = () => frame;

// heading: of the plane, 0 = north, growing toward +X. targets: up to three { x, z, color }
export function updateCompass(heading, noiseOffset, targets, deltaTime) {
    const { markerRadius, swingStrength, swingDamping } = COMPASS_CONFIG;
    markers.forEach((marker, i) => {
        const target = targets[i];
        marker.visible = Boolean(target);
        if (!target) return;
        const angle = Math.atan2(target.x - noiseOffset.x, target.z - noiseOffset.z);
        marker.position.set(-Math.sin(angle) * markerRadius, Math.cos(angle) * markerRadius, 0.25);
        marker.material.color.set(target.color);
    });

    // The red end points where the plane is going, with a swing effect
    if (!compassNeedle) return;
    // Apply spring physics for swinging effect, in small steps so slow frames don't break it
    const steps = Math.ceil(deltaTime / 0.01);
    for (let i = 0; i < steps; i++) {
        const step = deltaTime / steps;
        headingVelocity += wrapAngle(heading - currentHeading) * swingStrength * step;
        headingVelocity *= Math.exp(-swingDamping * step);
        currentHeading = wrapAngle(currentHeading + headingVelocity * step);
    }
    compassNeedle.rotation.z = currentHeading;
}
