import * as THREE from 'three';
import { noise2D, MOUNTAINS, PLAINS, DESERT, AUTUMN, FROZEN, ISLANDS, WATER_LEVEL } from './regions.js';

// Streets grow like a plant: two main roads start in the middle of a town, side streets branch off of
// them, and more streets branch off of those. While a street grows it turns toward the direction that
// fits the place, for example along the shore or around a hill. All positions are compared to the
// middle of the town

//===============================================
// Configuration
//===============================================
const STEP = 3;                 // Distance between two points of a street
const STEEPEST = 0.42;
const CONNECT_DISTANCE = 4.6;   // Streets that come this close to another one join it
const PARALLEL_DISTANCE = 7;    // and ones that run next to each other closer than this stop
const CITY_RADIUS = 49;         // Towns bigger than this are planned like a city
const LONGEST_BRIDGE = 60;
const BRIDGE_DISTANCE = 30;     // Between two bridges, everywhere along them
const LANDING = 6;              // Steps of good land that a bridge needs on the other side
const ACROSS = 34;              // How much farther out a town can grow on the other side of a bridge
const WIDTHS = [2.5, 1.9, 1.6]; // Main roads, side streets, and the rest
const LANE_WIDTHS = [1.7, 1.25, 1.1];  // In villages
const PAD_DISTANCE = 6.2;       // Nothing crosses the landing pad in the middle

// terrain: how much the streets follow the land. bends: how much they wander. spacing: between two
// side streets. stretch: how much longer than wide the town is
const LAYOUTS = {
    grid: { terrain: 0.25, bends: 0.12, wobble: 0, spacing: 11.5, stretch: 1.15 },
    round: { terrain: 0.2, bends: 0, wobble: 0.02, spacing: 12, stretch: 1, isRound: true },
    winding: { terrain: 0.85, bends: 1, wobble: 0.07, spacing: 10.5, stretch: 1.25 },
    shore: { terrain: 0.6, bends: 0.3, wobble: 0.03, spacing: 11, stretch: 1.5 },
    road: { terrain: 0.5, bends: 0.5, wobble: 0.04, spacing: 13, stretch: 1.9 },
    // For hamlets and villages: one lane that comes from somewhere and goes somewhere else, and a few
    // others that leave it at odd angles
    lane: { terrain: 0.55, bends: 1.5, wobble: 0.11, spacing: 13, stretch: 1.2, pull: 0.06, branches: 0.42, angle: 0.6 }
};
// Cities are planned, smaller towns less so
const PLANNED = { grid: 2.5, shore: 1.5, round: 1, road: 0.4, winding: 0.4 };
// How likely each layout is, if there's no water
const CHANCES = {
    [MOUNTAINS]: { winding: 7, road: 2, grid: 1 }, [PLAINS]: { grid: 4, winding: 3, round: 0.7, road: 1 },
    [DESERT]: { winding: 6, grid: 2, round: 0.7 }, [AUTUMN]: { winding: 6, road: 2, grid: 1 },
    [FROZEN]: { winding: 5, road: 4, grid: 1 }, [ISLANDS]: { winding: 6, road: 2, grid: 1 }
};

//===============================================
// Streets as lists of points
//===============================================
export function finishStreet(points, width) {
    points[0].along = 0;
    for (let i = 1; i < points.length; i++) {
        points[i].along = points[i - 1].along + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    }
    return { points, width, length: points[points.length - 1].along };
}

// Point and direction at a distance along a street
export function walkStreet(street, along, target) {
    const { points } = street;
    let i = 1;
    while (i < points.length - 1 && points[i].along < along) i++;
    const a = points[i - 1], b = points[i];
    const length = b.along - a.along || 1;
    const t = (along - a.along) / length;
    target.x = a.x + (b.x - a.x) * t;
    target.y = a.y + (b.y - a.y) * t;
    target.z = a.z + (b.z - a.z) * t;
    target.dx = (b.x - a.x) / length;
    target.dz = (b.z - a.z) / length;
    target.isBridge = a.isBridge || b.isBridge;
    target.isAcross = a.isAcross;
    return target;
}

