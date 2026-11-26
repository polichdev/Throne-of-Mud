import * as THREE from 'three';
import { cacheBatchedDrawList } from '../performance/batchedDrawCache';
import { isGroundShadow } from '../performance/groundShadows';
import { getColorBatchMaterial, getPackedBatchSurface } from '../performance/colorBatchMaterials';
import { BatchStructureSnapshot } from './BatchStructureSnapshot';
import { getShearedBatchMaterial } from '../performance/shearedBatchMaterial';

const IDENTITY_MAT = new THREE.Matrix4();

interface Part { source: THREE.Mesh; geometry: THREE.BufferGeometry; material: THREE.Material; allowShear: boolean; tint?: THREE.MeshStandardMaterial; }
interface Binding { source: THREE.Mesh; geometry: THREE.BufferGeometry; id: number; initialized: boolean; enabled: boolean | null; allowShear: boolean; color?: THREE.Vector4; }
interface Batch { mesh: THREE.BatchedMesh; bindings: Binding[]; visibleCount: number; }
interface Source { mesh: THREE.Mesh; bindings: { batch: Batch; binding: Binding }[]; world: THREE.Matrix4; initialized: boolean; safe: boolean; direct: boolean; allowShear: boolean; enabled?: boolean; }
interface Branch { root: THREE.Object3D; sources: Source[]; visible: boolean | null; staticSettled: boolean; }
type PreparePart = (geometry: THREE.BufferGeometry, material: THREE.Material) => { geometry: THREE.BufferGeometry; material: THREE.Material } | undefined;

export class BuildingMeshBatches {
  readonly group = new THREE.Group();
  private batches = new Map<string, Batch>();
  private originalLayers = new Map<THREE.Mesh, number>();
  private prepared = new Map<string, THREE.BufferGeometry>();
  private root: THREE.Group | null = null;
  private visibility = new WeakMap<THREE.Object3D, { epoch: number; visible: boolean }>();
  private epoch = 0;
  private sources = new Map<THREE.Mesh, Source>();
  private branches: Branch[] = [];
  private inverse = new THREE.Matrix4();
  private local = new THREE.Matrix4();
  private groupWorld = new THREE.Matrix4();
  private structure: BatchStructureSnapshot | null = null;
  private readonly preparePart?: PreparePart;

  constructor(preparePart?: PreparePart) {
    this.preparePart = preparePart;
  }

  syncIfChanged(root: THREE.Group): boolean {
    if (root === this.root && this.structure?.matches(root, this.originalLayers)) return false;
    this.sync(root);
    this.structure = new BatchStructureSnapshot(root, this.originalLayers);
    return true;
  }

