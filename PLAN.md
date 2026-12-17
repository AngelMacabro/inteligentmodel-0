# Plan de Desarrollo — IntelligentModels 3D (Visor, Inspector y Optimizador para Godot, Unity y Unreal)

Aplicación web **100% Client-Side (Local-First)** para previsualizar modelos 3D subidos por el usuario, inspeccionar su geometría y materiales PBR, auditar problemas técnicos y optimizarlos/exportarlos con las convenciones nativas de **Godot 4**, **Unity (URP / Built-in / HDRP)** y **Unreal Engine 5**.

---

## 1. Arquitectura y Stack Tecnológico

### Enfoque: Local-First en el navegador (Client-Side + Web Workers + WASM)
- **Privacidad total**: los assets propietarios del usuario nunca salen de su máquina.
- **Velocidad**: cero tiempos de subida/descarga para archivos pesados (50–300 MB).
- **Costo de infraestructura mínimo**: despliegue estático/edge; el cómputo ocurre en la GPU/CPU local del usuario.

*(Opcional en Fase 6: microservicio auxiliar solo si se requiere conversión de formatos propietarios como `.blend`, `.max` o exportación `.fbx` binaria avanzada).*

### Stack Tecnológico
| Capa | Tecnología | Motivo |
|---|---|---|
| **Framework UI** | **Vite + React 19 + TypeScript** | Arranque instantáneo y ergonomía de editor 3D/DCC sin overhead de SSR. |
| **Estilos & Layout** | **Tailwind CSS v4 + `react-resizable-panels` + `lucide-react`** | Interfaz oscura estilo editor 3D con paneles redimensionables (Outliner, Viewport, Inspector). |
| **Estado Global** | **Zustand** | Sincronización de alto rendimiento entre UI y motor 3D sin re-renders costosos. |
| **Motor de Render** | **Three.js** (`ViewportEngine` encapsulado) | Control estricto de memoria GPU (`dispose()`), IBL PBR y shaders de diagnóstico personalizados. |
| **Pipeline 3D (IR y Optimización)** | **`@gltf-transform/core`, `extensions`, `functions`** | Estándar profesional para leer, auditar, transformar y exportar grafos glTF 2.0. |
| **Geometría / LODs (WASM)** | **`meshoptimizer`** (+ `draco3dgltf` para lectura) | Simplificación poligonal preservando costuras UV/normales, caché de vértices y generación de LODs. |
| **Texturas (Worker / Canvas)** | **`OffscreenCanvas` + `@jsquash/*` / BasisU** | Redimensionado POT, *channel packing* (ORM / Mask Map), inversión de normales y compresión WebP/PNG/KTX2. |
| **Importación Multi-formato** | `GLTFLoader`, `FBXLoader`, `OBJLoader`/`MTLLoader`, `STLLoader`, `jszip` | Soporte de archivos sueltos, carpetas completas y `.zip` con texturas externas. |

> **Decisión arquitectónica clave — Representación Intermedia (IR):**
> Todo modelo importado se normaliza internamente a un documento **glTF 2.0 PBR Metallic-Roughness** (`@gltf-transform` `Document`). Así, el inspector, el motor de optimización y los exportadores operan sobre un modelo de datos único y coherente.

---

## 2. Matriz de Exportación por Motor

| Parámetro | **Godot 4.x** | **Unity (URP / Built-in / HDRP)** | **Unreal Engine 5.x** |
|---|---|---|---|
| **Formato de salida** | **`.glb`** (soporte nativo de primera clase) | **`.glb`** (`glTFast`) + `.zip` con texturas listas *(Fase 6: `.fbx`)* | **`.glb`** (Interchange Framework UE5) + `.zip` con texturas *(Fase 6: `.fbx`)* |
| **Ejes (Handedness / Up)** | Mano derecha, **+Y Up**, Forward **-Z** (nativo glTF) | Mano izquierda, **+Y Up**, Forward **+Z** | Mano izquierda, **+Z Up**, Forward **+X** |
| **Escala base** | **1 unidad = 1 metro** | **1 unidad = 1 metro** | **1 unidad = 1 cm** (normalización de escala y metadatos) |
| **Normal Map** | **OpenGL (`+Y`)** | **OpenGL (`+Y`)** | **DirectX (`-Y`)** → inversión automática del canal Verde (`G = 255 - G`) |
| **Roughness / Smoothness** | **Roughness** (empaquetado **ORM**: `R=AO, G=Roughness, B=Metallic`) | **Smoothness (`1 - Roughness`)**:<br>• **URP/Standard**: `R=Metallic, A=Smoothness`<br>• **HDRP Mask Map**: `R=Metallic, G=AO, B=Detail, A=Smoothness` | **Roughness** (empaquetado **ORM**: `R=AO, G=Roughness, B=Metallic`, `sRGB=False`) |
| **Compresión de malla** | Sin Draco (Godot nativo no incluye decodificador Draco por defecto) | Sin Draco por defecto (opcional para `glTFast + Draco`) | Sin Draco para máxima compatibilidad con Interchange |
| **Nomenclatura de LODs** | Jerarquía glTF / sufijos configurables | Sufijos `_LOD0`, `_LOD1`, `_LOD2` (`LODGroup`) | Sufijos `_LOD0`, `_LOD1`, `_LOD2` |
| **Entregable extra** | `.glb` + `export-report.json` | `.glb`/texturas empacadas + reporte de importación | `.glb`/texturas ORM y Normal DX + tabla de flags (`sRGB=False`) |

