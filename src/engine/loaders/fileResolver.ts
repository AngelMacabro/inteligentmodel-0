import JSZip from 'jszip';
import * as THREE from 'three';

export const SUPPORTED_MODEL_EXTENSIONS = ['.glb', '.gltf', '.fbx', '.obj', '.stl'] as const;
export type ModelFormat = 'glb' | 'gltf' | 'fbx' | 'obj' | 'stl';

export interface VirtualInputFile {
  path: string;
  name: string;
  file: Blob;
}

export interface VirtualAssetBundle {
  primaryFile: VirtualInputFile;
  primaryFormat: ModelFormat;
  primaryDir: string;
  totalBytes: number;
  filesByPath: Map<string, VirtualInputFile>;
  filesByBasename: Map<string, VirtualInputFile>;
  missingResources: string[];
  getBlobUrl: (entry: VirtualInputFile) => string;
  resolveResource: (url: string) => VirtualInputFile | undefined;
  createLoadingManager: () => THREE.LoadingManager;
  revokeAll: () => void;
}

export function normalizeVirtualPath(rawPath: string): string {
  const replaced = rawPath.replace(/\\/g, '/').trim();
  const segments = replaced.split('/');
  const resolved: string[] = [];

  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(seg.toLowerCase());
  }

  return resolved.join('/');
}

function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

function getDirname(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf('/');
  return idx >= 0 ? normalizedPath.slice(0, idx) : '';
}

function getBasename(normalizedPath: string): string {
  const idx = normalizedPath.lastIndexOf('/');
  return idx >= 0 ? normalizedPath.slice(idx + 1) : normalizedPath;
}

function getOriginalBasename(rawUrl: string): string {
  const cleaned = rawUrl.split('?')[0].split('#')[0].replace(/\\/g, '/');
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

export function filesToVirtualInputs(files: FileList | File[]): VirtualInputFile[] {
  return Array.from(files).map((file) => {
    const relPath =
      'webkitRelativePath' in file && typeof file.webkitRelativePath === 'string' && file.webkitRelativePath
        ? file.webkitRelativePath
        : file.name;
    return {
      path: normalizeVirtualPath(relPath),
      name: file.name,
      file,
    };
  });
}

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
}

interface FileSystemFileEntryLike extends FileSystemEntryLike {
  file: (success: (file: File) => void, error?: (err: unknown) => void) => void;
}

interface FileSystemDirectoryReaderLike {
  readEntries: (success: (entries: FileSystemEntryLike[]) => void, error?: (err: unknown) => void) => void;
}

interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  createReader: () => FileSystemDirectoryReaderLike;
}

async function readEntryRecursively(
  entry: FileSystemEntryLike,
  prefix = '',
): Promise<VirtualInputFile[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntryLike;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    return [
      {
        path: normalizeVirtualPath(relPath),
        name: file.name,
        file,
      },
    ];
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntryLike;
    const reader = dirEntry.createReader();
    const entries: FileSystemEntryLike[] = [];

    // readEntries may return batches of 100 entries; loop until empty
    while (true) {
      const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) break;
      entries.push(...batch);
    }

    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested = await Promise.all(entries.map((child) => readEntryRecursively(child, nextPrefix)));
    return nested.flat();
  }

  return [];
}

export async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<VirtualInputFile[]> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) => {
      const withEntry = item as DataTransferItem & {
        webkitGetAsEntry?: () => FileSystemEntryLike | null;
      };
      return typeof withEntry.webkitGetAsEntry === 'function' ? withEntry.webkitGetAsEntry() : null;
    })
    .filter((entry): entry is FileSystemEntryLike => entry !== null);

  if (entries.length > 0) {
    const nested = await Promise.all(entries.map((entry) => readEntryRecursively(entry)));
    const flat = nested.flat();
    if (flat.length > 0) return flat;
  }

  return filesToVirtualInputs(dataTransfer.files);
}

const FORMAT_PRIORITY: ModelFormat[] = ['glb', 'gltf', 'fbx', 'obj', 'stl'];

