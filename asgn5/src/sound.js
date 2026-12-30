//===============================================
// Sound, made from scratch by the browser, so there are no files to load. Off until M is pressed
//===============================================
const VOLUME = 0.35;

let context = null, master = null, engine = null;
let isOn = false;

function createNoise(audio) {
    const buffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
}

function createEngine(audio, output) {
    // Two slightly different tones make the hum of the propeller, filtered noise makes the wind
    const hum = audio.createGain(), filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    hum.gain.value = 0.16;
    filter.connect(hum).connect(output);
    const tones = [1, 1.507].map((ratio) => {
        const tone = audio.createOscillator();
        tone.type = 'sawtooth';
        tone.frequency.value = 62 * ratio;
        tone.connect(filter);
        tone.start();
        return { tone, ratio };
    });

    const wind = audio.createBufferSource(), windFilter = audio.createBiquadFilter(), windVolume = audio.createGain();
    wind.buffer = createNoise(audio);
    wind.loop = true;
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 500;
    windFilter.Q.value = 0.6;
    windVolume.gain.value = 0.05;
    wind.connect(windFilter).connect(windVolume).connect(output);
    wind.start();

    const rain = audio.createBufferSource(), rainFilter = audio.createBiquadFilter(), rainVolume = audio.createGain();
    rain.buffer = wind.buffer;
    rain.loop = true;
    rain.playbackRate.value = 1.3;
    rainFilter.type = 'highpass';
    rainFilter.frequency.value = 1600;
    rainVolume.gain.value = 0;
    rain.connect(rainFilter).connect(rainVolume).connect(output);
    rain.start();
    return { tones, hum, filter, windFilter, windVolume, rainVolume, noise: wind.buffer };
}

export function toggleSound() {
    if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = 0;
        master.connect(context.destination);
        engine = createEngine(context, master);
    }
    context.resume();
    isOn = !isOn;
    master.gain.setTargetAtTime(isOn ? VOLUME : 0, context.currentTime, 0.1);
    return isOn;
}

// speed: 1 = normal. Diving and boosting raise it
export function updateSound(speed, isFlying, weather) {
    if (!context || !isOn) return;
    const now = context.currentTime;
    for (const { tone, ratio } of engine.tones) tone.frequency.setTargetAtTime((44 + 20 * speed) * ratio, now, 0.15);
    engine.filter.frequency.setTargetAtTime(220 + 130 * speed, now, 0.15);
    engine.hum.gain.setTargetAtTime(isFlying ? 0.16 : 0, now, 0.05);
    engine.windFilter.frequency.setTargetAtTime(300 + 280 * speed, now, 0.2);
    engine.windVolume.gain.setTargetAtTime((isFlying ? 0.02 + 0.045 * speed : 0.02) + weather.wind * 0.07, now, 0.2);
    engine.rainVolume.gain.setTargetAtTime(speed > 0 ? weather.rain * 0.16 : 0, now, 0.3);
}

function playNote(frequency, start, length, volume, type = 'triangle') {
    const tone = context.createOscillator(), gain = context.createGain();
    tone.type = type;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + length);
    tone.connect(gain).connect(master);
    tone.start(start);
    tone.stop(start + length);
}

function playNoise(length, volume, from, to) {
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    const now = context.currentTime;
    source.buffer = engine.noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(to, now + length);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + length);
    source.connect(filter).connect(gain).connect(master);
    source.start(now);
    source.stop(now + length);
}

export function playSound(name, volume = 1) {
    if (!context || !isOn) return;
    const now = context.currentTime;
    if (name === 'drop') playNoise(0.45, 0.35, 2200, 300);
    if (name === 'good') [523, 659].forEach((note, i) => playNote(note, now + i * 0.11, 0.4, 0.3));
    if (name === 'great') [523, 659, 784, 1047].forEach((note, i) => playNote(note, now + i * 0.09, 0.5, 0.3));
    if (name === 'stamp') {
        playNoise(0.12, 0.8, 900, 120);
        [784, 988, 1319].forEach((note, i) => playNote(note, now + 0.12 + i * 0.1, 0.6, 0.22));
    }
    if (name === 'miss') [294, 220].forEach((note, i) => playNote(note, now + i * 0.16, 0.35, 0.25));
    if (name === 'splash') {
        playNoise(1.5, 1.2, 4200, 180);
        playNoise(0.5, 0.9, 500, 60);
    }
    if (name === 'thunder') {
        playNoise(3.4, 1.5 * volume, 420, 40);
        playNote(38, now, 1.8, 0.7 * volume, 'sine');
    }
    if (name === 'crash') {
        playNoise(1.6, 1.4, 1800, 60);
        playNote(48, now, 0.9, 0.9, 'sine');
    }
}
