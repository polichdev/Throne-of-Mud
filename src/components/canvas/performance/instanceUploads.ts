import type { BufferAttribute } from 'three';

export function markInstancePrefixForUpload(attribute: BufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  if (count <= 0) return;
  attribute.addUpdateRange(0, Math.min(attribute.array.length, count * attribute.itemSize));
  attribute.needsUpdate = true;
}
