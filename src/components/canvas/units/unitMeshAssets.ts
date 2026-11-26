import { createUnitHeadGeometry } from './unitHeadGeometry';
import * as THREE from 'three';
import { optimizePointLightMaterial } from '../performance/pointLightRange';
import { registerColorBatchMaterial } from '../performance/colorBatchMaterials';

export const SHARED_STATIC_MATS = {
  ironSteel: new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.3, metalness: 0.6, flatShading: true }),
  woodHandle: new THREE.MeshStandardMaterial({ color: '#c48e58', roughness: 0.85, flatShading: true }),
  goldTrim: new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.35, metalness: 0.4, flatShading: true }),
  crownGold: new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.3, metalness: 0.5, flatShading: true }),
  rubyGem: new THREE.MeshBasicMaterial({ color: '#ef4444' }),
  knightHelm: new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.4, metalness: 0.5, flatShading: true }),
  beltBuckle: new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.4, metalness: 0.4, flatShading: true }),
  muleCoat: new THREE.MeshStandardMaterial({ color: '#57534e', roughness: 0.85, flatShading: true }),
  muleMuzzle: new THREE.MeshStandardMaterial({ color: '#d6d3d1', roughness: 0.9, flatShading: true }),
  muleHarness: new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.7, flatShading: true }),
  muleHoof: new THREE.MeshStandardMaterial({ color: '#1c1917', roughness: 0.9, flatShading: true }),
  horseCoat: new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.75, flatShading: true }),
  clothSack: new THREE.MeshStandardMaterial({ color: '#d6d3d1', roughness: 0.95, flatShading: true }),
  timberDark: new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.8, flatShading: true }),
  darkIron: new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45, metalness: 0.65, flatShading: true }),
  invisibleMat: new THREE.MeshBasicMaterial({ visible: false }),
  selectionRingMat: new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide }),
};

for (const material of Object.values(SHARED_STATIC_MATS)) {
  if (material instanceof THREE.MeshStandardMaterial) {
    optimizePointLightMaterial(material);
    registerColorBatchMaterial(material);
  } else if (material instanceof THREE.MeshBasicMaterial && material.visible && !material.transparent) {
    registerColorBatchMaterial(material);
  }
}

export const SHARED_GEOS = {
  leg: new THREE.BoxGeometry(0.11, 0.32, 0.12),
  boot: new THREE.BoxGeometry(0.12, 0.14, 0.15),
  torso: new THREE.BoxGeometry(0.34, 0.35, 0.22),
  femaleSkirt: new THREE.BoxGeometry(0.36, 0.24, 0.25),
  belt: new THREE.BoxGeometry(0.35, 0.04, 0.23),
  beltBuckle: new THREE.BoxGeometry(0.06, 0.05, 0.02),
  apronLeather: new THREE.BoxGeometry(0.26, 0.32, 0.02),
  apronLinen: new THREE.BoxGeometry(0.28, 0.34, 0.02),
  apronVest: new THREE.BoxGeometry(0.35, 0.32, 0.23),
  head: createUnitHeadGeometry(),
  shadowDisc: new THREE.CircleGeometry(0.26, 16),
  muleShadowDisc: new THREE.CircleGeometry(0.32, 16),
  selectionRing: new THREE.RingGeometry(0.42, 0.5, 24),
  hairTop: new THREE.BoxGeometry(0.225, 0.04, 0.18),
  hairBackShort: new THREE.BoxGeometry(0.225, 0.14, 0.035),
  hairBackMed: new THREE.BoxGeometry(0.225, 0.16, 0.035),
  hairBackLong: new THREE.BoxGeometry(0.225, 0.19, 0.035),
  hairSide: new THREE.BoxGeometry(0.025, 0.12, 0.16),
  hairSideLong: new THREE.BoxGeometry(0.025, 0.17, 0.16),
  crownCylinder: new THREE.CylinderGeometry(0.13, 0.13, 0.08, 6),
  rubyGem: new THREE.DodecahedronGeometry(0.03, 0),
  ladyHairBun: new THREE.SphereGeometry(0.065, 6, 6),
  goldTrimPin: new THREE.CylinderGeometry(0.01, 0.01, 0.14, 4),
  knightHelm: new THREE.BoxGeometry(0.26, 0.26, 0.26),
  knightVisor: new THREE.BoxGeometry(0.18, 0.06, 0.03),
  banditHelm: new THREE.CylinderGeometry(0.13, 0.155, 0.18, 8),
  banditNasal: new THREE.BoxGeometry(0.03, 0.13, 0.04),
  banditBrim: new THREE.CylinderGeometry(0.18, 0.21, 0.035, 8),
  strawBrim: new THREE.CylinderGeometry(0.25, 0.27, 0.03, 8),
  strawCone: new THREE.ConeGeometry(0.15, 0.13, 8),
  hoodBox: new THREE.BoxGeometry(0.25, 0.22, 0.18),
  hoodCone: new THREE.ConeGeometry(0.15, 0.12, 6),
  capCylinder: new THREE.CylinderGeometry(0.16, 0.16, 0.06, 6),
  capVisor: new THREE.BoxGeometry(0.14, 0.02, 0.08),
  headscarfBox: new THREE.BoxGeometry(0.24, 0.13, 0.18),
  headscarfKnot: new THREE.DodecahedronGeometry(0.04, 0),
  wimpleBox: new THREE.BoxGeometry(0.24, 0.18, 0.16),
  braidCylinder: new THREE.CylinderGeometry(0.025, 0.02, 0.22, 5),
  twoHandedHandle: new THREE.CylinderGeometry(0.018, 0.022, 0.58, 6),
  twoHandedGrip: new THREE.CylinderGeometry(0.024, 0.024, 0.10, 6),
  twoHandedBlade: new THREE.BoxGeometry(0.036, 0.10, 0.11),
  twoHandedSpike: new THREE.BoxGeometry(0.012, 0.11, 0.02),
  armSleeveUpper: new THREE.BoxGeometry(0.085, 0.22, 0.085),
  armHandUpper: new THREE.BoxGeometry(0.08, 0.075, 0.08),
  armSleeveStandard: new THREE.BoxGeometry(0.085, 0.14, 0.085),
  armHandStandard: new THREE.BoxGeometry(0.08, 0.14, 0.08),
  shield: new THREE.BoxGeometry(0.04, 0.38, 0.26),
  hammerHandle: new THREE.CylinderGeometry(0.02, 0.025, 0.35, 4),
  hammerHead: new THREE.BoxGeometry(0.1, 0.07, 0.06),
  pickaxeHandle: new THREE.CylinderGeometry(0.02, 0.025, 0.42, 4),
  pickaxeHead: new THREE.BoxGeometry(0.18, 0.04, 0.04),
  swordBlade: new THREE.BoxGeometry(0.04, 0.45, 0.02),
  swordGuard: new THREE.BoxGeometry(0.12, 0.03, 0.04),
  spearShaft: new THREE.CylinderGeometry(0.016, 0.019, 1.45, 6),
  spearTip: new THREE.ConeGeometry(0.042, 0.22, 5),
  spearCrossguard: new THREE.BoxGeometry(0.07, 0.02, 0.03),
  bowLimb: new THREE.TorusGeometry(0.29, 0.018, 5, 18, Math.PI),
  bowString: new THREE.CylinderGeometry(0.005, 0.005, 0.58, 4),
  scepterHandle: new THREE.CylinderGeometry(0.02, 0.02, 0.35, 4),
  scepterHead: new THREE.DodecahedronGeometry(0.05, 0),
  unitCollider: new THREE.CylinderGeometry(0.35, 0.35, 1.3, 6),
};

