import * as THREE from 'three';
import { noise2D, WATER_LEVEL } from './regions.js';
import { NearbyMap, finishStreet } from './streets.js';

// Hamlets and villages aren't planned. A lane was there first, and people settle along it one after
// the other: close to a road and to their neighbors, but not too close. Everyone who doesn't live
// right at the lane walks to it the easiest way, which leaves a dirt path. Later houses are built
// along those paths too. The idea is from "Procedural Generation of Villages on Arbitrary Terrains"
// by Emilien, Bernhardt, Peytavie, Cani, and Galin. The edges of towns and cities grow the same way.
// All positions are compared to the middle

//===============================================
// Configuration
//===============================================
const PATH_WIDTH = 0.8;
const CELL = 1.4;                    // Paths are searched on a grid with this distance
const LONGEST_SEARCH = 900;          // Points that are tried before giving up on a path
const CHOICES = 12;                  // Places that are compared for each house

// [too close, best, too far]
const TO_ROAD = [2.3, 3.6, 13];
const TO_NEIGHBOR = { hamlet: [3.2, 7, 24], village: [2.7, 4.6, 17], suburb: [2.7, 5.5, 24] };
// How far outside of the town houses are built, from and to
const AREA = { hamlet: [0, 1.9], village: [0, 1.9], suburb: [0.72, 1.75] };

const { smoothstep, lerp } = THREE.MathUtils;

// 1 at the best distance, less on both sides, and -1 where it's not allowed
function rate(distance, [closest, best, farthest]) {
    if (distance < closest || distance > farthest) return -1;
    return distance < best ? smoothstep(distance, closest, best) : 1 - smoothstep(distance, best, farthest);
}

//===============================================
// Finding the easiest way
//===============================================
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];

// From a point to the first place where isGoal(x, z) is true. getCost(x, z) is how hard it is to walk
// there (Infinity = impossible). Returns a list of points, or null. Takes a while, so it has pauses
function* findPath(start, heightAt, getCost, isGoal) {
    const nodes = new Map(), open = [];
    const key = (i, j) => (i + 500) * 1001 + j + 500;
    const first = { i: 0, j: 0, x: start.x, z: start.z, y: heightAt(start.x, start.z), cost: 0, from: null };
    nodes.set(key(0, 0), first);
    open.push(first);
    for (let tries = 0; open.length && tries < LONGEST_SEARCH; tries++) {
        if (tries % 30 === 29) yield;
        let best = 0;
        for (let i = 1; i < open.length; i++) if (open[i].cost < open[best].cost) best = i;
        const node = open[best];
        open[best] = open[open.length - 1];
        open.pop();
        if (node.isDone) continue;
        node.isDone = true;

        if (isGoal(node.x, node.z)) {
            const points = [];
            for (let step = node; step; step = step.from) points.unshift({ x: step.x, z: step.z });
            return points;
        }
        for (const [di, dj] of STEPS) {
            const i = node.i + di, j = node.j + dj, k = key(i, j);
            let next = nodes.get(k);
            if (next?.isDone) continue;
            if (!next) {
                const x = start.x + i * CELL, z = start.z + j * CELL;
                next = { i, j, x, z, y: heightAt(x, z), cost: Infinity, from: null };
                next.hard = getCost(x, z, next.y);
                nodes.set(k, next);
            }
            if (next.hard === Infinity) continue;
            const length = Math.hypot(di, dj) * CELL, slope = Math.abs(next.y - node.y) / length;
            const cost = node.cost + length * next.hard * (1 + slope * slope * 22);
            if (cost >= next.cost) continue;
            next.cost = cost;
            next.from = node;
            open.push(next);
        }
    }
    return null;
}

