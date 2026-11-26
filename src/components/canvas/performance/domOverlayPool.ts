import * as THREE from 'three';

const projectedVec = new THREE.Vector3();

export interface OverlaySlot<T> {
  root: HTMLDivElement;
  state: T;
  active: boolean;
}

export class DomOverlayPool<T> {
  readonly container: HTMLDivElement | null;
  readonly slots: OverlaySlot<T>[] = [];

  constructor(parent: HTMLElement | null | undefined, className = 'absolute inset-0 pointer-events-none overflow-hidden z-[5]') {
    if (typeof document === 'undefined' || !parent) {
      this.container = null;
      return;
    }
    const container = document.createElement('div');
    container.className = className;
    parent.appendChild(container);
    this.container = container;
  }

  acquire(index: number, createSlot: () => { root: HTMLDivElement; state: T }): OverlaySlot<T> | null {
    if (!this.container) return null;
    while (this.slots.length <= index) {
      const created = createSlot();
      created.root.style.position = 'absolute';
      created.root.style.left = '0px';
      created.root.style.top = '0px';
      created.root.style.display = 'none';
      created.root.style.willChange = 'transform';
      this.container.appendChild(created.root);
      this.slots.push({ ...created, active: false });
    }
    const slot = this.slots[index];
    slot.active = true;
    return slot;
  }

  hideFrom(startIndex: number): void {
    for (let i = startIndex; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.active) {
        slot.active = false;
        slot.root.style.display = 'none';
      }
    }
  }

  projectSlot(
    slot: OverlaySlot<T>,
    wx: number,
    wy: number,
    wz: number,
    camera: THREE.Camera,
    width: number,
    height: number,
    offsetTransform = 'translate(-50%, -50%)',
  ): boolean {
    projectedVec.set(wx, wy, wz).project(camera);
    if (projectedVec.z > 1 || projectedVec.z < -1) {
      if (slot.active) {
        slot.active = false;
        slot.root.style.display = 'none';
      }
      return false;
    }
    const px = (projectedVec.x * 0.5 + 0.5) * width;
    const py = (-projectedVec.y * 0.5 + 0.5) * height;
    if (px < -180 || px > width + 180 || py < -120 || py > height + 120) {
      if (slot.active) {
        slot.active = false;
        slot.root.style.display = 'none';
      }
      return false;
    }
    slot.root.style.display = '';
    slot.root.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) ${offsetTransform}`;
    slot.active = true;
    return true;
  }

  dispose(): void {
    this.slots.length = 0;
    this.container?.remove();
  }
}
