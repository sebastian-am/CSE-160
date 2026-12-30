import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// What the pilot and the companion are made of, see pilot.js and companions.js

// Their pixels have an alpha of their own, like the lights of the jobs (see sheet.js), so every look can tell them
// from the plane and from each other
const MARKS = { pilot: 0.97, companion: 0.945 };
export const figureTools = /* glsl */`
    // 0: none, 1: the pilot, 2: the companion
    int getFigure(vec4 texel) {
        return abs(texel.a - ${MARKS.pilot}) < 0.011 ? 1 : abs(texel.a - ${MARKS.companion}) < 0.011 ? 2 : 0;
    }
`;

// A bit of their own light, because the upper wing keeps the sun away from them
const GLOW = 0.3;

function createMaterial(mark) {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, roughness: 0.9 });
    material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * ${GLOW.toFixed(2)};`)
            .replace('#include <opaque_fragment>', `#include <opaque_fragment>
            gl_FragColor.a = ${mark};`);
    };
    material.customProgramCacheKey = () => `figure ${mark}`;
    return material;
}

export const pilotMaterial = createMaterial(MARKS.pilot);
export const companionMaterial = createMaterial(MARKS.companion);

// parts: painted shapes, see shapes.js
export function createFigure(name, parts, material, position = [0, 0, 0]) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.name = name;
    mesh.position.set(...position);
    mesh.castShadow = true;
    return mesh;
}
