import * as THREE from 'three';

const WATER_CONFIG = {
    SIZE: 1400,            // Width of the water sheet, reaches as far as the loaded terrain
    CELL: 8,               // Width of one low-poly facet
    WAVE_HEIGHT: 0.6,      // Highest the waves go above or below the water level
    COLOR: 0x2f8fc0,
    OPACITY: 0.62          // How much of the lake bed the water hides
};

let water = null;
export const waterTime = { value: 0 };  // Seconds, also moves the foam on the beaches

// Each corner bobs on its own, and the facets catch the sun as they tilt. Everything is based
// on the world position, so the waves stay put while the sheet follows the plane
const WAVE_SHADER = /* glsl */`
    vec2 waterCell = floor((modelMatrixOrigin + position.xy * vec2(1.0, -1.0)) / ${WATER_CONFIG.CELL.toFixed(1)} + 0.5);
    float waterHash = fract(sin(dot(mod(waterCell, 512.0), vec2(12.9898, 78.233))) * 43758.5453);
    float phase = waterHash * 6.2832;
    transformed.xy += vec2(cos(phase), sin(phase)) * ${(WATER_CONFIG.CELL * 0.25).toFixed(2)};
    transformed.z += (sin(waterTime * 1.1 + phase) * 0.6 + sin(waterTime * 0.7 + waterCell.x * 0.35 + waterCell.y * 0.2) * 0.4)
        * ${WATER_CONFIG.WAVE_HEIGHT.toFixed(2)};
`;

// Adds the water to the terrain group, so it moves with the terrain
export function createWater(terrainGroup, waterLevel) {
    const { SIZE, CELL, COLOR, OPACITY } = WATER_CONFIG;
    const segments = Math.round(SIZE / CELL / 2) * 2;  // Even, so the corners land on the world grid
    const geometry = new THREE.PlaneGeometry(segments * CELL, segments * CELL, segments, segments);
    geometry.deleteAttribute('uv');

    const origin = { value: new THREE.Vector2() };
    const material = new THREE.MeshStandardMaterial({
        color: COLOR,
        roughness: 0.45,
        metalness: 0.1,
        flatShading: true,
        transparent: true,
        opacity: OPACITY
    });
    material.onBeforeCompile = (shader) => {
        shader.uniforms.waterTime = waterTime;
        shader.uniforms.modelMatrixOrigin = origin;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float waterTime;\nuniform vec2 modelMatrixOrigin;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WAVE_SHADER}`);
    };

    water = new THREE.Mesh(geometry, material);
    water.name = 'water';
    water.rotation.x = -Math.PI / 2;
    water.position.y = waterLevel;
    water.frustumCulled = false;
    water.receiveShadow = true;
    water.renderOrder = -1;  // Before smoke and other see-through things, which are above it
    water.userData.origin = origin.value;
    terrainGroup.add(water);
}

// Color it for the region, and keep the sheet under the plane, moving a whole facet at a time so the waves don't slide
export function updateWater(noiseOffset, color, deltaTime) {
    if (!water) return;
    water.material.color.copy(color);
    waterTime.value += deltaTime;

    const { CELL } = WATER_CONFIG;
    water.position.x = Math.round(noiseOffset.x / CELL) * CELL;
    water.position.z = Math.round(noiseOffset.z / CELL) * CELL;
    water.userData.origin.set(water.position.x, water.position.z);
}