  sync(root: THREE.Group) {
    this.structure = null;
    this.restoreLayers();
    this.root = root;
    const entries = new Map<string, Part[]>();
    const usedGeometry = new Set<string>();
    const schemas = new Map<THREE.BufferGeometry, string>();
    const tint = new THREE.Vector4();
    root.traverse(object => {
      if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || object instanceof THREE.BatchedMesh || object instanceof THREE.SkinnedMesh) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      if (materials.some(mat => !mat.visible || (mat.transparent && !isGroundShadow(object, mat)) || ('wireframe' in mat && mat.wireframe)) || object.morphTargetInfluences?.length || object.customDepthMaterial || object.customDistanceMaterial) return;
      const sourceGeometry: THREE.BufferGeometry = object.geometry;
      if (!sourceGeometry.attributes.position || Object.keys(sourceGeometry.morphAttributes).length) return;
      const groups = Array.isArray(object.material) ? sourceGeometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
      if (!groups.length || groups.some(part => !materials[part.materialIndex ?? 0])) return;
      let tagged = false;
      for (let parent: THREE.Object3D | null = object; parent && parent !== root; parent = parent.parent) {
        if (parent.userData.allowShearedBatching === true) { tagged = true; break; }
      }
      const allowShear = tagged && materials.every(material => Boolean(getShearedBatchMaterial(getColorBatchMaterial(material) ?? material)));
      for (const part of groups) {
        const sourceMaterial = materials[part.materialIndex ?? 0];
        const mapped = this.preparePart?.(sourceGeometry, sourceMaterial);
        const geometry = mapped?.geometry ?? sourceGeometry;
        const originalMaterial = mapped?.material ?? sourceMaterial;
        const start = Math.max(part.start, geometry.drawRange.start);
        const end = Math.min(part.start + part.count, geometry.drawRange.start + geometry.drawRange.count, geometry.index?.count ?? geometry.attributes.position.count);
        if (end <= start) continue;
        let schema = schemas.get(geometry);
        if (schema === undefined) {
          schema = Object.entries(geometry.attributes).sort(([a], [b]) => a.localeCompare(b))
            .map(([name, attr]) => `${name}:${attr.itemSize}:${attr.normalized}:${attr.array.constructor.name}`).join(',');
          schemas.set(geometry, schema);
        }
        const geometryKey = `${geometry.uuid}:${start}:${end}`;
        usedGeometry.add(geometryKey);
        let prepared = this.prepared.get(geometryKey);
        if (!prepared) {
          prepared = new THREE.BufferGeometry();
          for (const [name, attribute] of Object.entries(geometry.attributes)) prepared.setAttribute(name, attribute);
          const index = new Uint32Array(end - start);
          for (let i = start; i < end; i++) index[i - start] = geometry.index?.getX(i) ?? i;
          prepared.setIndex(new THREE.BufferAttribute(index, 1));
          this.prepared.set(geometryKey, prepared);
        }
        const colorMaterial = getColorBatchMaterial(originalMaterial);
        const baseMaterial = colorMaterial ?? originalMaterial;
        const material = allowShear ? getShearedBatchMaterial(baseMaterial)! : baseMaterial;
        const key = `${material.uuid}:${object.castShadow}:${object.receiveShadow}:${object.renderOrder}:${object.layers.mask}:${object.frustumCulled}:${schema}`;
        let list = entries.get(key);
        if (!list) { list = []; entries.set(key, list); }
        list.push({ source: object, geometry: prepared, material, allowShear, tint: colorMaterial ? originalMaterial as THREE.MeshStandardMaterial : undefined });
      }
    });

