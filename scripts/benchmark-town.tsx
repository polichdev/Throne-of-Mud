import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Vector3, type OrthographicCamera } from 'three';
import { GameCanvas } from '../src/components/canvas/GameCanvas';
import { ErrorBoundary } from '../src/components/common/ErrorBoundary';
import { BottomActionBar } from '../src/components/ui/BottomActionBar';
import { TopHUD } from '../src/components/ui/TopHUD';
import { HOUSE_TIERS_CONFIG } from '../src/constants/housing';
import { FOLIAGE_PAGING, getBuildingVisibilityDistance } from '../src/constants/rendering';
import { SIMULATION } from '../src/constants/simulation';
import { DEFAULT_MAP_SEED, MAP_SIZE, STARTING_UNIT_CONFIG } from '../src/constants/world';
import { BUILDING_BLUEPRINTS } from '../src/engine/buildings/blueprints';
import { world, type GameEntity } from '../src/engine/ecs/world';
import { GridMap } from '../src/engine/grid/GridMap';
import { useGameStore } from '../src/store/useGameStore';
import type { BuildingType } from '../src/types/game';
import '../src/index.css';

const TARGET_FPS = 160;
const FRAME_BUDGET_MS = 1000 / TARGET_FPS;
const WARMUP_MS = 10_000;
const MEASURE_MS = 30_000;
const ROW_SIZE = 10;
const PLOT_STEP = 6;
const TOWN_SIZE = ROW_SIZE * PLOT_STEP;
const zoom = () => Math.min(24, innerWidth / 64, innerHeight / 44);
const WORKPLACES: BuildingType[] = [
  'bakery', 'brewery', 'sawmill', 'wooden_church', 'windmill', 'barracks',
  'weavers_workshop', 'tavern', 'brickworks', 'stonecutter', 'campfire',
];

interface Metrics {
  calls: number;
  triangles: number;
  cpuFrameMs: number;
  cpuRenderMs: number;
  gpuMs: number | null;
  multiDrawSupported: boolean;
}

declare global {
  interface Window {
    __renderMetrics?: Metrics;
    __townBenchmark?: ReturnType<typeof summarize> | { error: string };
  }
}

function makeTown() {
  const grid = new GridMap(MAP_SIZE, MAP_SIZE, DEFAULT_MAP_SEED);
  useGameStore.getState().initWorld(grid, { playerRegionId: 0, playerSpawnPoint: [40, 35], botCount: 0 });
  for (const entity of [...world.entities]) {
    if (entity.isBuilding && entity.gridPosition) {
      grid.clearBuilding(...entity.gridPosition, entity.buildingWidth ?? 1, entity.buildingHeight ?? 1);
    }
    if (entity.isBuilding || entity.isCharacter) world.remove(entity);
  }

  let origin: [number, number] | undefined;
  search: for (let z = 28; z <= 108; z += 4) {
    for (let x = 24; x <= 60; x += 4) {
      let dry = true;
      for (let dz = 0; dz < TOWN_SIZE && dry; dz++) {
        for (let dx = 0; dx < TOWN_SIZE; dx++) {
          if (grid.getTile(x + dx, z + dz)?.terrain === 'water') { dry = false; break; }
        }
      }
      if (dry) { origin = [x, z]; break search; }
    }
  }
  if (!origin) throw new Error('The benchmark could not find a dry town site.');
  const [originX, originZ] = origin;
  const center: [number, number] = [originX + TOWN_SIZE / 2, originZ + TOWN_SIZE / 2];
  const buildings: GameEntity[] = [];
  const villagers: { entity: GameEntity; left: number; right: number; row: number }[] = [];
  const regionId = useGameStore.getState().playerRegionId;
  for (let row = 0; row < ROW_SIZE; row++) {
    for (let col = 0; col < ROW_SIZE; col++) {
      const index = row * ROW_SIZE + col;
      const type = index % 4 === 0 ? WORKPLACES[(index / 4) % WORKPLACES.length] : 'peasant_house';
      const { width, height, health } = BUILDING_BLUEPRINTS[type];
      const x = originX + col * PLOT_STEP;
      const z = originZ + row * PLOT_STEP;
      const id = `benchmark-building-${index}`;
      const y = grid.occupyForBuilding(x, z, width, height, id);
      const tier = ([1, 2, 3] as const)[index % 3];
      const yards = HOUSE_TIERS_CONFIG[tier].allowedExtensions;
      const entity = world.add({
        id, isBuilding: true, buildingType: type, isCompleted: true, constructionProgress: 100,
        buildingWidth: width, buildingHeight: height, buildingHealth: health, maxBuildingHealth: health,
        gridPosition: [x, z], position: [x + width / 2, y, z + height / 2], factionId: 'player', regionId,
        ...(type === 'peasant_house' ? { houseTier: tier, backyardExtension: yards[index % yards.length] } : {}),
      });
      buildings.push(entity);
    }
    const z = originZ + row * PLOT_STEP + PLOT_STEP - 1;
    for (let offset = 0; offset < TOWN_SIZE; offset++) grid.paveRoad(originX + offset, z);
    for (let i = 0; i < ROW_SIZE / 2; i++) {
      const index = villagers.length;
      const left = originX + i * PLOT_STEP * 2 + 1;
      const right = left + 8;
      const x = left + (index % 8);
      const id = `benchmark-villager-${index}`;
      const entity = world.add({
        id, name: `Villager ${index + 1}`, isCharacter: true, characterClass: 'peasant', factionId: 'player', regionId,
        position: [x + 0.5, grid.getTile(x, z)?.height ?? 0, z + 0.5], gridPosition: [x, z], path: [[right, z]],
        moveSpeed: STARTING_UNIT_CONFIG.defaultMoveSpeed, needs: { ...STARTING_UNIT_CONFIG.defaultPlayerNeeds },
        currentJob: { id: `walk-${id}`, type: 'wander', progress: 0, totalWork: 0 },
      });
      villagers.push({ entity, left, right, row: z });
    }
  }

  useGameStore.setState(({ time, regions }) => ({
    gameMode: 'playing', cameraFocusTarget: center, cameraAngleTarget: 0, playerSpawnPoint: center,
    cameraZoomTarget: zoom(),
    time: { ...time, season: 'Summer', month: 'June', monthIndex: 3, isWeatherLocked: true },
    regions: regions.map(region => region.id === regionId ? { ...region, campPosition: center } : region),
  }));
  useGameStore.getState().setTimeOfDay(14);
  return { grid, center, buildings, villagers };
}

