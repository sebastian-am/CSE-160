//===============================================
// Text on the screen
//===============================================
const toast = document.getElementById('toast');
let toastTimer = 0;

// A short message in the middle that goes away by itself
export function showToast(text, seconds = 2.6) {
    toast.textContent = text;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), seconds * 1000);
}

// Only touches the page if something is different, since these are called in every frame
export function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

// The compass or the map of a look that draws its own, over the world. Only that look shows it, see asg5.html
export function createInstrument(look) {
    const canvas = document.createElement('canvas');
    canvas.className = `instrument ${look}`;
    document.body.append(canvas);
    return canvas;
}

// x and y: of the middle. Everything is in pixels of the page, also for drawing
export function placeInstrument(canvas, x, y, width, height, isVisible) {
    const sharpness = window.devicePixelRatio;
    canvas.width = Math.round(width * sharpness);
    canvas.height = Math.round(height * sharpness);
    Object.assign(canvas.style, { width: `${width}px`, height: `${height}px`, left: `${Math.round(x - width / 2)}px`, top: `${Math.round(y - height / 2)}px`, display: isVisible ? '' : 'none' });
    canvas.getContext('2d').scale(sharpness, sharpness);
}

export function setStyle(element, name, value) {
    if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
}