    const eligible = (parts: Part[] | undefined) => Boolean(parts && (parts.length >= 2 || parts.some(part => Array.isArray(part.source.material))));
    for (const [key, batch] of this.batches) {
      if (eligible(entries.get(key))) continue;
      this.group.remove(batch.mesh); batch.mesh.dispose(); this.batches.delete(key);
    }
    for (const [key, parts] of entries) {
      if (!eligible(parts)) continue;
      let batch = this.batches.get(key);
      if (batch && (batch.bindings.length !== parts.length || batch.bindings.some((binding, i) =>
        binding.source !== parts[i].source || binding.geometry !== parts[i].geometry))) {
        this.group.remove(batch.mesh); batch.mesh.dispose(); batch = undefined;
      }
      if (!batch) {
        const geometries = [...new Set(parts.map(part => part.geometry))];
        const vertices = geometries.reduce((sum, geo) => sum + geo.attributes.position.count, 0);
        const indices = geometries.reduce((sum, geo) => sum + geo.index!.count, 0);
        const mesh = new THREE.BatchedMesh(2 ** Math.ceil(Math.log2(parts.length)), vertices, indices, parts[0].material);
        const source = parts[0].source;
        mesh.castShadow = source.castShadow; mesh.receiveShadow = source.receiveShadow;
        mesh.renderOrder = source.renderOrder; mesh.layers.mask = this.originalLayers.get(source) ?? source.layers.mask;
        mesh.frustumCulled = false;
        mesh.perObjectFrustumCulled = source.frustumCulled && !parts[0].allowShear;
        mesh.sortObjects = Boolean(parts[0].material.transparent);
        mesh.raycast = () => {};
        const ids = new Map(geometries.map(geo => [geo, mesh.addGeometry(geo)]));
        batch = { mesh, bindings: [], visibleCount: 0 };
        for (const part of parts) {
          const id = mesh.addInstance(ids.get(part.geometry)!);
          batch.bindings.push({ source: part.source, geometry: part.geometry, id, initialized: false, enabled: null, allowShear: part.allowShear });
        }
        cacheBatchedDrawList(mesh);
        this.batches.set(key, batch); this.group.add(mesh);
      }
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i], binding = batch.bindings[i];
        if (part.tint) {
          const { r, g, b } = part.tint.color;
          tint.set(r, g, b, getPackedBatchSurface(part.tint));
          if (!binding.color?.equals(tint)) {
            batch.mesh.setColorAt(binding.id, tint);
            if (binding.color) binding.color.copy(tint); else binding.color = tint.clone();
          }
        }
        if (!this.originalLayers.has(part.source)) this.originalLayers.set(part.source, part.source.layers.mask);
        part.source.layers.mask = 0;
      }
    }
    for (const [key, geometry] of this.prepared) {
      if (usedGeometry.has(key)) continue;
      geometry.dispose(); this.prepared.delete(key);
    }
    const sources = new Map<THREE.Mesh, Source>(), branches = new Map<THREE.Object3D, Branch>();
    for (const batch of this.batches.values()) {
      batch.visibleCount = 0;
      for (const binding of batch.bindings) {
        if (binding.enabled) batch.visibleCount++;
        let source = sources.get(binding.source);
        if (!source) {
          let branchRoot: THREE.Object3D = binding.source;
          while (branchRoot.parent && branchRoot.parent !== root) branchRoot = branchRoot.parent;
          const direct = binding.source.parent === branchRoot;
          source = this.sources.get(binding.source) ?? { mesh: binding.source, bindings: [], world: new THREE.Matrix4(), initialized: false, safe: true, direct, allowShear: binding.allowShear };
          source.direct = direct;
          if (source.allowShear !== binding.allowShear) source.initialized = false;
          source.allowShear = binding.allowShear;
          source.enabled = undefined;
          source.bindings = []; sources.set(binding.source, source);
          let branch = branches.get(branchRoot);
          if (!branch) { branch = { root: branchRoot, sources: [], visible: null, staticSettled: false }; branches.set(branchRoot, branch); }
          branch.sources.push(source);
        }
        source.bindings.push({ batch, binding });
      }
    }
    this.sources = sources; this.branches = [...branches.values()];
  }

  update() {
    const root = this.root;
    let visible = Boolean(root);
    for (let parent: THREE.Object3D | null = root; parent; parent = parent.parent) if (!parent.visible) { visible = false; break; }
    this.group.visible = visible;
    if (!root || !visible) return;
    this.epoch++; this.markVisible(root);
    const moved = !this.groupWorld.equals(this.group.matrixWorld);
    if (moved) this.inverse.copy(this.group.matrixWorld).invert();
    this.groupWorld.copy(this.group.matrixWorld);
    const isIdentity = IDENTITY_MAT.equals(this.group.matrixWorld);
    for (const branch of this.branches) {
      const branchVisible = branch.root.parent === root && branch.root.visible;
      if (!branchVisible && branch.visible === false) continue;
      if (branchVisible && branch.visible === true && branch.staticSettled && !moved && branch.root.userData.staticBranch === true) continue;
      const wasHidden = branch.visible !== true;
      branch.visible = branchVisible;
      if (branchVisible) this.markVisible(branch.root);
      let allSettled = branchVisible && branch.root.userData.staticBranch === true;
      for (const source of branch.sources) {
        const visible = branchVisible && source.mesh.visible && (source.direct ||
          (source.mesh.parent !== null && this.visibleWithinRoot(source.mesh.parent)));
        const changed = visible && (!source.initialized || !source.world.equals(source.mesh.matrixWorld));
        if (changed) {
          source.world.copy(source.mesh.matrixWorld); source.initialized = true;
          source.safe = batchableTransform(source.world, source.allowShear);
        }
        const enabled = visible && source.safe;
        if (visible) {
          const targetMask = source.safe ? 0 : this.originalLayers.get(source.mesh)!;
          if (source.mesh.layers.mask !== targetMask) source.mesh.layers.mask = targetMask;
        }
        if (!changed && !moved && source.enabled === enabled) continue;
        if (wasHidden && !enabled) { allSettled = false; }
        source.enabled = enabled;
        let transformed = false;
        for (const { batch, binding } of source.bindings) {
          if (binding.enabled !== enabled) {
            batch.mesh.setVisibleAt(binding.id, enabled);
            batch.visibleCount += enabled ? 1 : binding.enabled ? -1 : 0;
            binding.enabled = enabled;
          }
          if (!enabled) continue;
          if (!binding.initialized || changed || moved) {
            if (!transformed) {
              if (isIdentity) this.local.copy(source.world);
              else this.local.multiplyMatrices(this.inverse, source.world);
              transformed = true;
            }
            batch.mesh.setMatrixAt(binding.id, this.local); binding.initialized = true;
          }
        }
      }
      branch.staticSettled = allSettled;
    }
    for (const batch of this.batches.values()) {
      batch.mesh.matrixWorld.copy(this.group.matrixWorld);
      batch.mesh.visible = batch.visibleCount > 0;
    }
  }

  dispose() {
    this.restoreLayers();
    for (const batch of this.batches.values()) batch.mesh.dispose();
    for (const geometry of this.prepared.values()) geometry.dispose();
    this.batches.clear(); this.prepared.clear(); this.sources.clear(); this.branches = [];
    this.visibility = new WeakMap(); this.group.clear(); this.root = null;
    this.structure = null;
  }

  private restoreLayers() { for (const [source, layers] of this.originalLayers) source.layers.mask = layers; this.originalLayers.clear(); }
  private markVisible(object: THREE.Object3D): void {
    const cached = this.visibility.get(object);
    if (cached) { cached.epoch = this.epoch; cached.visible = true; }
    else this.visibility.set(object, { epoch: this.epoch, visible: true });
  }
  private visibleWithinRoot(object: THREE.Object3D): boolean {
    const cached = this.visibility.get(object);
    if (cached?.epoch === this.epoch) return cached.visible;
    const visible = object.visible && Boolean(object.parent && this.visibleWithinRoot(object.parent));
    if (cached) { cached.epoch = this.epoch; cached.visible = visible; }
    else this.visibility.set(object, { epoch: this.epoch, visible });
    return visible;
  }
}

function batchableTransform(matrix: THREE.Matrix4, allowShear = false) {
  const m = matrix.elements;
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) -
              m[1] * (m[4] * m[10] - m[8] * m[6]) +
              m[2] * (m[4] * m[9] - m[8] * m[5]);
  if (det <= 0) return false;
  if (allowShear) return Number.isFinite(det) && det > 1e-10;
  const xx = m[0] ** 2 + m[1] ** 2 + m[2] ** 2, yy = m[4] ** 2 + m[5] ** 2 + m[6] ** 2, zz = m[8] ** 2 + m[9] ** 2 + m[10] ** 2;
  const xy = m[0] * m[4] + m[1] * m[5] + m[2] * m[6], xz = m[0] * m[8] + m[1] * m[9] + m[2] * m[10], yz = m[4] * m[8] + m[5] * m[9] + m[6] * m[10];
  return xy * xy < xx * yy * 1e-10 && xz * xz < xx * zz * 1e-10 && yz * yz < yy * zz * 1e-10;
}
