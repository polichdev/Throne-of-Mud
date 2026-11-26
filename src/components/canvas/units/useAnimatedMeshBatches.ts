import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimatedMeshBatches } from './AnimatedMeshBatches';
import { BuildingMeshBatches } from '../buildings/BuildingMeshBatches';
import { addSceneRenderTask } from '../performance/sceneRenderTasks';
import { UnitTextureBatches } from './UnitTextureBatches';

export function useAnimatedMeshBatches(rootRef: RefObject<THREE.Group | null>) {
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera);
  const gl = useThree(state => state.gl);
  const multiDraw = useMemo(() => gl.extensions?.has('WEBGL_multi_draw') ?? false, [gl]);
  const textures = useMemo(() => multiDraw ? new UnitTextureBatches() : null, [multiDraw]);
  const batches = useMemo(() => textures ? new BuildingMeshBatches(textures.prepare) : new AnimatedMeshBatches(), [textures]);
  const dirty = useRef(true);
  const invalidate = useCallback(() => { dirty.current = true; }, []);

  useLayoutEffect(() => {
    scene.add(batches.group);
    if (textures) gl.domElement?.addEventListener('webglcontextrestored', textures.restoreUploads);
    const removeTask = addSceneRenderTask(scene, () => {
      if (dirty.current && rootRef.current) {
        if (batches instanceof BuildingMeshBatches) batches.syncIfChanged(rootRef.current);
        else batches.sync(rootRef.current);
        dirty.current = false;
      }
      if (batches instanceof AnimatedMeshBatches) batches.update(camera);
      else batches.update();
    });
    return () => {
      removeTask();
      scene.remove(batches.group);
      batches.dispose();
      if (textures) gl.domElement?.removeEventListener('webglcontextrestored', textures.restoreUploads);
      textures?.dispose();
    };
  }, [scene, camera, gl, batches, textures, rootRef]);

  useLayoutEffect(() => {
    dirty.current = true;
  });
  return invalidate;
}
