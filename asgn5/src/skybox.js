import * as THREE from 'three';

// The sky is a big dome drawn by a shader, so its colors can follow the time of day. The clouds
// on it come from the photo in skybox.jpg, saved as a mask: red = how thick, green = how bright
const RADIUS = 900;          // Behind the farthest terrain, in front of the camera's far limit
const CLOUD_DRIFT = 0.0006;  // Turns per second

const uniforms = {
    zenith: { value: new THREE.Color() },
    middle: { value: new THREE.Color() },
    haze: { value: new THREE.Color() },
    glow: { value: new THREE.Color() },
    sunColor: { value: new THREE.Color() },
    cloudLit: { value: new THREE.Color() },
    cloudShade: { value: new THREE.Color() },
    sunDirection: { value: new THREE.Vector3(0, 1, 0) },
    night: { value: 0 },
    overcast: { value: 0 },
    rainbow: { value: 0 },
    aurora: { value: 0 },
    time: { value: 0 },
    drift: { value: 0 },
    clouds: { value: null }
};

let dome = null;

const vertexShader = /* glsl */`
    varying vec3 direction;
    void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const fragmentShader = /* glsl */`
    uniform vec3 zenith, middle, haze, glow, sunColor, cloudLit, cloudShade, sunDirection;
    uniform float night, drift, overcast, rainbow, aurora, time;
    uniform sampler2D clouds;
    varying vec3 direction;

    float hash(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.x + p.y) * p.z);
    }

    // One round star somewhere in some of the cells
    float stars(vec3 d) {
        vec3 p = d * 60.0;
        vec3 cell = floor(p);
        float chance = hash(cell);
        if (chance < 0.965) return 0.0;
        vec3 center = cell + 0.3 + 0.4 * vec3(hash(cell + 7.0), hash(cell + 13.0), hash(cell + 29.0));
        float size = 0.13 + 0.17 * hash(cell + 3.0);
        return step(length(p - center), size) * (0.45 + 0.55 * hash(cell + 5.0));
    }

    // Six bands of color, opposite the sun and higher than in reality, so it's in view all day
    vec3 drawRainbow(vec3 d) {
        vec3 center = normalize(vec3(-sunDirection.x, -0.22 * length(sunDirection.xz) - 0.02, -sunDirection.z));
        float band = (0.735 - acos(clamp(dot(d, center), -1.0, 1.0))) / 0.0125;
        if (band < 0.0 || band >= 6.0) return vec3(0.0);
        if (band < 1.0) return vec3(1.0, 0.18, 0.15);
        if (band < 2.0) return vec3(1.0, 0.5, 0.1);
        if (band < 3.0) return vec3(0.95, 0.85, 0.15);
        if (band < 4.0) return vec3(0.2, 0.8, 0.25);
        if (band < 5.0) return vec3(0.15, 0.45, 1.0);
        return vec3(0.5, 0.2, 0.85);
    }

    // Curtains of light that wave slowly
    vec3 drawAurora(vec3 d) {
        vec2 p = d.xz / (d.y + 0.35) * 1.6;
        vec3 light = vec3(0.0);
        for (int i = 0; i < 3; i++) {
            float n = float(i);
            float wave = sin(p.x * (1.3 + n * 0.4) + sin(p.y * 1.7 + time * 0.11 + n * 2.0) * 1.4 + time * (0.05 + n * 0.02) + n * 2.4);
            float curtain = pow(1.0 - abs(wave), 5.0) * (0.65 + 0.35 * sin(p.y * 9.0 + p.x * 5.0 + time * 0.5));
            light += curtain * mix(vec3(0.1, 0.95, 0.5), vec3(0.45, 0.25, 0.95), clamp(d.y * 1.5 + n * 0.12 - 0.1, 0.0, 1.0));
        }
        return light * smoothstep(0.06, 0.25, d.y) * (1.0 - smoothstep(0.6, 0.95, d.y));
    }

    void main() {
        vec3 d = normalize(direction);
        float height = max(d.y, 0.0);
        vec3 color = mix(haze, middle, smoothstep(0.05, 0.42, height));
        color = mix(color, zenith, smoothstep(0.35, 0.97, height));

        // The horizon itself keeps the color of the haze, so far mountains still melt into it
        float aboveHaze = smoothstep(0.015, 0.14, d.y);
        float towardSun = max(dot(d, sunDirection), 0.0);
        color += glow * (pow(towardSun, 5.0) * 0.55 + pow(towardSun, 40.0) * 0.6) * smoothstep(0.0, 0.1, d.y);

        vec3 behindClouds = vec3(0.0);
        behindClouds += vec3(0.85, 0.9, 1.0) * stars(d) * night;
        behindClouds += sunColor * (step(0.9992, dot(d, sunDirection)) * 3.0 + pow(towardSun, 900.0) * 0.8);

        // Moon opposite the sun, with a bite out of it
        vec3 moon = -sunDirection;
        vec3 bite = normalize(moon + vec3(0.018, 0.014, 0.0));
        float disc = step(0.9994, dot(d, moon)) * (1.0 - 0.93 * step(0.9994, dot(d, bite)));
        behindClouds += vec3(1.0, 0.96, 0.85) * disc * (0.25 + 0.75 * night);
        color += (behindClouds * (1.0 - overcast) + drawAurora(d) * aurora * 0.75) * aboveHaze;
        color += drawRainbow(d) * rainbow * 0.4 * smoothstep(0.0, 0.05, d.y);
        color = mix(color, mix(cloudShade, middle, 0.6), overcast * aboveHaze * 0.9);

        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 + drift, asin(clamp(d.y, 0.0, 1.0)) / 1.5707963);
        vec2 cloud = texture2D(clouds, uv).rg;
        color = mix(color, mix(cloudShade, cloudLit, cloud.g) + glow * pow(towardSun, 8.0) * 0.35, cloud.r);

        gl_FragColor = vec4(color, 1.0);
    }
