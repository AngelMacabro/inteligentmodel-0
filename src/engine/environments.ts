import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { EnvironmentPreset } from '@/types/scene';

export interface EnvironmentPresetOption {
  id: EnvironmentPreset;
  label: string;
  backgroundHex: number;
}

export const ENVIRONMENT_PRESETS: EnvironmentPresetOption[] = [
  { id: 'studio', label: 'Studio', backgroundHex: 0x0b0d12 },
  { id: 'neutral', label: 'Neutral', backgroundHex: 0x13161d },
  { id: 'outdoor', label: 'Exterior', backgroundHex: 0x101826 },
  { id: 'dark', label: 'Oscuro', backgroundHex: 0x050608 },
];

function addLightPanel(
  scene: THREE.Scene,
  color: number,
  intensity: number,
  width: number,
  height: number,
  position: [number, number, number],
  lookAt: [number, number, number] = [0, 0, 0],
): void {
  const geo = new THREE.PlaneGeometry(width, height);
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(intensity),
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...position);
  mesh.lookAt(...lookAt);
  scene.add(mesh);
}

function createStudioEnvironmentScene(): THREE.Scene {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x161922);

  // Warm key softbox
  addLightPanel(env, 0xfff3e0, 8, 6, 4, [6, 5, 5]);
  // Cool fill softbox
  addLightPanel(env, 0xc7d2fe, 4.5, 6, 4, [-6, 3, 4]);
  // Overhead diffuser
  addLightPanel(env, 0xffffff, 5.5, 8, 8, [0, 8, 0]);
  // Back rim accent
  addLightPanel(env, 0xe0e7ff, 6, 7, 2.5, [0, 3.5, -7]);
  // Ground bounce
  addLightPanel(env, 0x27272a, 1.2, 16, 16, [0, -5, 0]);

  return env;
}

function createOutdoorEnvironmentScene(): THREE.Scene {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x38598b);

  // Sky dome gradient via upper/lower hemispheres
  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {},
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 skyTop = vec3(0.24, 0.48, 0.85);
        vec3 horizon = vec3(0.75, 0.82, 0.90);
        vec3 ground = vec3(0.16, 0.14, 0.12);
        vec3 col = h >= 0.0
          ? mix(horizon, skyTop, pow(h, 0.6))
          : mix(horizon, ground, pow(-h, 0.5));
        gl_FragColor = vec4(col * 1.4, 1.0);
      }
    `,
  });
  env.add(new THREE.Mesh(skyGeo, skyMat));

  // Sun disc
  addLightPanel(env, 0xfff8e7, 16, 3.2, 3.2, [8, 10, 6]);
  return env;
}

function createDarkEnvironmentScene(): THREE.Scene {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x050608);

  // Narrow high-contrast rim strips for silhouette & specular inspection
  addLightPanel(env, 0xffffff, 11, 1.5, 9, [6, 3, -4]);
  addLightPanel(env, 0x93c5fd, 7, 1.5, 8, [-6, 2.5, -4]);
  addLightPanel(env, 0xfef3c7, 3.5, 4, 1.5, [0, 7, 3]);
  return env;
}

export function createEnvironmentScene(preset: EnvironmentPreset): THREE.Scene {
  switch (preset) {
    case 'neutral':
      return new RoomEnvironment();
    case 'outdoor':
      return createOutdoorEnvironmentScene();
    case 'dark':
      return createDarkEnvironmentScene();
    case 'studio':
    default:
      return createStudioEnvironmentScene();
  }
}

function disposeSceneResources(scene: THREE.Scene): void {
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        m.dispose();
      }
    }
  });
}

export function buildEnvironmentTexture(
  pmremGenerator: THREE.PMREMGenerator,
  preset: EnvironmentPreset,
): THREE.WebGLRenderTarget {
  const envScene = createEnvironmentScene(preset);
  const renderTarget = pmremGenerator.fromScene(envScene, 0.04);
  disposeSceneResources(envScene);
  return renderTarget;
}
