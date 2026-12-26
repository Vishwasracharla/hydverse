import { expect, test } from 'vitest';
import { addBuilding } from '../src/visual/buildings';
import { Mesher } from '../src/visual/mesher';
import { Raycaster, Vector3, Mesh, MeshBasicMaterial, DoubleSide } from 'three';

test('a detailed block leaves the courtyard open to the sky', () => {
  const out = { wall: new Mesher(), glass: new Mesher(), trim: new Mesher(),
    sign: new Mesher(), fine: new Mesher(), name: new Mesher() };
  addBuilding({ id: 'courtyard', kind: 'house', tagged: true, name: null,
    y: 0, low: 0, h: 9, seed: 23, street: [10, -4], ring: [[0,0],[20,0],[20,20],[0,20]],
    courtyards: [[[5,5],[5,15],[15,15],[15,5]]] }, out, []);
  const block = new Mesh(out.wall.build(), new MeshBasicMaterial({side: DoubleSide}));
  const hits = (x: number) => new Raycaster(new Vector3(x, 30, 10), new Vector3(0,-1,0)).intersectObject(block);
  expect(hits(10)).toHaveLength(0);
  expect(hits(3).some(hit => Math.abs(hit.point.y - 9) < 0.01)).toBe(true);
});
