import { getBuildingVisibilityDistance } from '../../constants/rendering';
import { DEFAULT_CAMERA_ZOOM } from '../../constants/camera';
import { useRef, memo, useState, useMemo, useEffect, useLayoutEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { buildingEntities } from '../../engine/ecs/world';
import type { GameEntity } from '../../engine/ecs/world';
import { BUILDING_BLUEPRINTS } from '../../engine/buildings/blueprints';
import { useGameStore } from '../../store/useGameStore';
import {
  TentModel,
  LumberjackHutModel,
  CampfireModel,
  PeasantHouseModel,
  MarketModel,
  ManorModel,
  StockpileModel,
  WheatFarmModel,
  WindmillModel,
  BakeryModel,
  BreweryModel,
  BarracksModel,
  WoodenWallModel,
  WoodenGateModel,
  StoneWallModel,
  ConstructionScaffold,
  DemolitionHUD,
  FishermansHutModel,
  ForagersHutModel,
  HuntersHutModel,
  IronMineModel,
  StoneQuarryModel,
  ClayPitModel,
  SaltWorksModel,
  CharcoalKilnModel,
  IronSmelterModel,
  StonecutterModel,
  BrickworksModel,
  SawmillModel,
  WeaversWorkshopModel,
  ForestersHutModel,
  WoodenChurchModel,
  TavernModel,
  HitchingPostModel,
  TradingPostModel,
} from './buildings/models';
import { InstancedWallsRenderer } from './buildings/InstancedWallsRenderer';
import { InstancedHousesRenderer } from './buildings/InstancedHousesRenderer';
import { useHiddenGroupCulling } from './performance/hiddenGroupCulling';
import { useBuildingMeshBatches } from './buildings/useBuildingMeshBatches';
import { SceneAnimationDriver } from './performance/sceneAnimations';

const STATIC_BUILDING_TYPES = new Set([
  'tent', 'market', 'stockpile', 'wheat_farm', 'wooden_wall', 'wooden_gate', 'stone_wall',
  'stonecutter', 'sawmill',
]);
const STATIC_BUILDING_USER_DATA = { staticBranch: true };

const UNIT_BOX_GEO = new THREE.BoxGeometry(1, 1, 1);
const SELECT_RING_GEO = new THREE.RingGeometry(0.52, 0.6, 32);
const SELECT_RING_MAT = new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.8, side: THREE.DoubleSide });
const INVISIBLE_MAT = new THREE.MeshBasicMaterial({ visible: false });
const skipVisualRaycast = () => false;

interface BuildingFrameState {
  groupRef: React.RefObject<THREE.Group | null>;
  centerX: number;
  centerZ: number;
  syncProgress?: () => void;
}
const _buildingFrameStates = new Map<string, BuildingFrameState>();
let buildingFrameVersion = 0;

export function clearBuildingFrameStates() {
  _buildingFrameStates.clear();
  buildingFrameVersion++;
}

