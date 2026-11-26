import { getBuildingVisibilityDistance } from '../../../constants/rendering';
import { DEFAULT_CAMERA_ZOOM } from '../../../constants/camera';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { GameEntity } from '../../../engine/ecs/world';
import type { HouseTier, BackyardExtensionType } from '../../../types/game';
import { useGameStore } from '../../../store/useGameStore';
import { BUILDING_BLUEPRINTS } from '../../../engine/buildings/blueprints';
import type { StaticMeshPart } from './staticMeshParts';
import { getPeasantHouseExteriorParts, getPeasantHouseExteriorMaterial, getPeasantBackyardParts, PeasantHouseEffects } from './models/housing/PeasantHouseModel';
import { getHouseWorldMatrix } from './houseTransforms';
import { HouseMultiDrawBatches } from './HouseMultiDrawBatches';
import { SceneAnimationDriver } from '../performance/sceneAnimations';
export { getHouseWorldMatrix } from './houseTransforms';

const CHUNK_SIZE = 32;
const COLLIDER_GEOMETRY = new THREE.BoxGeometry(1, 1, 1);
const COLLIDER_MATERIAL = new THREE.MeshBasicMaterial({ visible: false });
const skipVisualRaycast = () => false;

export interface HouseBatch {
  key: string;
  kind: 'house' | 'yard';
  tier: HouseTier;
  backyard: BackyardExtensionType;
  buildings: GameEntity[];
  parts: StaticMeshPart[];
}