type Town = ReturnType<typeof makeTown>;

function percentile(values: number[], percentile: number) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * percentile) - 1)];
}

function summarize(frames: number[], samples: Metrics[], visibleBuildings: number, visibleVillagers: number, canvas: HTMLCanvasElement) {
  const mean = frames.reduce((sum, frame) => sum + frame, 0) / frames.length;
  const p99 = percentile(frames, 0.99);
  const gpuSamples = samples.flatMap(({ gpuMs }) => gpuMs === null ? [] : [gpuMs]);
  const viewport = { width: canvas.width, height: canvas.height };
  return {
    meets160Fps: mean <= FRAME_BUDGET_MS && p99 <= FRAME_BUDGET_MS && visibleBuildings === 100 && visibleVillagers === 50,
    visibleBuildings, visibleVillagers, viewport,
    frames: frames.length, averageFps: 1000 / mean, p95FrameMs: percentile(frames, 0.95), p99FrameMs: p99,
    worstFrameMs: Math.max(...frames), overBudgetPercent: frames.filter(frame => frame > FRAME_BUDGET_MS).length * 100 / frames.length,
    p95CpuFrameMs: percentile(samples.map(sample => sample.cpuFrameMs), 0.95),
    p95CpuRenderMs: percentile(samples.map(sample => sample.cpuRenderMs), 0.95),
    p95GpuMs: gpuSamples.length ? percentile(gpuSamples, 0.95) : null,
    medianDrawCalls: percentile(samples.map(sample => sample.calls), 0.5),
    medianTriangles: percentile(samples.map(sample => sample.triangles), 0.5),
    multiDrawSupported: samples[0].multiDrawSupported,
  };
}