export async function buildVirtualBundle(inputs: VirtualInputFile[]): Promise<VirtualAssetBundle> {
  if (inputs.length === 0) {
    throw new Error('No se recibieron archivos para importar.');
  }

  const expanded: VirtualInputFile[] = [];

  for (const input of inputs) {
    const ext = getExtension(input.name);
    if (ext === '.zip') {
      const buffer = await input.file.arrayBuffer();
      const zip = await JSZip.loadAsync(buffer);
      const zipEntries = Object.values(zip.files);

      for (const entry of zipEntries) {
        if (entry.dir) continue;
        const normalized = normalizeVirtualPath(entry.name);
        if (!normalized || normalized.startsWith('__macosx/') || getBasename(normalized).startsWith('._')) {
          continue;
        }
        const blob = await entry.async('blob');
        expanded.push({
          path: normalized,
          name: entry.name.split('/').pop() || normalized,
          file: blob,
        });
      }
    } else {
      expanded.push({
        path: normalizeVirtualPath(input.path || input.name),
        name: input.name,
        file: input.file,
      });
    }
  }

  if (expanded.length === 0) {
    throw new Error('El archivo .zip no contiene archivos válidos.');
  }

  const filesByPath = new Map<string, VirtualInputFile>();
  const filesByBasename = new Map<string, VirtualInputFile>();
  let totalBytes = 0;

  for (const item of expanded) {
    totalBytes += item.file.size;
    filesByPath.set(item.path, item);
    const base = getBasename(item.path);
    if (!filesByBasename.has(base)) {
      filesByBasename.set(base, item);
    }
  }

  let primaryFile: VirtualInputFile | null = null;
  let primaryFormat: ModelFormat | null = null;

  for (const fmt of FORMAT_PRIORITY) {
    const match = expanded.find((item) => getExtension(item.name) === `.${fmt}`);
    if (match) {
      primaryFile = match;
      primaryFormat = fmt;
      break;
    }
  }

  if (!primaryFile || !primaryFormat) {
    throw new Error(
      'No se encontró ningún modelo 3D compatible (.glb, .gltf, .fbx, .obj o .stl).',
    );
  }

  const primaryDir = getDirname(primaryFile.path);
  const blobUrls = new Map<string, string>();
  const missingSet = new Set<string>();
  const missingResources: string[] = [];

  const getBlobUrl = (entry: VirtualInputFile): string => {
    const existing = blobUrls.get(entry.path);
    if (existing) return existing;
    if (typeof URL.createObjectURL !== 'function') {
      return `mock-blob://${entry.path}`;
    }
    const created = URL.createObjectURL(entry.file);
    blobUrls.set(entry.path, created);
    return created;
  };

  const resolveResource = (rawUrl: string): VirtualInputFile | undefined => {
    let decoded = rawUrl;
    try {
      decoded = decodeURIComponent(rawUrl);
    } catch {
      decoded = rawUrl;
    }
    const cleaned = decoded.split('?')[0].split('#')[0];
    const directNorm = normalizeVirtualPath(cleaned);

    if (filesByPath.has(directNorm)) {
      return filesByPath.get(directNorm);
    }

    if (primaryDir) {
      const relativeNorm = normalizeVirtualPath(`${primaryDir}/${cleaned}`);
      if (filesByPath.has(relativeNorm)) {
        return filesByPath.get(relativeNorm);
      }
    }

    const base = getBasename(directNorm);
    if (base && filesByBasename.has(base)) {
      return filesByBasename.get(base);
    }

    return undefined;
  };

  const createLoadingManager = (): THREE.LoadingManager => {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url: string) => {
      const lower = url.toLowerCase();
      if (
        lower.startsWith('data:') ||
        lower.startsWith('blob:') ||
        lower.startsWith('http://') ||
        lower.startsWith('https://') ||
        lower.startsWith('mock-blob://')
      ) {
        return url;
      }

      const resolved = resolveResource(url);
      if (resolved) {
        return getBlobUrl(resolved);
      }

      const originalName = getOriginalBasename(url) || url;
      if (!missingSet.has(originalName)) {
        missingSet.add(originalName);
        missingResources.push(originalName);
      }
      return url;
    });
    return manager;
  };

  const revokeAll = () => {
    if (typeof URL.revokeObjectURL === 'function') {
      for (const url of blobUrls.values()) {
        URL.revokeObjectURL(url);
      }
    }
    blobUrls.clear();
  };

  return {
    primaryFile,
    primaryFormat,
    primaryDir,
    totalBytes,
    filesByPath,
    filesByBasename,
    missingResources,
    getBlobUrl,
    resolveResource,
    createLoadingManager,
    revokeAll,
  };
}
