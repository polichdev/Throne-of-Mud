import { Frustum, Matrix4 } from 'three';
import type { Box3, Camera } from 'three';

interface FoliageBucketBounds {
  bounds: Box3;
  inView: boolean;
}

export class FoliageBucketVisibility {
  private readonly viewProjection = new Matrix4();
  private readonly previousViewProjection = new Matrix4();
  private readonly frustum = new Frustum();
  private previousBuckets: readonly FoliageBucketBounds[] | null = null;
  private previousCoordinateSystem: Camera['coordinateSystem'] | undefined;
  private previousReversedDepth = false;
  private boundsDirty = false;

  invalidateBounds(): void {
    this.boundsDirty = true;
  }

  update(camera: Camera, buckets: readonly FoliageBucketBounds[]): boolean {
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!this.boundsDirty && this.previousBuckets === buckets &&
        this.previousCoordinateSystem === camera.coordinateSystem && this.previousReversedDepth === camera.reversedDepth &&
        this.previousViewProjection.equals(this.viewProjection)) return false;

    this.frustum.setFromProjectionMatrix(this.viewProjection, camera.coordinateSystem, camera.reversedDepth);
    let changed = false;
    for (const bucket of buckets) {
      const inView = this.frustum.intersectsBox(bucket.bounds);
      if (bucket.inView !== inView) changed = true;
      bucket.inView = inView;
    }

    this.previousViewProjection.copy(this.viewProjection);
    this.previousBuckets = buckets;
    this.previousCoordinateSystem = camera.coordinateSystem;
    this.previousReversedDepth = camera.reversedDepth;
    this.boundsDirty = false;
    return changed;
  }
}