export function makeHouseBatches(buildings: GameEntity[]): HouseBatch[] {
  const batches = new Map<string, HouseBatch>();
  function add(building: GameEntity, kind: 'house' | 'yard') {
    const tier = building.houseTier || 1, backyard = building.backyardExtension || 'none';
    const matrix = getHouseWorldMatrix(building);
    const x = matrix.elements[12], z = matrix.elements[14];
    const key = `${Math.floor(x / CHUNK_SIZE)}:${Math.floor(z / CHUNK_SIZE)}:${kind}:${kind === 'house' ? tier : backyard}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { key, kind, tier, backyard, buildings: [], parts: kind === 'house' ? getPeasantHouseExteriorParts(tier, 'none') : getPeasantBackyardParts(backyard) };
      batches.set(key, batch);
    }
    batch.buildings.push(building);
  }
  for (const building of buildings) {
    add(building, 'house');
    if (building.backyardExtension && building.backyardExtension !== 'none') add(building, 'yard');
  }
  return [...batches.values()];
}

export class HouseBatchCache {
  private entities: GameEntity[] = [];
  private layouts: string[] = [];
  private batches: HouseBatch[] = [];

  get(buildings: GameEntity[]): HouseBatch[] {
    const layouts = buildings.map(building => [building.id, building.houseTier, building.backyardExtension,
      building.position?.[0], building.position?.[1], building.position?.[2],
      building.gridPosition?.[0], building.gridPosition?.[1], building.buildingWidth, building.buildingHeight,
      building.rotationAngle].join('|'));
    if (buildings.length === this.entities.length && buildings.every((building, i) =>
      building === this.entities[i] && layouts[i] === this.layouts[i])) return this.batches;
    this.entities = buildings.slice();
    this.layouts = layouts;
    this.batches = makeHouseBatches(buildings);
    return this.batches;
  }
}

function InstancePart({ part, matrices, isNight }: { part: StaticMeshPart; matrices: THREE.Matrix4[]; isNight: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.count = matrices.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }, [matrices]);
  return <instancedMesh key={matrices.length} ref={ref} args={[part.geometry, part.material, matrices.length]}
    material={getPeasantHouseExteriorMaterial(part.material, isNight)}
    castShadow={part.castShadow} receiveShadow={part.receiveShadow} matrixAutoUpdate={false} raycast={skipVisualRaycast} />;
}

function HouseBatchMeshes({ batch, isNight, onSelect }: { batch: HouseBatch; isNight: boolean; onSelect: (id: string) => void }) {
  const ref = useRef<THREE.Group>(null);
  const matrices = useMemo(() => batch.buildings.map(getHouseWorldMatrix), [batch]);
  useFrame(() => {
    if (!ref.current) return;
    const target = (window as any).__lastCameraTarget;
    if (!target) return;
    const zoom = (window as any).__lastCameraZoom || DEFAULT_CAMERA_ZOOM;
    const distance = getBuildingVisibilityDistance(zoom);
    ref.current.visible = matrices.some(matrix => (matrix.elements[12] - target[0]) ** 2 + (matrix.elements[14] - target[1]) ** 2 < distance ** 2);
  });
  return <group ref={ref}>
    {batch.parts.map((part, i) => <InstancePart key={i} part={part} matrices={matrices} isNight={isNight} />)}
    {batch.kind === 'house' && <HouseColliders buildings={batch.buildings} onSelect={onSelect} />}
  </group>;
}

function HouseColliders({ buildings, onSelect }: { buildings: GameEntity[]; onSelect: (id: string) => void }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const bp = BUILDING_BLUEPRINTS.peasant_house;
    const local = new THREE.Matrix4().compose(new THREE.Vector3(0, Math.max(1, bp.height * 0.35), 0),
      new THREE.Quaternion(), new THREE.Vector3(bp.width * 0.98, Math.max(2.4, bp.height * 0.8), bp.height * 0.98));
    buildings.forEach((b, i) => mesh.setMatrixAt(i, getHouseWorldMatrix(b).multiply(local)));
    mesh.count = buildings.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }, [buildings]);
  function select(event: ThreeEvent<MouseEvent>) {
    if (event.button !== 0 || event.instanceId === undefined) return;
    const building = buildings[event.instanceId];
    if (!building) return;
    event.stopPropagation();
    onSelect(building.id);
  }
  if (!buildings.length) return null;
  return <instancedMesh key={buildings.length} ref={ref} args={[COLLIDER_GEOMETRY, COLLIDER_MATERIAL, buildings.length]}
    matrixAutoUpdate={false} onPointerDown={select} onClick={select} />;
}

function HouseColliderChunk({ batch, onSelect }: { batch: HouseBatch; onSelect: (id: string) => void }) {
  const ref = useRef<THREE.Group>(null);
  const matrices = useMemo(() => batch.buildings.map(getHouseWorldMatrix), [batch]);
  useFrame(() => {
    if (!ref.current) return;
    const target = (window as any).__lastCameraTarget;
    if (!target) return;
    const distance = getBuildingVisibilityDistance((window as any).__lastCameraZoom || DEFAULT_CAMERA_ZOOM);
    ref.current.visible = matrices.some(matrix => (matrix.elements[12] - target[0]) ** 2 + (matrix.elements[14] - target[1]) ** 2 < distance ** 2);
  });
  return <group ref={ref}><HouseColliders buildings={batch.buildings} onSelect={onSelect} /></group>;
}

function HouseMultiDrawRenderer({ batches, isNight, onSelect }: { batches: HouseBatch[]; isNight: boolean; onSelect: (id: string) => void }) {
  const ref = useRef<THREE.Group>(null);
  const meshes = useMemo(() => new HouseMultiDrawBatches(), []);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    meshes.sync(batches, false);
    meshes.update((window as any).__lastCameraTarget, (window as any).__lastCameraZoom || DEFAULT_CAMERA_ZOOM);
    root.add(meshes.group);
    return () => { root.remove(meshes.group); meshes.dispose(); };
  }, [meshes, batches]);
  useLayoutEffect(() => { meshes.setNight(isNight); }, [meshes, isNight, batches]);
  useFrame(() => meshes.update((window as any).__lastCameraTarget, (window as any).__lastCameraZoom || DEFAULT_CAMERA_ZOOM));
  return <group ref={ref} dispose={null}>
    {batches.filter(batch => batch.kind === 'house').map(batch => <HouseColliderChunk key={batch.key} batch={batch} onSelect={onSelect} />)}
  </group>;
}

function HouseEffects({ buildings }: { buildings: GameEntity[] }) {
  const groups = useRef(new Map<string, THREE.Group>());
  useFrame(() => {
    const target = (window as any).__lastCameraTarget;
    if (!target) return;
    const zoom = (window as any).__lastCameraZoom || DEFAULT_CAMERA_ZOOM;
    const distance = getBuildingVisibilityDistance(zoom);
    const distanceSquared = distance * distance;
    for (const group of groups.current.values()) {
      const matrix = group.matrix.elements;
      group.visible = (matrix[12] - target[0]) ** 2 + (matrix[14] - target[1]) ** 2 < distanceSquared;
    }
  });
  return <group raycast={skipVisualRaycast}>{buildings.map(building => <group key={building.id} name="house-effects" ref={group => {
    if (group) groups.current.set(building.id, group);
    else groups.current.delete(building.id);
  }} matrix={getHouseWorldMatrix(building)} matrixAutoUpdate={false}>
    <PeasantHouseEffects buildingId={building.id} tier={building.houseTier || 1} backyard={building.backyardExtension || 'none'} />
  </group>)}</group>;
}

export function InstancedHousesRenderer({ buildings, onSelect }: { buildings: GameEntity[]; onSelect: (id: string) => void }) {
  const gl = useThree(state => state.gl);
  const multiDraw = gl.extensions?.has('WEBGL_multi_draw') ?? false;
  const batchCache = useMemo(() => new HouseBatchCache(), []);
  const batches = useMemo(() => batchCache.get(buildings), [buildings, batchCache]);
  const isNight = useGameStore(state => (state.time?.hour ?? 12) >= 20 || (state.time?.hour ?? 12) < 6);
  return <group>
    <SceneAnimationDriver />
    {multiDraw ? <HouseMultiDrawRenderer batches={batches} isNight={isNight} onSelect={onSelect} />
      : batches.map(batch => <HouseBatchMeshes key={batch.key} batch={batch} isNight={isNight} onSelect={onSelect} />)}
    <HouseEffects buildings={buildings} />
  </group>;
}
