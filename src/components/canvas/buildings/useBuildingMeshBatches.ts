import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useThree } from '@react-three/fiber';
import type { Group } from 'three';
import { BuildingMeshBatches } from './BuildingMeshBatches';
import { addSceneRenderTask } from '../performance/sceneRenderTasks';
import { syncScenePointLights, removeScenePointLights } from '../performance/StablePointLightPool';
import { UnitTextureBatches } from '../units/UnitTextureBatches';

export function useBuildingMeshBatches(rootRef: RefObject<Group | null>) {
  const scene = useThree(state => state.scene);
  const gl = useThree(state => state.gl);
  const supported = useMemo(() => gl.extensions?.has('WEBGL_multi_draw') ?? false, [gl]);
  const textures = useMemo(() => supported ? new UnitTextureBatches({ packSurface: true, layersPerPage: 16 }) : null, [supported]);
  const batches = useMemo(() => new BuildingMeshBatches(textures?.prepare), [textures]);
  const dirty = useRef(true);
  const invalidate = useCallback(() => { dirty.current = true; }, []);

  useLayoutEffect(() => {
    if (supported) scene.add(batches.group);
    if (textures) gl.domElement?.addEventListener('webglcontextrestored', textures.restoreUploads);
    const removeTask = addSceneRenderTask(scene, () => {
      if (dirty.current && !rootRef.current) {
        batches.dispose(); removeScenePointLights(scene, batches); dirty.current = false;
      }
      if (dirty.current && rootRef.current) {
        const changed = !supported || batches.syncIfChanged(rootRef.current);
        if (changed) syncScenePointLights(scene, batches, rootRef.current);
        dirty.current = false;
      }
      if (supported) batches.update();
    });
    return () => {
      removeTask();
      removeScenePointLights(scene, batches);
      scene.remove(batches.group);
      batches.dispose();
      if (textures) gl.domElement?.removeEventListener('webglcontextrestored', textures.restoreUploads);
      textures?.dispose();
    };
  }, [scene, gl, batches, textures, supported, rootRef]);
  useLayoutEffect(invalidate);
  return invalidate;
}
