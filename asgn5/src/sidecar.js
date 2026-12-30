import * as THREE from 'three';
import { paint, rod } from './shapes.js';
import { companionMaterial, createFigure } from './figures.js';

// Where the companion sits, on the lower wing. Between the wings there's room for 0.47, and the wires there are in front
// of z = 0.3. Measured on plane.obj, so nothing goes through it

const TUB = 0x4480c4, RIM = 0xffd166, INSIDE = 0x2a2230, METAL = 0xa9b0b5;
// It leans back like the body of the plane. x and z of its outline, from the back to the nose, for one side
export const SIDECAR = { place: [-0.74, -0.092, 0.08], tilt: 13.88 * Math.PI / 180, height: 0.15, wall: 0.018, outline: [[0.1, -0.2], [0.148, -0.12], [0.15, 0.04], [0.112, 0.14], [0.05, 0.2]] };

// Like a small boat, open at the top
export function createSidecar() {
    const { outline, height, wall } = SIDECAR, sides = [...outline, ...outline.map(([x, z]) => [-x, z]).reverse()];
    // Every ring of corners is the outline, a bit smaller
    const ring = (inset, y, share = 1) => sides.map(([x, z]) => [Math.sign(x) * (Math.abs(x) - inset) * share, y, (z - Math.sign(z) * inset) * share]);
    const band = (from, to) => sides.flatMap((_, i) => {
        const j = (i + 1) % sides.length;
        return [from[i], from[j], to[j], from[i], to[j], to[i]].flat();
    });
    const lid = (corners) => corners.slice(1, -1).flatMap((corner, i) => [corners[0], corner, corners[i + 2]].flat());
    const shape = (corners, color) => {
        const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
        geometry.computeVertexNormals();
        return paint(geometry, color);
    };
    const bottom = ring(0, 0, 0.72), belly = ring(0, height * 0.45, 0.97), edge = height - 0.024;
    const parts = [
        shape([...lid(bottom), ...band(bottom, belly), ...band(belly, ring(0, edge))], TUB),
        shape([...band(ring(-0.008, edge), ring(-0.008, height)), ...band(ring(-0.008, height), ring(wall, height)), ...band(ring(0, edge), ring(-0.008, edge))], RIM),
        shape([...band(ring(wall, height), ring(wall, 0.012, 0.72)), ...lid(ring(wall, 0.012, 0.72))], INSIDE)
    ];
    const mesh = createFigure('sidecar', parts, companionMaterial, SIDECAR.place);
    mesh.rotation.x = -SIDECAR.tilt;
    return mesh;
}

// What holds the sidecar: a shelf that goes on from the wing, struts up to the other wing, and bars to the body.
// paintwork: the material of the airplane
export function createMount(paintwork) {
    const [middle, y, z0] = SIDECAR.place, slope = Math.tan(SIDECAR.tilt);
    const SPACE = 0.0015;                                               // Between things that touch
    const shelfTop = z => y + (z - z0) * slope - SPACE;                 // Under the sidecar
    const wingTop = z => -0.089 + (z - 0.159) * 0.3057 + SPACE;         // On the lower wing
    const wingBottom = z => 0.361 + z * 0.21 - SPACE;                   // Under the upper wing
    // Places on the texture of the airplane with its light red, its dark red, and the red of its struts
    const LIGHT = [0.0803, 0.9724], DARK = [0.0803, 0.9186], STRUT = [0.5113, 0.8417];
    const corners = [], uvs = [];
    const face = (uv, a, b, c, d) => { corners.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) uvs.push(...uv); };

    // The shelf from the front to the back: z, top, bottom, and half of the width. It goes around the edge of the wing
    const END = 0.157;
    const rows = [
        [0.285, wingTop(0.285) + 0.0005, wingTop(0.285), 0.2], [0.262, shelfTop(0.262), wingTop(0.262), 0.215], [END + 0.002, shelfTop(END), wingTop(END + 0.002), 0.235],
        [END, shelfTop(END), -0.108, 0.235], [0.04, shelfTop(0.04), shelfTop(0.04) - 0.027, 0.205], [-0.07, shelfTop(-0.07), shelfTop(-0.07) - 0.019, 0.14], [-0.14, shelfTop(-0.14), shelfTop(-0.14) - 0.012, 0.075]
    ];
    const at = ([z, top, bottom, width], side, isTop) => [middle + side * width, isTop ? top : bottom, z];
    rows.slice(1).forEach((back, i) => {
        const front = rows[i];
        face(LIGHT, at(front, 1, true), at(back, 1, true), at(back, -1, true), at(front, -1, true));
        face(DARK, at(front, -1, false), at(back, -1, false), at(back, 1, false), at(front, 1, false));
        for (const side of [-1, 1]) {
            const edge = [at(front, side, true), at(front, side, false), at(back, side, false), at(back, side, true)];
            face(DARK, ...(side > 0 ? edge : edge.reverse()));
        }
    });
    const last = rows.at(-1);
    face(DARK, at(last, 1, true), at(last, 1, false), at(last, -1, false), at(last, -1, true));

    // Struts next to the sidecar, a bit wider apart at the top
    for (const side of [-1, 1]) {
        const x = isTop => middle + side * (isTop ? 0.215 : 0.195), corner = (across, z, isTop) => [x(isTop) + across * 0.011, isTop ? wingBottom(z) : shelfTop(z) + SPACE, z];
        const around = [[-1, 0.165], [1, 0.165], [1, 0.225], [-1, 0.225]];
        around.forEach(([across, z], i) => {
            const [nextAcross, nextZ] = around[(i + 1) % 4];
            face(STRUT, corner(across, z, true), corner(nextAcross, nextZ, true), corner(nextAcross, nextZ, false), corner(across, z, false));
        });
    }
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(corners, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    const shelf = new THREE.Mesh(geometry, paintwork);
    shelf.name = 'mount shelf';
    shelf.castShadow = true;

    const bars = [];
    for (const [z, height, body] of [[-0.05, -0.036, -0.2815], [0.065, -0.01, -0.302]]) {
        const end = [body - 0.004, height - 0.012, z], start = [middle + 0.1525, height, z];
        bars.push(paint(rod(start, end, 0.016), METAL), paint(rod(end, [end[0] - 0.014, end[1], z], 0.032, 8), METAL), paint(rod(start, [start[0] + 0.014, height, z], 0.032, 8), METAL));
    }
    return [shelf, createFigure('mount bars', bars, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.7 }))];
}
