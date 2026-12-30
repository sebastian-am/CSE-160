import { ascii } from './ascii.js';
import { dithered } from './dithered.js';
import { topographic } from './topographic.js';
import { watercolor } from './watercolor.js';
import { setStyle } from './hud.js';
import { placeLetters } from './nameTag.js';

// How the world is drawn. The pixel look is the one from the start, made by the passes in asg5.js. The others have
// { sharpness, mostPixels, setDetail(pixelSize), start(), draw(renderer, scene, camera, place, haze), prepare(renderer),
//   instruments: the compass and the map, see dashboard.js, getPageColors(): for the styles in asg5.html }
const LOOKS = { pixels: null, ascii, dithered, topographic, watercolor };
export const LOOK_NAMES = Object.keys(LOOKS);
export const LOOK_LABELS = { pixels: 'Pixels', ascii: 'ASCII', dithered: 'Dithered', topographic: 'Topographic', watercolor: 'Watercolor' };

let current = 'pixels';
export const getLook = () => current;
export const getInstruments = () => LOOKS[current]?.instruments ?? {};
export const ALL_INSTRUMENTS = Object.values(LOOKS).map(look => look?.instruments ?? {});
export const getNextLook = () => LOOK_NAMES[(LOOK_NAMES.indexOf(current) + 1) % LOOK_NAMES.length];

export function setLook(name) {
    current = name;
    LOOKS[name]?.start?.();
    document.body.dataset.look = name;  // The text on the screen changes too, see asg5.html
}

// The pixel look is as sharp as its pixels, but letters and thin lines need every pixel the screen has
// (mostPixels: a big window would be too much work with all of them)
export function getSharpness() {
    const { sharpness = 1, mostPixels = Infinity } = LOOKS[current] ?? {};
    return Math.min(window.devicePixelRatio, sharpness, Math.max(Math.sqrt(mostPixels / (window.innerWidth * window.innerHeight)), 1));
}

export function setLookDetail(pixelSize) {
    for (const look of Object.values(LOOKS)) look?.setDetail(pixelSize);
}

// place: of the plane in the world. haze: how thick the fog is. Returns false for the pixel look
export function drawLook(renderer, scene, camera, place, haze) {
    if (!LOOKS[current]) return false;
    placeLetters(null);  // The dithered one changes this
    LOOKS[current].draw(renderer, scene, camera, place, haze);
    for (const [name, color] of Object.entries(LOOKS[current].getPageColors?.() ?? {})) setStyle(document.body, name, color);
    return true;
}

export function prepareLooks(renderer) {
    for (const look of Object.values(LOOKS)) look?.prepare(renderer);
}
