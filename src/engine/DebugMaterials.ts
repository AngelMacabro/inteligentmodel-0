import * as THREE from 'three';
import type { ShadingMode } from '@/types/scene';

export function createUvCheckerTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const size = 16;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const isDark = (x + y) % 2 === 0;
        data[idx] = isDark ? 45 : 220;
        data[idx + 1] = isDark ? 55 : 225;
        data[idx + 2] = isDark ? 72 : 235;
        data[idx + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const size = 512;
  const grid = 8;
  const cell = size / grid;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const paletteA = ['#334155', '#3b82f6', '#0ea5e9', '#6366f1'];
    const paletteB = ['#e2e8f0', '#cbd5e1', '#f1f5f9', '#dbeafe'];
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let row = 0; row < grid; row++) {
      for (let col = 0; col < grid; col++) {
        const even = (row + col) % 2 === 0;
        const colorIdx = (row + col) % 4;
        ctx.fillStyle = even ? paletteA[colorIdx] : paletteB[colorIdx];
        ctx.fillRect(col * cell, row * cell, cell, cell);

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
        ctx.lineWidth = 1;
        ctx.strokeRect(col * cell + 0.5, row * cell + 0.5, cell - 1, cell - 1);

        ctx.fillStyle = even ? 'rgba(248, 250, 252, 0.85)' : 'rgba(15, 23, 42, 0.78)';
        ctx.fillText(`${letters[col]}${grid - row}`, col * cell + cell / 2, row * cell + cell / 2);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const CHANNEL_VERTEX_SHADER = `
  varying vec2 vUv;
  #ifdef USE_UV1
    attribute vec2 uv1;
    varying vec2 vUv1;
  #endif
  void main() {
    vUv = uv;
    #ifdef USE_UV1
      vUv1 = uv1;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export class DebugMaterials {
  readonly clayMaterial: THREE.MeshStandardMaterial;
  readonly wireframeMaterial: THREE.MeshBasicMaterial;
  readonly overlayLineMaterial: THREE.LineBasicMaterial;
  readonly faceOrientationMaterial: THREE.ShaderMaterial;
  readonly uvCheckerTexture: THREE.Texture;

  private activeClones: THREE.Material[] = [];

  constructor() {
    this.clayMaterial = new THREE.MeshStandardMaterial({
      name: '__clay_override',
      color: 0xb8bcc4,
      roughness: 0.68,
      metalness: 0.05,
    });

    this.wireframeMaterial = new THREE.MeshBasicMaterial({
      name: '__wireframe_override',
      color: 0x6366f1,
      wireframe: true,
    });

    this.overlayLineMaterial = new THREE.LineBasicMaterial({
      color: 0x818cf8,
      transparent: true,
      opacity: 0.35,
    });

    this.faceOrientationMaterial = new THREE.ShaderMaterial({
      name: '__face_orientation_override',
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec3 vViewNormal;
        void main() {
          vViewNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vViewNormal;
        void main() {
          vec3 n = normalize(vViewNormal);
          float shading = 0.55 + 0.45 * abs(n.z);
          vec3 frontCol = vec3(0.22, 0.52, 0.96) * shading;
          vec3 backCol = vec3(0.92, 0.22, 0.26) * shading;
          gl_FragColor = vec4(gl_FrontFacing ? frontCol : backCol, 1.0);
        }
      `,
    });

    this.uvCheckerTexture = createUvCheckerTexture();
  }

  clearClones(): void {
    for (const mat of this.activeClones) {
      mat.dispose();
    }
    this.activeClones = [];
  }

  getDiagnosticMaterial(
    mode: ShadingMode,
    original: THREE.Material,
    hasUv1 = false,
  ): THREE.Material {
    switch (mode) {
      case 'lit':
      case 'wireframe-overlay':
        return original;

      case 'clay':
        return this.clayMaterial;

      case 'wireframe':
        return this.wireframeMaterial;

      case 'face-orientation':
        return this.faceOrientationMaterial;

      case 'uv-checker': {
        const mat = new THREE.MeshBasicMaterial({
          name: '__uv_checker_clone',
          map: this.uvCheckerTexture,
          side: original.side,
        });
        this.activeClones.push(mat);
        return mat;
      }

      case 'albedo': {
        const std = original instanceof THREE.MeshStandardMaterial ? original : null;
        const mat = new THREE.MeshBasicMaterial({
          name: '__albedo_clone',
          color: std ? std.color.clone() : new THREE.Color(0xcccccc),
          map: std?.map ?? null,
          side: original.side,
          transparent: original.transparent,
          opacity: original.opacity,
          alphaTest: original.alphaTest,
        });
        this.activeClones.push(mat);
        return mat;
      }

      case 'normal': {
        const std = original instanceof THREE.MeshStandardMaterial ? original : null;
        const mat = new THREE.MeshNormalMaterial({
          name: '__normal_clone',
          normalMap: std?.normalMap ?? null,
          normalScale: std?.normalScale ? std.normalScale.clone() : new THREE.Vector2(1, 1),
          side: original.side,
        });
        this.activeClones.push(mat);
        return mat;
      }

      case 'roughness': {
        const std = original instanceof THREE.MeshStandardMaterial ? original : null;
        const tex = std?.roughnessMap ?? null;
        const mat = new THREE.ShaderMaterial({
          name: '__roughness_clone',
          side: original.side,
          uniforms: {
            uFactor: { value: std ? std.roughness : 1.0 },
            uHasMap: { value: tex !== null },
            uMap: { value: tex },
          },
          vertexShader: CHANNEL_VERTEX_SHADER,
          fragmentShader: `
            uniform float uFactor;
            uniform bool uHasMap;
            uniform sampler2D uMap;
            varying vec2 vUv;
            void main() {
              float sampleVal = uHasMap ? texture2D(uMap, vUv).g : 1.0;
              float val = clamp(uFactor * sampleVal, 0.0, 1.0);
              gl_FragColor = vec4(vec3(val), 1.0);
            }
          `,
        });
        this.activeClones.push(mat);
        return mat;
      }

      case 'metallic': {
        const std = original instanceof THREE.MeshStandardMaterial ? original : null;
        const tex = std?.metalnessMap ?? null;
        const mat = new THREE.ShaderMaterial({
          name: '__metallic_clone',
          side: original.side,
          uniforms: {
            uFactor: { value: std ? std.metalness : 0.0 },
            uHasMap: { value: tex !== null },
            uMap: { value: tex },
          },
          vertexShader: CHANNEL_VERTEX_SHADER,
          fragmentShader: `
            uniform float uFactor;
            uniform bool uHasMap;
            uniform sampler2D uMap;
            varying vec2 vUv;
            void main() {
              float sampleVal = uHasMap ? texture2D(uMap, vUv).b : 1.0;
              float val = clamp(uFactor * sampleVal, 0.0, 1.0);
              gl_FragColor = vec4(vec3(val), 1.0);
            }
          `,
        });
        this.activeClones.push(mat);
        return mat;
      }

      case 'ao': {
        const std = original instanceof THREE.MeshStandardMaterial ? original : null;
        const tex = std?.aoMap ?? null;
        const useUv1 = hasUv1 && tex !== null && tex.channel === 1;
        const mat = new THREE.ShaderMaterial({
          name: '__ao_clone',
          side: original.side,
          ...(useUv1 ? { defines: { USE_UV1: '' } } : {}),
          uniforms: {
            uIntensity: { value: std ? std.aoMapIntensity : 1.0 },
            uHasMap: { value: tex !== null },
            uMap: { value: tex },
          },
          vertexShader: CHANNEL_VERTEX_SHADER,
          fragmentShader: `
            uniform float uIntensity;
            uniform bool uHasMap;
            uniform sampler2D uMap;
            varying vec2 vUv;
            #ifdef USE_UV1
              varying vec2 vUv1;
            #endif
            void main() {
              vec2 coord = vUv;
              #ifdef USE_UV1
                coord = vUv1;
              #endif
              float aoSample = uHasMap ? texture2D(uMap, coord).r : 1.0;
              float val = mix(1.0, aoSample, clamp(uIntensity, 0.0, 1.0));
              gl_FragColor = vec4(vec3(val), 1.0);
            }
          `,
        });
        this.activeClones.push(mat);
        return mat;
      }
    }
  }

  dispose(): void {
    this.clearClones();
    this.clayMaterial.dispose();
    this.wireframeMaterial.dispose();
    this.overlayLineMaterial.dispose();
    this.faceOrientationMaterial.dispose();
    this.uvCheckerTexture.dispose();
  }
}
