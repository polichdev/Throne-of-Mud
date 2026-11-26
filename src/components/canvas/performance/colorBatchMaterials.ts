import * as THREE from 'three';

const bindings = new WeakMap<THREE.Material, THREE.Material>();
const shared = new Map<string, THREE.Material>();
const packedSurfaces = new WeakSet<THREE.Material>();
const surfacePrecision = 1000;
const surfaceStride = 1024;

export function registerColorBatchMaterial(
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial,
  sharedMaterials = shared,
): void {
  registerMaterial(material, sharedMaterials, false);
}

export function registerSurfaceBatchMaterial(
  material: THREE.MeshStandardMaterial,
  sharedMaterials = shared,
): void {
  const packSurface = [material.roughness, material.metalness].every(value =>
    value >= 0 && value <= 1 && Math.abs(Math.round(value * surfacePrecision) / surfacePrecision - value) < 1e-8);
  registerMaterial(material, sharedMaterials, packSurface);
}

function registerMaterial(
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial,
  sharedMaterials: Map<string, THREE.Material>,
  packSurface: boolean,
): void {
  if (bindings.has(material) || material.transparent || material.vertexColors ||
    material.onBeforeRender !== THREE.Material.prototype.onBeforeRender) return;
  const snapshot = material.map ? material.clone() : material;
  if (snapshot !== material) snapshot.map = null;
  const serialized: Record<string, unknown> = { ...snapshot.toJSON() };
  if (material.map) serialized.map = material.map.uuid;
  delete serialized.uuid; delete serialized.name; delete serialized.metadata; delete serialized.color;
  if (packSurface && material instanceof THREE.MeshStandardMaterial) {
    delete serialized.roughness;
    delete serialized.metalness;
    packedSurfaces.add(material);
  }
  const key = JSON.stringify(serialized) + ':' + material.customProgramCacheKey() + (packSurface ? ':batch-surface' : '');
  let base = sharedMaterials.get(key);
  if (!base) {
    base = material.clone();
    (base as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial).color.set(0xffffff);
    base.onBeforeCompile = material.onBeforeCompile;
    base.customProgramCacheKey = material.customProgramCacheKey;
    if (packSurface && base instanceof THREE.MeshStandardMaterial) attachPackedSurfaceShader(base);
    sharedMaterials.set(key, base);
  }
  bindings.set(material, base);
}

export function getColorBatchMaterial(material: THREE.Material): THREE.Material | undefined {
  return bindings.get(material);
}

export function getPackedBatchSurface(material: THREE.MeshStandardMaterial): number {
  if (!packedSurfaces.has(material)) return 1;
  return Math.round(material.roughness * surfacePrecision) * surfaceStride + Math.round(material.metalness * surfacePrecision);
}

function attachPackedSurfaceShader(material: THREE.MeshStandardMaterial) {
  const compile = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_pars_vertex>', `
        #include <color_pars_vertex>
        #ifdef USE_BATCHING_COLOR
          flat varying vec2 batchSurface;
        #endif`)
      .replace('#include <color_vertex>', `
        #include <color_vertex>
        #ifdef USE_BATCHING_COLOR
          float packedSurface = vColor.a;
          batchSurface = vec2(floor(packedSurface / ${surfaceStride}.0), mod(packedSurface, ${surfaceStride}.0)) / ${surfacePrecision}.0;
          vColor.a = 1.0;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_pars_fragment>', `
        #include <color_pars_fragment>
        #ifdef USE_COLOR_ALPHA
          flat varying vec2 batchSurface;
        #endif`)
      .replace('#include <roughnessmap_fragment>', THREE.ShaderChunk.roughnessmap_fragment.replace(
        'float roughnessFactor = roughness;', `
          #ifdef USE_COLOR_ALPHA
            float roughnessFactor = batchSurface.x;
          #else
            float roughnessFactor = roughness;
          #endif`,
      ))
      .replace('#include <metalnessmap_fragment>', THREE.ShaderChunk.metalnessmap_fragment.replace(
        'float metalnessFactor = metalness;', `
          #ifdef USE_COLOR_ALPHA
            float metalnessFactor = batchSurface.y;
          #else
            float metalnessFactor = metalness;
          #endif`,
      ));
  };
  material.customProgramCacheKey = () => `${cacheKey}:batch-surface`;
}
