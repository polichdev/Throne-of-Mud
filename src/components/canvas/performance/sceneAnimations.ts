import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { DEFAULT_CAMERA_ZOOM } from '../../../constants/camera';
import { useGameStore } from '../../../store/useGameStore';

export interface SceneAnimFrame {
  elapsedTime: number;
  delta: number;
  zoom: number;
  camTarget: [number, number] | undefined;
  isStrategicView: boolean;
  hour: number;
  isPaused: boolean;
  speedMultiplier: number;
  frameIndex: number;
}

export type SceneAnimTask = (frame: SceneAnimFrame) => void;

interface SceneAnimRegistry {
  tasks: Set<SceneAnimTask>;
  drivers: Set<symbol>;
  primaryDriver: symbol | null;
  frameIndex: number;
}

const registries = new WeakMap<THREE.Scene, SceneAnimRegistry>();

function getRegistry(scene: THREE.Scene): SceneAnimRegistry {
  let reg = registries.get(scene);
  if (!reg) {
    reg = {
      tasks: new Set(),
      drivers: new Set(),
      primaryDriver: null,
      frameIndex: 0,
    };
    registries.set(scene, reg);
  }
  return reg;
}

export function useSceneAnimation(task: SceneAnimTask, _deps?: readonly unknown[]): void {
  const scene = useThree((state) => state.scene);
  const taskRef = useRef(task);
  taskRef.current = task;
  useEffect(() => {
    const reg = getRegistry(scene);
    const wrapped: SceneAnimTask = (frame) => taskRef.current(frame);
    reg.tasks.add(wrapped);
    return () => {
      reg.tasks.delete(wrapped);
    };
  }, [scene]);
}

export function SceneAnimationDriver(): null {
  const scene = useThree((state) => state.scene);
  const token = useMemo(() => Symbol('scene-anim-driver'), []);

  useEffect(() => {
    const reg = getRegistry(scene);
    reg.drivers.add(token);
    if (!reg.primaryDriver) reg.primaryDriver = token;
    return () => {
      reg.drivers.delete(token);
      if (reg.primaryDriver === token) {
        reg.primaryDriver = reg.drivers.values().next().value ?? null;
      }
    };
  }, [scene, token]);

  useFrame(({ clock }, delta) => {
    const reg = registries.get(scene);
    if (!reg || reg.tasks.size === 0 || reg.primaryDriver !== token) return;

    const store = useGameStore.getState();
    const frame: SceneAnimFrame = {
      elapsedTime: clock.getElapsedTime(),
      delta,
      zoom: (window as any).__lastCameraZoom ?? DEFAULT_CAMERA_ZOOM,
      camTarget: (window as any).__lastCameraTarget as [number, number] | undefined,
      isStrategicView: store.isStrategicView,
      hour: store.time?.hour ?? 12,
      isPaused: Boolean(store.time?.isPaused),
      speedMultiplier: store.time?.speedMultiplier ?? 1,
      frameIndex: ++reg.frameIndex,
    };

    for (const task of reg.tasks) {
      task(frame);
    }
  });

  return null;
}
