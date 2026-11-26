import { PlaneGeometry } from 'three';

const SEGMENTS = 128;
const ROW_STRIDE = SEGMENTS + 1;

function collapseFlatRows(geometry: PlaneGeometry): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const flatHeight = position.getZ(0);
  const flatRows = new Uint8Array(ROW_STRIDE);
  for (let row = 0; row <= SEGMENTS; row++) {
    const start = row * ROW_STRIDE;
    flatRows[row] = 1;
    for (let i = start; i < start + ROW_STRIDE; i++) {
      if (position.getZ(i) !== flatHeight || normal.getX(i) !== 0 || normal.getY(i) !== 0) {
        flatRows[row] = 0;
        break;
      }
    }
  }

  const source = geometry.index!.array;
  const indices: number[] = [];
  const indicesPerRow = SEGMENTS * 6;
  let row = 0;
  while (row < SEGMENTS) {
    if (!flatRows[row] || !flatRows[row + 1]) {
      const start = row * indicesPerRow;
      for (let i = start; i < start + indicesPerRow; i++) indices.push(source[i]);
      row++;
      continue;
    }

    const top = row * ROW_STRIDE;
    do { row++; } while (flatRows[row + 1]);
    const bottom = row * ROW_STRIDE;
    const topRight = top + SEGMENTS;
    for (let col = 0; col < SEGMENTS; col++) {
      indices.push(top + col, bottom, top + col + 1);
      indices.push(bottom + col, bottom + col + 1, topRight);
    }
  }
  geometry.setIndex(indices);
}

export function createTerrainGeometry(width: number, height: number): PlaneGeometry {
  const geometry = new PlaneGeometry(width, height, SEGMENTS, SEGMENTS);
  const position = geometry.getAttribute('position');

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) + width / 2;
    const z = height / 2 - position.getY(i);
    const lake1X = x - 72;
    const lake1Z = z - 70;
    const lake1Distance = Math.hypot(lake1X * 0.90 + lake1Z * 0.35, -lake1X * 0.35 + lake1Z * 0.90);
    const lake2X = x - 60;
    const lake2Z = z - 195 - Math.sin(lake2X * 0.40) * 1.1;
    const lake2Distance = Math.hypot(lake2X, lake2Z);
    let elevation = 0.05;

    if (lake1Distance < 3.8) {
      const t = lake1Distance / 3.8;
      elevation = -0.10 + t * t * 0.04;
    } else if (lake1Distance < 3.8 + 1.6) {
      const t = (lake1Distance - 3.8) / 1.6;
      elevation = -0.06 + t * t * (3.0 - 2.0 * t) * 0.11;
    } else if (lake2Distance < 4.2) {
      const t = lake2Distance / 4.2;
      elevation = -0.10 + t * t * 0.04;
    } else if (lake2Distance < 4.2 + 1.8) {
      const t = (lake2Distance - 4.2) / 1.8;
      elevation = -0.06 + t * t * (3.0 - 2.0 * t) * 0.11;
    }

    position.setZ(i, elevation);
  }

  geometry.computeVertexNormals();
  collapseFlatRows(geometry);
  return geometry;
}
