import * as THREE from 'three';

/** A selection overlay in CAD world coordinates. The nose is exactly at end. */
export function createWavePortArrow(start: number[], end: number[]) {
  if ([start, end].some(point => point.length !== 3 || point.some(value => !Number.isFinite(value) || Math.abs(value) > 1e9)))
    throw new Error('积分线端点不在有效坐标范围内。');

  const origin = new THREE.Vector3().fromArray(start);
  const direction = new THREE.Vector3().fromArray(end).sub(origin);
  const length = direction.length();
  if (length === 0) throw new Error('积分线起点和终点重合。');

  const head = length * .28, shaft = length - head;
  const arrow = new THREE.Group();
  arrow.name = 'WavePort integration line';
  arrow.position.copy(origin);
  arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  const overlayPart = (geometry: THREE.BufferGeometry, y: number) => {
    const part = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xeb590b, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    part.position.y = y;
    part.renderOrder = 100;
    part.raycast = () => {};
    arrow.add(part);
  };
  overlayPart(new THREE.CylinderGeometry(length * .022, length * .022, shaft, 12), shaft / 2);
  overlayPart(new THREE.ConeGeometry(length * .09, head, 16), shaft + head / 2);
  return arrow;
}