// Things sorted by where they are, so only the ones close to a point have to be checked
export class NearbyMap {
    constructor(cellSize) {
        this.cellSize = cellSize;
        this.cells = new Map();
    }
    key(column, row) {
        return (column + 1000) * 4096 + row + 1000;
    }
    add(x, z, item) {
        const key = this.key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize));
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(item);
    }
    // Calls check for everything that's less than a cell away (and some that's farther). Stops and
    // returns true as soon as check does
    some(x, z, check) {
        const column = Math.floor(x / this.cellSize), row = Math.floor(z / this.cellSize);
        for (let i = column - 1; i <= column + 1; i++) {
            for (let j = row - 1; j <= row + 1; j++) {
                const items = this.cells.get(this.key(i, j));
                if (items && items.some(check)) return true;
            }
        }
        return false;
    }
}

//===============================================
// Growing them
//===============================================
function chooseLayout(town, harbor, random) {
    if (town.radius < 30) return LAYOUTS.lane;
    if (harbor && random() < 0.8) return LAYOUTS.shore;
    const options = Object.entries(CHANCES[town.region]).map(([name, chance]) => [name, town.radius > CITY_RADIUS ? chance * PLANNED[name] : name === 'round' ? 0 : chance]);
    let pick = random() * options.reduce((sum, [, chance]) => sum + chance, 0);
    for (const [name, chance] of options) if ((pick -= chance) <= 0) return LAYOUTS[name];
    return LAYOUTS.winding;
}