// Cuts the corners off
function smoothPath(points, heightAt) {
    for (let round = 0; round < 2; round++) {
        const smooth = [points[0]];
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i];
            if (i > 1) smooth.push({ x: lerp(a.x, b.x, 0.25), z: lerp(a.z, b.z, 0.25) });
            if (i < points.length - 1) smooth.push({ x: lerp(a.x, b.x, 0.75), z: lerp(a.z, b.z, 0.75) });
        }
        smooth.push(points[points.length - 1]);
        points = smooth;
    }
    return points.map(({ x, z }) => ({ x, y: heightAt(x, z), z }));
}

//===============================================
// Settling
//===============================================
// place(kind, x, z, angle, options) puts a building there and returns if there was room.
// addStreet(street) adds a path. getCrowd(x, z) is how much town is around a point. padRadius: the landing pad in the middle stays free
export function* settle(town, { streets, buildings, nearby, getOutside, isNearBridge }, { getCrowd, heightAt, place, addStreet, random, style, padRadius }) {
    const water = WATER_LEVEL - town.height;
    const choose = list => list[Math.floor(random() * list.length)];
    const type = town.sizeName in AREA ? town.sizeName : 'suburb', isHamlet = type === 'hamlet';
    const toNeighbor = TO_NEIGHBOR[type], [nearest, farthest] = AREA[type];

    // The edges of a town are also where its streets end early
    const isArea = (x, z, outside) => outside < farthest && (outside > nearest || getCrowd(x, z) < 0.45);

    // Points along all roads and paths, close to each other
    const roads = new NearbyMap(TO_ROAD[2]), roadsHere = new NearbyMap(2), roadPoints = [];
    const addRoad = (street) => {
        for (let i = 1; i < street.points.length; i++) {
            const a = street.points[i - 1], b = street.points[i];
            if (a.isBridge || b.isBridge) continue;
            const count = Math.max(Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.2), 1);
            for (let j = 0; j < count; j++) {
                const point = { x: lerp(a.x, b.x, j / count), z: lerp(a.z, b.z, j / count), street };
                roads.add(point.x, point.z, point);
                roadsHere.add(point.x, point.z, point);
                if (isArea(point.x, point.z, getOutside(point.x, point.z))) roadPoints.push(point);
            }
        }
    };
    for (const [i, street] of streets.entries()) {
        addRoad(street);
        if (i % 20 === 19) yield;
    }
    if (!roadPoints.length) return;

    const findRoad = (x, z, isAllowed = () => true) => {
        let closest = null, distance = Infinity;
        roads.some(x, z, (point) => {
            const d = Math.hypot(point.x - x, point.z - z) - point.street.width / 2;
            if (d < distance && isAllowed(point)) { distance = d; closest = point; }
        });
        return closest && { point: closest, distance };
    };

    const getCost = (x, z, y) => {
        if (y < water + 0.7 || isNearBridge(x, z, 3.5) || nearby.some(x, z, other => Math.hypot(other.x - x, other.z - z) < other.radius * 0.95 + 0.4)) return Infinity;
        // Not over the pad, and never quite straight
        if (Math.hypot(x, z) < padRadius) return Infinity;
        return 1 + 0.9 * noise2D((town.x + x) * 0.11, (town.z + z) * 0.11);
    };
    const addPath = function* (start, isAllowed = () => true) {
        const isGoal = (x, z) => roadsHere.some(x, z, point => Math.hypot(point.x - x, point.z - z) < point.street.width / 2 + 0.6 && isAllowed(point));
        const points = yield* findPath(start, heightAt, getCost, isGoal);
        if (!points || points.length < 2) return false;
        const end = findRoad(points[points.length - 1].x, points[points.length - 1].z, isAllowed).point;
        const path = finishStreet(smoothPath([...points, { x: end.x, z: end.z }], heightAt), PATH_WIDTH);
        if (path.length > 45) return false;
        path.isDirt = path.isPath = true;
        addStreet(path);
        addRoad(path);
        return true;
    };

    // The landing pad of a village gets a path too
    const lane = findRoad(0, 0);
    if (lane && type !== 'suburb') {
        const angle = Math.atan2(lane.point.z, lane.point.x) + (random() - 0.5) * 0.8;
        yield* addPath({ x: Math.cos(angle) * (padRadius + 0.1), z: Math.sin(angle) * (padRadius + 0.1) });
    }
    yield;

    const count = isHamlet ? 5 + Math.floor(random() * 8) : type === 'village' ? Math.round(town.radius ** 2 * (0.036 + random() * 0.014)) : Math.round(town.radius * (1.2 + random() * 0.4));
    const settled = type === 'suburb' ? [] : buildings;  // The houses that new ones are built close to
    for (let i = 0, built = 0; i < count * 3 && built < count; i++) {
        yield;
        // Compare a few places close to a road or to a house
        let best = null;
        for (let j = 0; j < CHOICES; j++) {
            const anchor = settled.length > 2 && random() < 0.35 ? choose(settled) : choose(roadPoints);
            const angle = random() * Math.PI * 2, away = 2.5 + random() ** 1.6 * 11;
            const x = anchor.x + Math.cos(angle) * away, z = anchor.z + Math.sin(angle) * away;
            const outside = getOutside(x, z), road = findRoad(x, z);
            if (!road || !isArea(x, z, outside)) continue;

            const access = rate(road.distance, TO_ROAD);
            if (access < 0) continue;
            let neighbor = Infinity;
            for (const other of buildings) neighbor = Math.min(neighbor, Math.hypot(other.x - x, other.z - z) - other.radius);
            // Some sides are more popular than others
            const popular = noise2D((town.x + x) * 0.02, (town.z + z) * 0.02 + 40) * 0.7;
            const company = neighbor === Infinity ? 0 : neighbor > toNeighbor[2] ? -0.3 : rate(neighbor, toNeighbor);
            if (company === -1) continue;
            const slope = Math.hypot(heightAt(x + 2, z) - heightAt(x - 2, z), heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
            const interest = access + company * 0.9 + popular - slope * 2.2 - outside * 0.9 + random() * 0.9;
            if (slope < 0.5 && (!best || interest > best.interest)) best = { x, z, road, interest };
        }
        if (!best) continue;

        // It looks at the road, more or less
        const { x, z, road } = best;
        const angle = Math.atan2(road.point.x - x, road.point.z - z) + (random() - 0.5) * (isHamlet ? 0.9 : 0.6);
        const kind = style.houses[random() < (isHamlet ? 0.88 : 0.72) ? 0 : 1];
        const size = 0.95 + random() * 0.35, color = choose(style.walls);
        if (!place(kind, x, z, angle, { scale: [size, 0.9 + random() * 0.2, size * (0.95 + random() * 0.3)], color })) continue;
        built++;
        if (settled !== buildings) settled.push(buildings[buildings.length - 1]);

        const front = [Math.sin(angle), Math.cos(angle)], door = { x: x + front[0] * 2.1, z: z + front[1] * 2.1 };
        if (road.distance > TO_ROAD[1] + 0.6) yield* addPath(door);
        // A shed in the yard
        if (random() < 0.4) {
            const side = random() < 0.5 ? 1 : -1, back = 1.5 + random() * 2, sideways = side * (2.2 + random() * 1.4);
            place(style.houses[0], x - front[0] * back + front[1] * sideways, z - front[1] * back - front[0] * sideways, angle + Math.PI / 2 * side, { scale: [0.55, 0.52, 0.62], color: style.shed });
        }
    }

    // Shortcuts between paths and roads
    for (let i = 0; i < (isHamlet ? 1 : type === 'village' ? 4 : 8); i++) {
        const { x, z, street } = choose(roadPoints);
        if (getOutside(x, z) > nearest + 1.1) continue;
        yield* addPath({ x, z }, point => point.street !== street && Math.hypot(point.x - x, point.z - z) > 6);
    }
    yield;
}
