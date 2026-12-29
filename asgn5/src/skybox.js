import * as THREE from 'three';

// Resolves once the sky is in the scene, or if it fails to load (the game works without it)
export function createSkybox(scene) {
    return new Promise((resolve) => {
        // ImageBitmapLoader decodes the image in the background. A regular TextureLoader decodes
        // it during a frame, which froze the game right as it started
        const loader = new THREE.ImageBitmapLoader();
        loader.setOptions({ imageOrientation: 'flipY' });
        loader.load(
            '../textures/skybox/skybox.jpg',
            (image) => {
                const texture = new THREE.Texture(image);
                texture.flipY = false;  // Already flipped by the loader
                texture.mapping = THREE.EquirectangularReflectionMapping;
                texture.colorSpace = THREE.SRGBColorSpace;
                texture.generateMipmaps = false;
                texture.minFilter = THREE.LinearFilter;
                texture.needsUpdate = true;
                scene.background = texture;
                resolve();
            },
            undefined,
            (error) => {
                console.error('Error loading skybox:', error);
                resolve();
            }
        );
    });
}