// harbor: { angle } of the closest water, or null. Has pauses (yield), so it can be spread over a few
// frames. Returns { streets, bridges, getOutside }
export function* growStreets(town, harbor, heightAt, random) {
    const layout = chooseLayout(town, harbor, random);
    const isVillage = layout === LAYOUTS.lane, widths = isVillage ? LANE_WIDTHS : WIDTHS;
    const across = Math.max(ACROSS / town.radius, 0.5);  // Compared to getOutside
    const water = WATER_LEVEL - town.height;
    const slopeAt = (x, z) => [(heightAt(x + 8, z) - heightAt(x - 8, z)) / 16, (heightAt(x, z + 8) - heightAt(x, z - 8)) / 16];

    // The main road runs along the shore, or around the hill
    let axis = random() * Math.PI;
    const [slopeX, slopeZ] = slopeAt(0, 0);
    if (harbor) axis = harbor.angle + Math.PI / 2;
    else if (Math.hypot(slopeX, slopeZ) > 0.04) axis = Math.atan2(slopeX, -slopeZ);

    // Most of a town is on one side of its square
    const isCity = town.radius > CITY_RADIUS, square = isCity ? 8 : 6.9;  // From the middle to the streets around it
    const center = { x: 0, z: 0 };
    for (let i = 0; i < 8 && !isVillage; i++) {
        const angle = random() * Math.PI * 2, distance = town.radius * (isCity ? 0.12 + random() * 0.16 : 0.28 + random() * 0.2);
        const x = Math.cos(angle) * distance, z = Math.sin(angle) * distance;
        if (heightAt(x, z) < water + 1.5 || heightAt(x * 2, z * 2) < water + 1.5) continue;
        Object.assign(center, { x, z });
        break;
    }

    // How far outside a point is: 0 = in the middle, 1 = at the edge of the town
    const cos = Math.cos(axis), sin = Math.sin(axis);
    const getOutside = (x, z) => {
        x -= center.x;
        z -= center.z;
        const along = (x * cos + z * sin) / layout.stretch, across = (z * cos - x * sin) * layout.stretch ** 0.6;
        return Math.hypot(along, across) / (town.radius * (1 + 0.28 * noise2D((town.x + x) * 0.021, (town.z + z) * 0.021)));
    };

    // The direction that fits a place. Streets go this way, or at a right angle to it, so directions
    // that are a quarter turn apart are the same. Multiplying by 4 makes them mix correctly
    const getDirection = (x, z) => {
        const planned = layout.isRound ? Math.atan2(z, x) : axis + noise2D((town.x + x) * 0.013, (town.z + z) * 0.013) * layout.bends;
        const [dx, dz] = slopeAt(x, z);
        const steepness = Math.min(Math.hypot(dx, dz) * 7, 1) * layout.terrain;
        const uphill = Math.atan2(dz, dx);
        return Math.atan2(
            Math.sin(planned * 4) * (1 - steepness) + Math.sin(uphill * 4) * steepness,
            Math.cos(planned * 4) * (1 - steepness) + Math.cos(uphill * 4) * steepness
        ) / 4;
    };

    const streets = [], bridges = [];
    const taken = new NearbyMap(8);
    const isNearBridge = (x, z, reach) => bridges.some(({ points }) => points.some(point => point.isBridge && Math.hypot(point.x - x, point.z - z) < reach));
    const findClosest = (x, z, reach) => {
        let closest = null, best = reach;
        taken.some(x, z, (point) => {
            const distance = Math.hypot(point.x - x, point.z - z);
            if (distance < best) { best = distance; closest = point; }
        });
        return closest && { point: closest, distance: best };
    };

    // Straight across the water, if there's land on the other side. Only the bigger roads get a bridge,
    // and it never crosses another one or a street
    const findBridge = (from, heading, level) => {
        if (level > 1 || bridges.length >= (isCity ? 2 : 1)) return null;
        const dx = Math.cos(heading), dz = Math.sin(heading);
        let isWet = false, wetLength = 0;
        for (let length = STEP; length <= LONGEST_BRIDGE; length += 1.5) {
            const x = from.x + dx * length, z = from.z + dz * length, y = heightAt(x, z);
            if (isNearBridge(x, z, BRIDGE_DISTANCE) || findClosest(x, z, length > STEP ? 4.5 : 2)) return null;
            if (y < water) { isWet = true; wetLength += 1.5; }
            // It has to start at the water, and end where the ground is flat enough for a street
            if (!isWet && length > 9) return null;
            if (!isWet || y < water + 1.6) continue;
            if (wetLength < length * 0.55) return null;
            if (y - from.y > length * 0.25 + 1.5) return null;
            if (from.y - y > length * 0.2) continue;
            let last = y, i = 1;
            for (; i <= LANDING; i++) {
                const next = heightAt(x + dx * STEP * i, z + dz * STEP * i);
                if (next < water + 1 || next > 12 || Math.abs(next - last) > STEP * STEEPEST * 0.95) break;
                last = next;
            }
            if (i <= LANDING) continue;
            const count = Math.max(Math.round(length / STEP), 3), points = [];
            for (let i = 1; i <= count; i++) {
                const t = i / count;
                const deck = Math.max(from.y + (y - from.y) * t, water + 1.6) + Math.sin(t * Math.PI) * Math.min(length * 0.05, 1.6);
                points.push({ x: from.x + dx * length * t, y: i === count ? y : deck, z: from.z + dz * length * t, isBridge: i < count });
            }
            return points;
        }
        return null;
    };

    const seeds = [];
    const addSeed = (x, z, heading, level, order = getOutside(x, z), extra = 0) => seeds.push({ x, z, heading, level, extra, order: order - extra * 1.4 + level * 0.06 + random() * 0.12 });
    if (isVillage) {
        // The lane passes by the pad, on the side where the ground is better
        const side = [1, -1].map((side) => {
            const x = -sin * 10 * side, z = cos * 10 * side, height = heightAt(x, z);
            return { x, z, score: (height < water + 1.5 ? 100 : Math.abs(height)) + random() * 2 };
        }).sort((a, b) => a.score - b.score)[0];
        const turn = (random() - 0.5) * 0.7;
        for (const heading of [axis + turn, axis + turn + Math.PI]) addSeed(side.x, side.z, heading, 0, -1);
    } else {
        // The main roads run along the sides of the square and go on in both directions. Smaller towns
        // only have some of them, and not quite at right angles
        const skipped = isCity ? -1 : Math.floor(random() * 4);
        for (let side = 0; side < 4; side++) {
            if (side === skipped || !isCity && side === (skipped + 1) % 4 && random() < 0.6) continue;
            const out = (harbor ? harbor.angle : axis) + side * Math.PI / 2;
            const heading = out + Math.PI / 2 + (random() - 0.5) * (isCity ? 0.12 : 0.5);
            const x = Math.cos(out) * square, z = Math.sin(out) * square;
            addSeed(x, z, heading, 0, -1);
            addSeed(x, z, heading + Math.PI, 0, -1);
        }
    }

    let lengthLeft = isVillage ? town.radius * (town.sizeName === 'hamlet' ? 0.7 : 2.6) : Math.PI * town.radius ** 2 / layout.spacing * 0.85;
    while (seeds.length && lengthLeft > 0) {
        // The closest to the middle goes first, so towns grow evenly
        let next = 0;
        for (let i = 1; i < seeds.length; i++) if (seeds[i].order < seeds[next].order) next = i;
        const [{ x, z, heading: startHeading, level, extra }] = seeds.splice(next, 1);
        let heading = startHeading;
        if (level > 0 && findClosest(x + Math.cos(heading) * 5.5, z + Math.sin(heading) * 5.5, 4.2)) continue;

        const first = { x, y: heightAt(x, z), z };
        if (first.y < water + 0.9) continue;
        const points = [first];
        let parallel = 0;
        // Roads reach out into the land, some of them farther than others
        let limit = (level > 0 ? 0.68 + random() * 0.45 : isVillage ? 2.1 : 1.05 + random() ** 2 * 0.75) + extra;
        while (points.length < 90) {
            const from = points[points.length - 1];
            if (points.length > 1 || level > 0) {
                const difference = getDirection(from.x, from.z) - heading;
                const turn = difference - Math.round(difference / (Math.PI / 2)) * Math.PI / 2;
                heading += THREE.MathUtils.clamp(turn, -(layout.pull ?? 0.2), layout.pull ?? 0.2) + (random() - 0.5) * 2 * layout.wobble;
            }
            const to = { x: from.x + Math.cos(heading) * STEP, y: 0, z: from.z + Math.sin(heading) * STEP };
            to.y = heightAt(to.x, to.z);
            if (getOutside(to.x, to.z) > limit || Math.hypot(to.x, to.z) < PAD_DISTANCE) break;

            // Down to the water: cross it, and go on on the other side
            if (to.y < water + 0.9 || from.y - to.y > STEP * STEEPEST) {
                const bridge = findBridge(from, heading, level);
                if (!bridge) break;
                points.push(...bridge);
                const end = bridge[bridge.length - 1];
                limit = Math.max(limit, getOutside(end.x, end.z) + across * 0.8);
                for (const point of bridge) point.isAcross = true;
                bridges.push({ middle: bridge[bridge.length >> 1], points: [from, ...bridge], width: widths[Math.min(level, 2)] });
                continue;
            }
            if (Math.abs(to.y - from.y) > STEP * STEEPEST || Math.abs(to.y) > 13 || isNearBridge(to.x, to.z, 4.5)) break;

            if (points.length > 2) {
                const other = findClosest(to.x, to.z, PARALLEL_DISTANCE);
                if (other && other.distance < CONNECT_DISTANCE) {
                    points.push({ x: other.point.x, y: other.point.y, z: other.point.z });
                    break;
                }
                parallel = other ? parallel + 1 : 0;
                if (parallel > 2) {
                    points.length -= 2;
                    break;
                }
            }
            to.isAcross = from.isAcross;
            points.push(to);
        }
        if (points.length < 3) continue;

        const street = finishStreet(points, widths[Math.min(level, 2)]);
        const middle = points[points.length >> 1];
        street.level = level;
        street.isDirt = isVillage || level > 0 && getOutside(middle.x, middle.z) > (isCity ? 1.05 : 0.8);
        streets.push(street);
        for (const point of points) if (!point.isBridge) taken.add(point.x, point.z, point);
        const inside = points.filter(point => getOutside(point.x, point.z) < 0.95).length * STEP;
        if (!isVillage || level > 0) lengthLeft -= extra > 0 ? street.length * 0.4 : inside;

        // Side streets on both sides
        const spot = {};
        for (const side of [-1, 1]) {
            let along = layout.spacing * (0.55 + random() * 0.5);
            while (along < street.length - 2) {
                walkStreet(street, along, spot);
                const isAcross = extra > 0 || spot.isAcross;
                // Fewer side streets toward the edge, and more in some places than in others
                const outside = getOutside(spot.x, spot.z) - (isAcross ? across : 0) + noise2D((town.x + spot.x) * 0.03, (town.z + spot.z) * 0.03 + 90) * 0.25;
                const chance = (layout.branches ?? 1) * (1 - THREE.MathUtils.smoothstep(outside, 0.65, 1.35));
                const heading = Math.atan2(spot.dz, spot.dx) + side * Math.PI / 2 + (random() - 0.5) * 2 * (layout.angle ?? 0);
                if (!spot.isBridge && random() < chance) addSeed(spot.x, spot.z, heading, level + 1, undefined, isAcross ? across : 0);
                along += layout.spacing * (0.85 + random() * 0.4);
            }
        }
        if (streets.length % 4 === 0) yield;
    }
    return { streets, bridges, isNearBridge, getOutside, axis: harbor ? harbor.angle : axis, square };
}