function Measure({ town, report }: { town: Town; report: (value: string) => void }) {
  const { camera, gl } = useThree();
  useFrame(() => {
    for (const { entity, left, right, row } of town.villagers) {
      if (!entity.path?.length && entity.position) {
        entity.path = [[entity.position[0] < (left + right) / 2 ? right : left, row]];
      }
    }
  }, SIMULATION.framePriority - 1);

  useEffect(() => {
    let request = 0;
    let started = 0;
    let previous = 0;
    let sampled: Metrics | undefined;
    let visibleBuildings = town.buildings.length;
    let visibleVillagers = town.villagers.length;
    const frames: number[] = [];
    const samples: Metrics[] = [];
    const point = new Vector3();
    const orthoCamera = camera as OrthographicCamera;
    const disableInput = (event: Event) => event.stopImmediatePropagation();
    const inView = (entity: GameEntity, eyeHeight: number) => {
      const [x, y, z] = entity.position!;
      const distance = getBuildingVisibilityDistance(orthoCamera.zoom);
      if ((x - town.center[0]) ** 2 + (z - town.center[1]) ** 2 > distance ** 2) return false;
      point.set(x, y + eyeHeight, z).project(camera);
      return Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1;
    };
    const fail = (error: string) => {
      if (window.__townBenchmark) return;
      cancelAnimationFrame(request);
      window.__townBenchmark = { error };
      report(error);
    };
    const loadingDeadline = window.setTimeout(() => {
      if (!started) fail('The renderer did not start within 60 seconds.');
    }, 60_000);
    const tick = (now: number) => {
      if (document.hidden) return fail('Keep the benchmark tab visible and reload to measure.');
      const metrics = window.__renderMetrics;
      if (!started && metrics?.calls) started = now;
      if (started && now - started >= WARMUP_MS) {
        if (!previous) report('Measuring for 30 seconds…');
        if (previous) frames.push(now - previous);
        previous = now;
        if (metrics && metrics !== sampled) {
          sampled = metrics;
          samples.push(metrics);
          visibleBuildings = Math.min(visibleBuildings, town.buildings.filter(entity => inView(entity, 1)).length);
          visibleVillagers = Math.min(visibleVillagers, town.villagers.filter(({ entity }) => inView(entity, 0.5)).length);
        }
        if (now - started >= WARMUP_MS + MEASURE_MS) {
          if (samples.length === 0 || frames.length === 0) return fail('The renderer did not produce enough frames to measure.');
          const result = summarize(frames, samples, visibleBuildings, visibleVillagers, gl.domElement);
          window.__townBenchmark = result;
          report(JSON.stringify(result, (_, value) => typeof value === 'number' ? Math.round(value * 100) / 100 : value, 2));
          return;
        }
      }
      request = requestAnimationFrame(tick);
    };
    const interrupt = () => { if (document.hidden) fail('Keep the benchmark tab visible and reload to measure.'); };
    const resize = () => fail('The viewport changed. Reload to measure at the new size.');
    const lost = () => fail('WebGL context was lost. Reload to measure again.');
    document.addEventListener('visibilitychange', interrupt);
    window.addEventListener('resize', resize);
    window.addEventListener('keydown', disableInput, true);
    window.addEventListener('wheel', disableInput, true);
    window.addEventListener('pointerdown', disableInput, true);
    gl.domElement.addEventListener('webglcontextlost', lost);
    request = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(request);
      window.clearTimeout(loadingDeadline);
      document.removeEventListener('visibilitychange', interrupt);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', disableInput, true);
      window.removeEventListener('wheel', disableInput, true);
      window.removeEventListener('pointerdown', disableInput, true);
      gl.domElement.removeEventListener('webglcontextlost', lost);
    };
  }, [town, camera, gl, report]);
  return null;
}

function Benchmark({ town }: { town: Town }) {
  const [result, setResult] = useState('100 buildings · 50 villagers · warming up');
  return <main className="game-ui relative w-screen h-screen overflow-hidden">
    <GameCanvas grid={town.grid} showPerformanceMetrics>
      <Measure town={town} report={setResult} />
    </GameCanvas>
    <div className="pointer-events-none absolute inset-0">
      <TopHUD />
      <BottomActionBar grid={town.grid} />
    </div>
    <pre aria-live="polite" className="pointer-events-none absolute bottom-4 left-4 rounded-lg bg-black/85 p-3 text-xs text-white">{result}</pre>
  </main>;
}

const root = createRoot(document.getElementById('root')!);
try {
  if (zoom() < FOLIAGE_PAGING.grassZoomThreshold) {
    throw new Error('Use a viewport of at least 1280 × 880 CSS pixels and reload.');
  }
  root.render(<ErrorBoundary><Benchmark town={makeTown()} /></ErrorBoundary>);
} catch (error) {
  const message = String(error);
  window.__townBenchmark = { error: message };
  root.render(<p role="alert" className="p-4">{message}</p>);
}