---

## 3. Módulos Funcionales

### 3.1 Ingesta y Validación
- Drag & Drop de archivos individuales, múltiples archivos simultáneos, carpetas completas o `.zip`.
- Enlace automático de texturas externas (`.obj` + `.mtl` + texturas; `.gltf` + `.bin` + texturas).
- Aviso de texturas faltantes con carga manual por drag & drop.

### 3.2 Visor 3D Interactivo (Viewport)
- Cámara orbital/pan/zoom, vistas rápidas (`Perspectiva`, `Frontal`, `Derecha`, `Superior`), atajo `F` para encuadrar y grilla métrica en metros reales.
- Iluminación PBR física (IBL) con selector de entornos HDRI, rotación de entorno, luz direccional y sombras.
- **Modos de diagnóstico visual**:
  - `Lit (PBR)`, `Clay / Matcap`, `Wireframe`, `Wireframe Overlay`.
  - **Inspección por canal**: Base Color, Normal Map, Roughness, Metallic, AO, Emissive, Vertex Colors.
  - **UV Checker**: cuadrícula para detectar estiramientos o solapamientos.
  - **Orientación de caras (Face Orientation)**: caras frontales vs. normales invertidas.
- **Comparador Antes / Después**: vista dividida (*split-screen*) o alternancia instantánea entre original y optimizado.
- Reproductor de animaciones: timeline, selector de clip y visualización de huesos (`SkeletonHelper`).

### 3.3 Inspector de Escena, Geometría y Materiales
- **Outliner**: jerarquía completa con búsqueda, ocultar/mostrar nodos, selección sincronizada con el viewport y limpieza de nodos vacíos.
- **Inspector de Geometría**: vértices, triángulos, sub-mallas, *draw calls* estimados, dimensiones del Bounding Box (m), pivote y atributos (`UV0`, `UV1`, normales, tangentes, skinning).
- **Inspector y Editor de Materiales PBR**:
  - Propiedades editables en tiempo real (Base Color, Metallic, Roughness, Emissive, Alpha Mode, DoubleSided).
  - Visor de texturas con resolución, verificación **POT**, espacio de color (`sRGB` vs `Linear`), tamaño y **estimación de VRAM**.
  - Acciones rápidas: invertir canal Y de Normal Map, extraer/empaquetar ORM, reemplazar o eliminar texturas.
- **Auditoría Automática (Health Check)**: advertencias accionables sobre escala, texturas no-POT, materiales duplicados o convenciones incompatibles con el motor destino.

### 3.4 Motor de Optimización (Web Workers)
Pipeline modular configurable y con presets (**Mobile/VR**, **Web**, **Desktop/Consola**):
1. **Limpieza y normalización**: `weld`, `dedup`, `prune`, *Freeze Transforms* y reposicionamiento de pivote.
2. **Geometría y LODs**: simplificación poligonal con `meshoptimizer` (protegiendo costuras UV) + cadena `LOD0` → `LOD1` → `LOD2`.
3. **Draw Calls**: unión opcional de mallas estáticas por material (`join`) e instanciación (`instance`).
4. **Texturas**: límite de resolución máxima, ajuste POT, *channel packing* por motor y compresión (PNG, WebP, JPG, KTX2).
5. **Métricas comparativas**: tabla Original vs. Optimizado (triángulos, draw calls, peso, VRAM estimada y % de ahorro).

---

## 4. Estructura de Carpetas

