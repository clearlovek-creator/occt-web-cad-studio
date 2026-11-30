import assert from 'node:assert/strict';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { createWavePortArrow } from '../app/modeling/wave-port-arrow.ts';

test('the integration-line arrow starts and ends at the respective CAD coordinates', () => {
  for (const [start, end] of [[[0, 2, 0], [1.5, 2, 0]], [[9, 7, 5], [-4, -7, 12]]]) {
    const arrow = createWavePortArrow(start, end);
    arrow.updateMatrixWorld(true);
    const [shaft, tip] = arrow.children;
    assert.ok(shaft.localToWorld(new Vector3(0, -shaft.geometry.parameters.height / 2, 0)).distanceTo(new Vector3(...start)) < 1e-10);
    assert.ok(tip.localToWorld(new Vector3(0, tip.geometry.parameters.height / 2, 0)).distanceTo(new Vector3(...end)) < 1e-10);
    assert.ok(arrow.children.every(mesh => !mesh.material.depthTest && !mesh.material.depthWrite));
    assert.deepEqual(new Raycaster(new Vector3(...start),new Vector3(...end).sub(new Vector3(...start)).normalize()).intersectObject(arrow), []);
  }
  assert.throws(() => createWavePortArrow([1, 0, 2], [1, 0, 2]), /重合/);
});
