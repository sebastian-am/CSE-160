import * as THREE from 'three';

// Helpers for building low-poly models out of simple shapes

// Give a shape one color and put it in place, ready to be merged with others
export function paint(geometry, color, matrix) {
    const painted = geometry.index ? geometry.toNonIndexed() : geometry;
    painted.deleteAttribute('uv');
    if (matrix) painted.applyMatrix4(matrix);
    const { r, g, b } = new THREE.Color(color);
    const colors = new Float32Array(painted.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) colors.set([r, g, b], i);
    painted.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return painted;
}

// Paint a round shape in two colors, in strips from top to bottom
export function paintStripes(geometry, color, otherColor, strips) {
    const painted = paint(geometry, color);
    const { r, g, b } = new THREE.Color(otherColor);
    const { position, color: colors } = painted.attributes;
    for (let i = 0; i < position.count; i += 3) {
        const x = position.getX(i) + position.getX(i + 1) + position.getX(i + 2);
        const z = position.getZ(i) + position.getZ(i + 1) + position.getZ(i + 2);
        if (Math.floor((Math.atan2(z, x) + Math.PI) / (Math.PI * 2 / strips)) % 2) {
            for (let corner = i; corner < i + 3; corner++) colors.setXYZ(corner, r, g, b);
        }
    }
    return painted;
}

export function box(width, height, depth, x, y, z) {
    return new THREE.BoxGeometry(width, height, depth).translate(x, y, z);
}

export const ball = (size, detail = 1) => new THREE.IcosahedronGeometry(size, detail);
// Moves a shape
export const place = (geometry, x, y, z) => geometry.translate(x, y, z);

// A round column between two points, with the size at both ends
export function column([x1, y1, z1], size1, [x2, y2, z2], size2) {
    const geometry = new THREE.CylinderGeometry(size2, size1, y2 - y1, 10), { position } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
        const along = position.getY(i) / (y2 - y1) + 0.5;
        position.setXYZ(i, position.getX(i) + x1 + (x2 - x1) * along, y1 + (y2 - y1) * along, position.getZ(i) + z1 + (z2 - z1) * along);
    }
    return geometry;
}

// A bar between any two points
export function rod(from, to, size, corners = 6) {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), direction = b.clone().sub(a);
    const geometry = new THREE.CylinderGeometry(size, size, direction.length(), corners);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
    return geometry.translate(...a.add(b).multiplyScalar(0.5));
}

// Roof with two slopes. The bottom is at y, and it sticks out over the walls a bit
export function gableRoof(width, height, depth, y, overhang = 0.18) {
    const w = width / 2 + overhang, d = depth / 2 + overhang;
    const [a, b, c, e] = [[-w, y, d], [w, y, d], [w, y, -d], [-w, y, -d]];
    const front = [0, y + height, d], back = [0, y + height, -d];
    const corners = [a, b, front, c, e, back, b, c, back, b, back, front, e, a, front, e, front, back, a, e, c, a, c, b];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(corners.flat()), 3));
    geometry.computeVertexNormals();
    return geometry;
}

export function pyramidRoof(width, height, depth, y, overhang = 0.18) {
    const geometry = new THREE.ConeGeometry(Math.SQRT1_2, height, 4).rotateY(Math.PI / 4).toNonIndexed();
    geometry.computeVertexNormals();
    return geometry.scale(width + overhang * 2, 1, depth + overhang * 2).translate(0, y + height / 2, 0);
}

// The trunk of a palm is a curve made of short pieces, thinner toward the top. lean: how far the top is to the side
export function palmTrunk(height, lean, count = 5) {
    const at = i => new THREE.Vector3((i / count) ** 2 * lean, i / count * height - 0.2, 0);
    const pieces = Array.from({ length: count }, (_, i) => {
        const from = at(i), to = at(i + 1), along = to.clone().sub(from);
        const radius = 0.23 - i * 0.024;
        // Each piece is a bit wider at its top, like the rings of a real one
        return new THREE.CylinderGeometry(radius * 0.92, radius * 0.72, along.length() + 0.04, 6, 1, true)
            .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize()))
            .translate(...from.lerp(to, 0.5));
    });
    return { pieces, top: at(count).toArray() };
}

// Leaves that rise from the middle and hang down at the end, folded along their middle line. Every other one is
// shorter and stands up more
export function palmLeaves(count, length) {
    return Array.from({ length: count }, (_, i) => {
        const isUpper = i % 2, reach = length * (isUpper ? 0.72 : 1), lift = isUpper ? 0.42 : 0;
        // Distance from the trunk, height, and half of the width
        const line = [[0, 0, 0.1], [0.36, 0.3 + lift, 0.36], [0.76, 0.02 + lift, 0.36], [1, -0.72 + lift, 0.05]].map(([r, y, w]) => [r * reach, y, w]);
        const corners = [];
        for (let j = 1; j < line.length; j++) {
            const [r, y, w] = line[j - 1], [nextR, nextY, nextW] = line[j];
            for (const side of [-1, 1]) {
                const a = [r, y, 0], b = [nextR, nextY, 0], c = [nextR, nextY - nextW * 0.6, nextW * side], d = [r, y - w * 0.6, w * side];
                corners.push(a, b, c, a, c, d, a, c, b, a, d, c);  // Both sides
            }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(corners.flat()), 3));
        geometry.computeVertexNormals();
        return geometry.rotateY(i * Math.PI * 2 / count);
    });
}