export function BuildingsRenderer() {
  const selectedEntityId = useGameStore((state) => state.selectedEntityId);
  const setSelectedEntityId = useGameStore((state) => state.setSelectedEntityId);
  const buildingVersion = useGameStore((state) => state.buildingVersion);
  const isStrategicView = useGameStore((state) => state.isStrategicView);
  const [batchRevision, setBatchRevision] = useState(0);
  const buildingsRootRef = useRef<THREE.Group>(null);
  useHiddenGroupCulling(buildingsRootRef);
  const syncMeshBatches = useBuildingMeshBatches(buildingsRootRef);

  const { completedWoodenWalls, completedStoneWalls, completedHouses, standardBuildings } = useMemo(() => {
    const wooden: GameEntity[] = [];
    const stone: GameEntity[] = [];
    const standard: GameEntity[] = [];
    const houses: GameEntity[] = [];

    for (const b of buildingEntities) {
      const isSelected = selectedEntityId === b.id;
      const isCompleted = Boolean(b.isCompleted || (b.constructionProgress || 0) >= 100);
      const isDemolishing = Boolean(b.isDemolishing);

      if (b.buildingType === 'wooden_wall' && isCompleted && !isSelected && !isDemolishing) {
        wooden.push(b);
      } else if (b.buildingType === 'stone_wall' && isCompleted && !isSelected && !isDemolishing) {
        stone.push(b);
      } else if (b.buildingType === 'peasant_house' && isCompleted && !isSelected && !isDemolishing && !b.pendingHouseTier && !b.pendingBackyardExtension) {
        houses.push(b);
      } else {
        standard.push(b);
      }
    }
    return {
      completedWoodenWalls: wooden,
      completedStoneWalls: stone,
      completedHouses: houses,
      standardBuildings: standard,
    };
  }, [buildingVersion, selectedEntityId, batchRevision]);

  const statesArrayRef = useRef<BuildingFrameState[]>([]);
  const lastStatesVersion = useRef(-1);

  useFrame(() => {
    if (completedHouses.some(b => b.isDemolishing || !(b.isCompleted || (b.constructionProgress || 0) >= 100) || b.pendingHouseTier || b.pendingBackyardExtension)) {
      setBatchRevision(value => value + 1);
    }
    const camTarget = (window as any).__lastCameraTarget;
    const zoom = (window as any).__lastCameraZoom || DEFAULT_CAMERA_ZOOM;
    const maxDist = getBuildingVisibilityDistance(zoom);
    const maxDistSq = maxDist * maxDist;

    if (buildingFrameVersion !== lastStatesVersion.current) {
      statesArrayRef.current = Array.from(_buildingFrameStates.values());
      lastStatesVersion.current = buildingFrameVersion;
    }
    const states = statesArrayRef.current;
    if (states.length === 0) return;

    for (let i = 0; i < states.length; i++) {
      const s = states[i];
      if (!s?.groupRef.current) continue;
      s.syncProgress?.();

      if (camTarget) {
        const distSq = (s.centerX - camTarget[0]) ** 2 + (s.centerZ - camTarget[1]) ** 2;
        const isVisible = distSq < maxDistSq;
        if (s.groupRef.current.visible !== isVisible) {
          s.groupRef.current.visible = isVisible;
        }
      }
    }
  });

  return (
    <group ref={buildingsRootRef} visible={!isStrategicView}>
      <SceneAnimationDriver />
      <InstancedWallsRenderer
        woodenWalls={completedWoodenWalls}
        stoneWalls={completedStoneWalls}
        onSelect={setSelectedEntityId}
      />
      <InstancedHousesRenderer buildings={completedHouses} onSelect={setSelectedEntityId} />
      {standardBuildings.map((building) => (
        <Building3DMemo
          key={`${building.id}_${building.gridPosition?.[0] ?? 0}_${building.gridPosition?.[1] ?? 0}_${building.position?.[0] ?? 0}`}
          building={building}
          isSelected={selectedEntityId === building.id}
          onSelect={setSelectedEntityId}
          onModelCommit={syncMeshBatches}
        />
      ))}
    </group>
  );
}

