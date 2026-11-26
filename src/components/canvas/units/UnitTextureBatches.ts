import * as THREE from 'three';
import { registerColorBatchMaterial, registerSurfaceBatchMaterial } from '../performance/colorBatchMaterials';

const DEFAULT_LAYERS_PER_PAGE = 64;

interface TexturePage {
  texture: THREE.DataArrayTexture;
  used: number;
  capacity: number;
}

interface TextureLayer {
  page: TexturePage;
  index: number;
}

export interface UnitTextureBatchesOptions {
  packSurface?: boolean;
  layersPerPage?: number;
}

export class UnitTextureBatches {
  private pages: TexturePage[] = [];
  private layers = new WeakMap<THREE.CanvasTexture, TextureLayer>();
  private imageLayers = new WeakMap<HTMLCanvasElement, Map<string, TextureLayer>>();
  private geometries = new WeakMap<THREE.BufferGeometry, WeakMap<THREE.CanvasTexture, THREE.BufferGeometry>>();
  private materials = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  private sharedMaterials = new Map<string, THREE.Material>();
  private readonly packSurface: boolean;
  private readonly layersPerPage?: number;

  constructor(options: UnitTextureBatchesOptions = {}) {
    this.packSurface = Boolean(options.packSurface);
    this.layersPerPage = options.layersPerPage;
  }

  prepare = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    if (!(material instanceof THREE.MeshStandardMaterial) || !(material.map instanceof THREE.CanvasTexture) || !geometry.attributes.uv) return;
    const source = material.map;
    if (source.channel !== 0 || source.rotation !== 0 || source.offset.x !== 0 || source.offset.y !== 0 || !source.matrixAutoUpdate) return;
    const layer = this.layers.get(source) ?? this.addLayer(source);
    if (!layer) return;

    let variants = this.geometries.get(geometry);
    if (!variants) {
      variants = new WeakMap();
      this.geometries.set(geometry, variants);
    }
    let mappedGeometry = variants.get(source);
    if (!mappedGeometry) {
      mappedGeometry = new THREE.BufferGeometry();
      for (const [name, attribute] of Object.entries(geometry.attributes)) mappedGeometry.setAttribute(name, attribute);
      mappedGeometry.setIndex(geometry.index);
      mappedGeometry.setDrawRange(geometry.drawRange.start, geometry.drawRange.count);
      const textureCoordinates = new Float32Array(geometry.attributes.position.count * 3);
      for (let i = 0; i < textureCoordinates.length; i += 3) {
        textureCoordinates[i] = layer.index;
        textureCoordinates[i + 1] = source.repeat.x;
        textureCoordinates[i + 2] = source.repeat.y;
      }
      mappedGeometry.setAttribute('unitTexture', new THREE.BufferAttribute(textureCoordinates, 3));
      variants.set(source, mappedGeometry);
    }
    let mappedMaterial = this.materials.get(material);
    if (!mappedMaterial) {
      mappedMaterial = material.clone();
      mappedMaterial.map = layer.page.texture;
      const originalCompile = material.onBeforeCompile;
      mappedMaterial.onBeforeCompile = function (shader, renderer) {
        originalCompile.call(this, shader, renderer);
        shader.uniforms.unitTexturePage = { value: layer.page.texture };
        shader.vertexShader = shader.vertexShader
          .replace('#include <uv_pars_vertex>', `#include <uv_pars_vertex>
            attribute vec3 unitTexture;
            flat varying float vUnitTextureLayer;`)
          .replace('#include <uv_vertex>', `#include <uv_vertex>
            vMapUv *= unitTexture.yz;
            vUnitTextureLayer = unitTexture.x;`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <map_pars_fragment>', `uniform highp sampler2DArray unitTexturePage;
            flat varying float vUnitTextureLayer;`)
          .replace('#include <map_fragment>', 'diffuseColor *= texture( unitTexturePage, vec3( vMapUv, vUnitTextureLayer ) );');
      };
      mappedMaterial.customProgramCacheKey = () => `${material.customProgramCacheKey()}:unit-texture-array`;
      if (this.packSurface) registerSurfaceBatchMaterial(mappedMaterial, this.sharedMaterials);
      else registerColorBatchMaterial(mappedMaterial, this.sharedMaterials);
      this.materials.set(material, mappedMaterial);
    }
    return { geometry: mappedGeometry, material: mappedMaterial };
  };

  restoreUploads = () => {
    for (const { texture } of this.pages) {
      texture.clearLayerUpdates();
      texture.needsUpdate = true;
    }
  };

  dispose() {
    for (const { texture } of this.pages) texture.dispose();
    for (const material of this.materials.values()) material.dispose();
    for (const material of this.sharedMaterials.values()) material.dispose();
    this.pages = [];
    this.layers = new WeakMap();
    this.imageLayers = new WeakMap();
    this.geometries = new WeakMap();
    this.materials.clear();
    this.sharedMaterials.clear();
  }

  private addLayer(source: THREE.CanvasTexture): TextureLayer | undefined {
    const image = source.image as HTMLCanvasElement;
    const { width, height } = image;
    const imageKey = `${source.colorSpace}:${source.wrapS}:${source.wrapT}:${source.anisotropy}:${source.minFilter}:${source.magFilter}:${source.generateMipmaps}:${source.flipY}`;
    const existingByImage = this.imageLayers.get(image)?.get(imageKey);
    if (existingByImage) {
      this.layers.set(source, existingByImage);
      return existingByImage;
    }
    const context = image.getContext('2d');
    if (!context || width === 0 || height === 0) return;
    const pixels = context.getImageData(0, 0, width, height).data;
    const capacity = this.layersPerPage ?? (Math.max(width, height) > 256 ? 16 : DEFAULT_LAYERS_PER_PAGE);
    let page = this.pages.find(({ texture, used, capacity: pageCap }) => used < pageCap && texture.image.width === width && texture.image.height === height &&
      texture.colorSpace === source.colorSpace && texture.wrapS === source.wrapS && texture.wrapT === source.wrapT && texture.anisotropy === source.anisotropy &&
      texture.minFilter === source.minFilter && texture.magFilter === source.magFilter && texture.generateMipmaps === source.generateMipmaps);
    if (!page) {
      const texture = new THREE.DataArrayTexture(new Uint8Array(width * height * 4 * capacity), width, height, capacity);
      texture.colorSpace = source.colorSpace;
      texture.wrapS = source.wrapS;
      texture.wrapT = source.wrapT;
      texture.anisotropy = source.anisotropy;
      texture.minFilter = source.minFilter;
      texture.magFilter = source.magFilter;
      texture.generateMipmaps = source.generateMipmaps;
      page = { texture, used: 0, capacity };
      this.pages.push(page);
    }

    const index = page.used++;
    const rowSize = width * 4;
    const data = page.texture.image.data as Uint8Array;
    for (let y = 0; y < height; y++) {
      const destinationRow = source.flipY ? height - 1 - y : y;
      data.set(pixels.subarray(y * rowSize, (y + 1) * rowSize), (index * height + destinationRow) * rowSize);
    }
    page.texture.addLayerUpdate(index);
    page.texture.needsUpdate = true;
    const layer = { page, index };
    this.layers.set(source, layer);
    let byKey = this.imageLayers.get(image);
    if (!byKey) {
      byKey = new Map();
      this.imageLayers.set(image, byKey);
    }
    byKey.set(imageKey, layer);
    return layer;
  }
}