`;

// Resolves once the clouds are loaded, or if they fail to (the sky works without them)
export function createSkybox(scene) {
    uniforms.clouds.value = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    uniforms.clouds.value.needsUpdate = true;

    dome = new THREE.Mesh(
        new THREE.SphereGeometry(RADIUS, 48, 24),
        new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.BackSide, depthWrite: false, fog: false })
    );
    dome.name = 'sky';
    dome.renderOrder = -1000;
    dome.frustumCulled = false;
    scene.add(dome);

    return new Promise((resolve) => {
        // ImageBitmapLoader decodes the image in the background. A regular TextureLoader decodes
        // it during a frame, which froze the game right as it started
        const loader = new THREE.ImageBitmapLoader();
        loader.setOptions({ imageOrientation: 'flipY' });
        loader.load(
            '../textures/skybox/clouds.jpg',
            (image) => {
                const texture = new THREE.Texture(image);
                texture.flipY = false;  // Already flipped by the loader
                texture.wrapS = THREE.RepeatWrapping;
                texture.generateMipmaps = false;
                texture.minFilter = THREE.LinearFilter;
                texture.needsUpdate = true;
                uniforms.clouds.value = texture;
                resolve();
            },
            undefined,
            (error) => {
                console.error('Error loading the clouds of the sky:', error);
                resolve();
            }
        );
    });
}

// Color the sky for the current time of day (colors from daylight.js)
export function updateSkybox(camera, colors, sunDirection, night, weather, deltaTime) {
    if (!dome) return;
    dome.position.copy(camera.position);
    for (const name of ['zenith', 'middle', 'haze', 'glow', 'cloudLit', 'cloudShade']) {
        uniforms[name].value.copy(colors[name]);
    }
    uniforms.sunColor.value.copy(colors.sunDisc);
    uniforms.sunDirection.value.copy(sunDirection);
    uniforms.night.value = night;
    for (const name of ['overcast', 'rainbow', 'aurora']) uniforms[name].value = weather[name];
    uniforms.time.value += deltaTime;
    uniforms.drift.value = (uniforms.drift.value + CLOUD_DRIFT * deltaTime) % 1;
}