function Building3D({
  building,
  isSelected,
  onSelect,
  onModelCommit,
}: {
  building: GameEntity;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onModelCommit: () => void;
}) {
  const pos = building.position || [0, 0, 0];
  const width = building.buildingWidth || 1;
  const height = building.buildingHeight || 1;
  const [completed, setCompleted] = useState(() => Boolean(building.isCompleted || (building.constructionProgress || 0) >= 100));
  const progress = building.constructionProgress || 0;
  const type = building.buildingType || 'peasant_house';
  const houseFloorView = useGameStore((state) => state.houseFloorView);

  const groupRef = useRef<THREE.Group>(null);
  const roofRef = useRef<THREE.Group>(null);
  const interiorRef = useRef<THREE.Group>(null);
  useHiddenGroupCulling(groupRef);
  const progressTextRef = useRef<HTMLSpanElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);

  const isNight = useGameStore((state) => {
    const h = state.time?.hour ?? 12;
    return h >= 20 || h < 6;
  });
  const isLightOn = isNight && completed;
  const isWorking = !isNight && completed;
  useLayoutEffect(onModelCommit);

  const [centerX, centerZ] = useMemo(() => {
    const bx = building.gridPosition ? building.gridPosition[0] : pos[0] - width / 2;
    const bz = building.gridPosition ? building.gridPosition[1] : pos[2] - height / 2;
    const bWidth = building.buildingWidth || width || 2;
    const bHeight = building.buildingHeight || height || 2;
    return [bx + bWidth / 2, bz + bHeight / 2];
  }, [building.gridPosition, pos, width, height, building.buildingWidth, building.buildingHeight]);

  const completedRef = useRef(completed);
  completedRef.current = completed;
  const isSelectedRef = useRef(isSelected);
  isSelectedRef.current = isSelected;

  const frameStateRef = useRef<BuildingFrameState | null>(null);
  if (!frameStateRef.current) {
    frameStateRef.current = {
      groupRef,
      centerX,
      centerZ,
      syncProgress: () => {
        const isDone = completedRef.current;
        if (isDone && building.isCompleted && !building.isDemolishing && !isSelectedRef.current) return;
        if (isDone && !building.isCompleted) {
          setCompleted(false);
          return;
        }
        if (!isDone && (building.isCompleted || (building.constructionProgress || 0) >= 100)) {
          setCompleted(true);
          return;
        }
        if (building.isDemolishing && progressTextRef.current && progressBarRef.current) {
          const curProg = Math.round(building.demolitionProgress || 0);
          progressTextRef.current.innerText = `${curProg}%`;
          progressBarRef.current.style.background = `conic-gradient(#f3eee2 ${curProg}%, #f3eee238 0)`;
        } else if (!isDone && progressTextRef.current && progressBarRef.current) {
          const curProg = Math.round(building.constructionProgress || 0);
          progressTextRef.current.innerText = `${curProg}%`;
          progressBarRef.current.style.background = `conic-gradient(#f3eee2 ${curProg}%, #f3eee238 0)`;
        }
      },
    };
  }
  frameStateRef.current.centerX = centerX;
  frameStateRef.current.centerZ = centerZ;

  useEffect(() => {
    _buildingFrameStates.set(building.id, frameStateRef.current!);
    buildingFrameVersion++;
    return () => {
      _buildingFrameStates.delete(building.id);
      buildingFrameVersion++;
    };
  }, [building.id]);

  useEffect(() => {
    if (roofRef.current) roofRef.current.visible = !isSelected;
    if (interiorRef.current) interiorRef.current.visible = isSelected && (type !== 'peasant_house' || (building.houseTier || 1) === 1 || houseFloorView === 1);
  }, [isSelected, type, building.houseTier, houseFloorView, completed]);

  const posY = pos[1] !== undefined ? pos[1] : 0.05;

  useEffect(() => {
    if (groupRef.current) {
      const px = building.position ? building.position[0] : (building.gridPosition ? building.gridPosition[0] + width / 2 : pos[0]);
      const py = posY;
      const pz = building.position ? building.position[2] : (building.gridPosition ? building.gridPosition[1] + height / 2 : pos[2]);
      groupRef.current.position.set(px, py, pz);
      if (completed) {
        groupRef.current.matrixAutoUpdate = false;
      }
      groupRef.current.updateMatrix();
    }
  }, [
    building.position?.[0],
    building.position?.[1],
    building.position?.[2],
    building.gridPosition?.[0],
    building.gridPosition?.[1],
    posY,
    width,
    height,
    completed,
  ]);

  function renderBuildingModel() {
    switch (type) {
      case 'tent':
        return <TentModel isLightOn={isLightOn} roofRef={roofRef} />;
      case 'lumberjack_hut':
        return <LumberjackHutModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'campfire':
        return <CampfireModel />;
      case 'hitching_post':
        return <HitchingPostModel isLightOn={isLightOn} building={building} roofRef={roofRef} />;
      case 'peasant_house':
        return (
          <PeasantHouseModel
            buildingId={building.id}
            isLightOn={isLightOn}
            roofRef={roofRef}
            interiorRef={interiorRef}
            tier={building.houseTier || 1}
            backyard={building.backyardExtension || 'none'}
            selected={isSelected}
            floorView={houseFloorView}
          />
        );
      case 'market':
        return <MarketModel roofRef={roofRef} />;
      case 'manor':
        return <ManorModel buildingId={building.id} isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'stockpile':
        return <StockpileModel isLightOn={isLightOn} roofRef={roofRef} />;
      case 'wheat_farm':
        return <WheatFarmModel building={building} />;
      case 'windmill':
        return <WindmillModel isWorking={isWorking} />;
      case 'bakery':
        return <BakeryModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'brewery':
        return <BreweryModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} />;
      case 'barracks':
        return <BarracksModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'wooden_wall':
        return <WoodenWallModel />;
      case 'wooden_gate':
        return <WoodenGateModel />;
      case 'stone_wall':
        return <StoneWallModel />;
      case 'fishermans_hut':
        return <FishermansHutModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'foragers_hut':
        return <ForagersHutModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'hunters_hut':
        return <HuntersHutModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'iron_mine':
        return <IronMineModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} />;
      case 'stone_quarry':
        return <StoneQuarryModel isLightOn={isLightOn} roofRef={roofRef} />;
      case 'clay_pit':
        return <ClayPitModel isLightOn={isLightOn} roofRef={roofRef} />;
      case 'salt_works':
        return <SaltWorksModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} />;
      case 'charcoal_kiln':
        return <CharcoalKilnModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} />;
      case 'iron_smelter':
        return <IronSmelterModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} />;
      case 'stonecutter':
        return <StonecutterModel isLightOn={isLightOn} roofRef={roofRef} />;
      case 'brickworks':
        return <BrickworksModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} />;
      case 'sawmill':
        return <SawmillModel isLightOn={isLightOn} roofRef={roofRef} />;
      case 'weavers_workshop':
        return <WeaversWorkshopModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'foresters_hut':
        return <ForestersHutModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'wooden_church':
        return <WoodenChurchModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'tavern':
        return <TavernModel isLightOn={isLightOn} isWorking={isWorking} roofRef={roofRef} interiorRef={interiorRef} />;
      case 'trading_post':
        return <TradingPostModel isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
      default:
        return <PeasantHouseModel buildingId={building.id} isLightOn={isLightOn} roofRef={roofRef} interiorRef={interiorRef} />;
    }
  }

  const bp = type ? (BUILDING_BLUEPRINTS as any)[type] : null;
  const baseW = bp?.width || width;
  const baseH = bp?.height || height;
  const rotationAngle = building.rotationAngle || 0;

  return (
    <group
      ref={groupRef}
      userData={completed && !isSelected && !building.isDemolishing && type && STATIC_BUILDING_TYPES.has(type) ? STATIC_BUILDING_USER_DATA : undefined}
      position={[
        building.position ? building.position[0] : (building.gridPosition ? building.gridPosition[0] + width / 2 : pos[0]),
        posY,
        building.position ? building.position[2] : (building.gridPosition ? building.gridPosition[1] + height / 2 : pos[2]),
      ]}
      rotation={[0, rotationAngle, 0]}
    >
      <group raycast={skipVisualRaycast}>
        {completed ? (
          renderBuildingModel()
        ) : (
          <>
            {(building.pendingHouseTier || building.pendingBackyardExtension) && renderBuildingModel()}
            <ConstructionScaffold
              type={type}
              width={baseW}
              height={baseH}
              progress={progress}
              isUpgrade={Boolean(building.pendingHouseTier || building.pendingBackyardExtension)}
              progressTextRef={progressTextRef}
              progressBarRef={progressBarRef}
            />
          </>
        )}
      </group>

        <mesh
          position={[0, Math.max(1.0, baseH * 0.35), 0]}
          geometry={UNIT_BOX_GEO}
          material={INVISIBLE_MAT}
          scale={[baseW * 0.98, Math.max(2.4, baseH * 0.8), baseH * 0.98]}
          onPointerDown={(e) => {
            if (e.button === 0) {
              e.stopPropagation();
              onSelect(building.id);
            }
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(building.id);
          }}
        />

        {completed && building.isDemolishing && (
          <DemolitionHUD
            demolitionProgress={building.demolitionProgress || 0}
            progressTextRef={progressTextRef}
            progressBarRef={progressBarRef}
          />
        )}

        {isSelected && (
          <mesh
            position={[0, 0.008, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            geometry={SELECT_RING_GEO}
            material={SELECT_RING_MAT}
            scale={[Math.min(width, height), Math.min(width, height), 1]}
          />
        )}
    </group>
  );
}

const Building3DMemo = memo(Building3D, (prev, next) => {
  return (
    prev.building.id === next.building.id &&
    prev.isSelected === next.isSelected &&
    prev.building.buildingType === next.building.buildingType &&
    prev.building.rotationAngle === next.building.rotationAngle &&
    prev.building.buildingWidth === next.building.buildingWidth &&
    prev.building.buildingHeight === next.building.buildingHeight &&
    prev.building.isCompleted === next.building.isCompleted &&
    prev.building.constructionProgress === next.building.constructionProgress &&
    prev.building.houseTier === next.building.houseTier &&
    prev.building.backyardExtension === next.building.backyardExtension &&
    prev.building.pendingHouseTier === next.building.pendingHouseTier &&
    prev.building.pendingBackyardExtension === next.building.pendingBackyardExtension &&
    prev.building.isDemolishing === next.building.isDemolishing &&
    prev.building.mulesCount === next.building.mulesCount &&
    prev.building.gridPosition?.[0] === next.building.gridPosition?.[0] &&
    prev.building.gridPosition?.[1] === next.building.gridPosition?.[1] &&
    prev.building.position?.[0] === next.building.position?.[0] &&
    prev.building.position?.[1] === next.building.position?.[1] &&
    prev.building.position?.[2] === next.building.position?.[2]
  );
});
