import { playSound } from './sound.js';
import { weather } from './weather.js';
import { findSight } from './towns.js';
import { setText } from './hud.js';

// An album of stamps to collect. They are saved in the browser, so they stay after a crash and also when
// the page is closed. Their pictures are in stampPictures.js

//===============================================
// The stamps
//===============================================
const PAGES = [
    ['Places', [
        ['mountains', 'Thin Air', 'Finish a job in the mountains'],
        ['plains', 'Wide Open', 'Finish a job in the plains'],
        ['desert', 'Sand Mail', 'Finish a job in the desert'],
        ['autumn', 'Falling Leaves', 'Finish a job in the autumn woods'],
        ['frozen', 'Cold Fingers', 'Finish a job in the frozen land'],
        ['islands', 'Sea Breeze', 'Finish a job on the islands']
    ]],
    ['Jobs', [
        ['express', 'On the Dot', 'Get the whole bonus of an express job'],
        ['fragile', 'Not a Scratch', 'Keep something fragile in one piece'],
        ['mail', 'Every Doorstep', 'Finish a mail run'],
        ['boat', 'Safe at Sea', 'Rescue a boat'],
        ['camp', 'Warm Soup', 'Rescue a mountain camp'],
        ['haul', 'Around the World', 'Finish ten jobs in one flight']
    ]],
    ['Moments', [
        ['night', 'Night Owl', 'Land a bullseye at night'],
        ['storm', 'Storm Pilot', 'Finish a job in a wild storm'],
        ['lighthouse', 'Guiding Light', 'Fly past a lighthouse'],
        ['balloon', 'Up and Away', 'Fly close to a balloon'],
        ['bridge', 'Low Flyer', 'Fly under a bridge'],
        ['aurora', 'Northern Lights', 'Find the lights in a frozen night']
    ]]
];
const STAMPS = PAGES.flatMap(([, stamps]) => stamps.map(([id, title, hint]) => ({ id, title, hint })));
const SAVE_KEY = 'planeGameStamps';
const CARD_SECONDS = 5;

//===============================================
// State
//===============================================
let earned = load();
let newOnes = 0;            // In this flight
let pictures = {};          // id -> canvas
const waiting = [];         // Stamps that still have to be shown
let cardTime = 0;

const album = document.getElementById('album'), card = document.getElementById('stampCard');

function load() {
    try {
        const saved = JSON.parse(localStorage.getItem(SAVE_KEY)) || [];
        return new Set(STAMPS.map(({ id }) => id).filter(id => saved.includes(id)));
    } catch {
        return new Set();
    }
}

const has = id => earned.has(id);

// Does nothing if it's already in the album
export function earnStamp(id) {
    if (has(id)) return;
    earned.add(id);
    newOnes++;
    localStorage.setItem(SAVE_KEY, JSON.stringify([...earned]));
    waiting.push(STAMPS.find(stamp => stamp.id === id));
    showCount();
}

export const countNewStamps = () => newOnes;
export function forgetNewStamps() {
    newOnes = 0;
}

// Take all of them out of the album
export function clearStamps() {
    earned = new Set();
    newOnes = 0;
    waiting.length = 0;
    localStorage.removeItem(SAVE_KEY);
    showCount();
}

export function setStampPictures(canvases) {
    pictures = canvases;
    showCount();
}

function showCount() {
    for (const element of document.querySelectorAll('.stampCount')) setText(element, `${earned.size} / ${STAMPS.length}`);
}

//===============================================
// The album
//===============================================
export const isAlbumOpen = () => album.classList.contains('visible');

export function showAlbum(isVisible) {
    if (isVisible) fillAlbum();
    album.classList.toggle('visible', isVisible);
}

const create = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

function copyPicture(id) {
    const picture = pictures[id], copy = document.createElement('canvas');
    if (!picture) return copy;
    Object.assign(copy, { width: picture.width, height: picture.height });
    copy.getContext('2d').drawImage(picture, 0, 0);
    return copy;
}

function fillAlbum() {
    const pages = PAGES.map(([title, stamps]) => {
        const row = create('div', 'stamps');
        for (const [id, name, hint] of stamps) {
            const place = create('figure', has(id) ? 'earned' : ''), slot = create('div', 'slot');
            if (has(id)) slot.append(copyPicture(id));
            place.append(slot, create('figcaption', '', name), create('small', '', hint));
            row.append(place);
        }
        const page = create('section', '');
        page.append(create('h3', '', title), row);
        return page;
    });
    album.querySelector('#albumPages').replaceChildren(...pages);
}

//===============================================
// Every frame
//===============================================
export function updateStamps(noiseOffset, night, deltaTime, isFlying) {
    // Things to find on the way
    if (isFlying) {
        if (!has('bridge') || !has('balloon') || !has('lighthouse')) {
            const sight = findSight(noiseOffset.x, noiseOffset.y, noiseOffset.z);
            if (sight) earnStamp(sight);
        }
        if (night > 0.7 && weather.aurora > 0.55) earnStamp('aurora');
    }

    // New stamps come up one after the other
    cardTime -= deltaTime;
    if (cardTime < 0.6) card.classList.remove('visible');
    if (cardTime > 0 || !waiting.length) return;
    const { id, title } = waiting.shift();
    card.querySelector('.slot').replaceChildren(copyPicture(id));
    setText(card.querySelector('b'), title);
    setText(card.querySelector('small'), earned.size === STAMPS.length && !waiting.length ? 'The album is full!' : 'New stamp');
    card.classList.add('visible');
    cardTime = CARD_SECONDS;
    playSound('stamp');
}