```text
src/
├── app/                      # Layout principal y atajos de teclado
├── components/
│   ├── viewport/             # Canvas 3D, barra de modos de sombreado, comparador split
│   ├── outliner/             # Árbol de jerarquía de escena
│   ├── inspector/            # Paneles de Geometría, Materiales, Texturas y Auditoría
│   ├── optimizer/            # Controles de pipeline, LODs y métricas Antes/Después
│   └── exporter/             # Selector de motor (Godot/Unity/Unreal) y descarga
├── engine/
│   ├── ViewportEngine.ts     # Controlador Three.js (cámara, luces, HDRI, picking, dispose)
│   ├── DebugMaterials.ts     # Shaders/materiales para UV Checker, Face Orientation, canales
│   └── loaders/              # Normalización de GLB/GLTF, FBX, OBJ+MTL, STL, ZIP
├── pipeline/
│   ├── audit.ts              # Reglas de Health Check y cálculo de VRAM
│   ├── geometry.ts           # Weld, freeze transforms, pivote, simplificación, LODs
│   ├── textures.ts           # Resize POT, sRGB/Linear, Normal Y-flip, Channel Packing
│   └── exporters/
│       ├── profiles.ts       # Especificaciones técnicas Godot 4, Unity URP/HDRP, Unreal 5
│       ├── godot.ts          # Perfil Godot 4 (GLB + ORM + OpenGL Normal)
│       ├── unity.ts          # Perfil Unity URP / HDRP (Mask Map / Smoothness)
│       └── unreal.ts         # Perfil Unreal 5 (ORM + DirectX Normal + escala/ejes)
├── workers/
│   ├── optimizer.worker.ts   # Ejecución asíncrona de gltf-transform + WASM + texturas
│   └── workerClient.ts       # Cliente tipado de mensajería para el worker
├── store/
│   └── useEditorStore.ts     # Estado global (asset actual, selección, configuración, worker)
└── types/
    └── scene.ts              # Contratos de datos de escena, materiales, auditoría y worker
```

---

## 5. Hoja de Ruta por Fases

- **Fase 0 — Fundación y Arquitectura *(Semana 1)***:
  Setup de Vite + React + TypeScript + Tailwind v4 + Zustand, layout de editor 3D redimensionable, tipos de dominio, perfiles de motores, Web Worker con `@gltf-transform/core` + `meshoptimizer` WASM verificados y `ViewportEngine` con escena de calibración PBR.
- **Fase 1 — Ingesta y Visor 3D Core *(Semanas 2–3)***:
  Drag & Drop de `.glb`, `.gltf`, `.fbx`, `.obj`+`.mtl`, `.stl` y `.zip`, normalización a glTF-Transform IR, selector HDRI, sombras y control estricto de memoria GPU.
- **Fase 2 — Inspector de Escena, Geometría y Materiales *(Semanas 4–5)***:
  Outliner bidireccional completo, shaders de diagnóstico (canales PBR, UV Checker, Face Orientation), editor de materiales en vivo, visor de texturas con VRAM y motor de Auditoría.
- **Fase 3 — Motor de Optimización en Web Workers *(Semanas 6–7)***:
  Limpieza (`weld`, `dedup`, `prune`), *Freeze Transforms*, pivote, simplificación y LODs con `meshoptimizer`, procesador de texturas en `OffscreenCanvas` y comparador Antes/Después.
- **Fase 4 — Exportación para Godot, Unity y Unreal *(Semanas 8–9)***:
  Implementación de exportadores por motor (ORM, Mask Map, inversión Normal OpenGL↔DirectX, ejes, escala, LODs y reporte/guía de importación) y validación E2E en los 3 motores.
- **Fase 5 — Animaciones, Pulido, Testing y Despliegue *(Semanas 10–11)***:
  Timeline de animaciones, preservación de skinning/morphs al optimizar, tests Vitest + Playwright y despliegue estático.
- **Fase 6 — Evolución Post-MVP *(Opcional)***:
  Exportación nativa `.fbx` binaria, procesamiento en lote (*batch*), *texture atlasing* y presets persistentes.

---

## 6. Riesgos Técnicos Clave y Mitigación

1. **Fugas de memoria WebGL**: gestión centralizada en `ViewportEngine` con `dispose()` explícito y clamp de DPR/resolución.
2. **Bloqueo del hilo principal**: ejecución de `gltf-transform`, `meshoptimizer` WASM y procesamiento de imágenes dentro de Web Workers usando `Transferable`s.
3. **Errores de gamma/color**: tratamiento estrictamente lineal (`Linear`) para Normal, Roughness, Metallic y AO, evitando *premultiplied alpha* al leer/escribir píxeles.
4. **Rotura de costuras UV al simplificar**: activar bloqueo de bordes en `meshoptimizer` y verificar con el modo `UV Checker` + comparador Antes/Después.
5. **Materiales legacy (FBX/OBJ)**: conversión automática Specular/Glossiness → PBR Metallic-Roughness con alertas en Auditoría.
