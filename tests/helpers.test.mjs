import test from 'node:test';
import assert from 'node:assert/strict';
import { laplacianVariance, yawFromLandmarks, selectDiverse, euclideanDistance } from '../helpers.js';

function makeImageData(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const v = fn(x, y);
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

test('laplacianVariance is higher for detailed image', () => {
  const flat = makeImageData(12, 12, () => 100);
  const checker = makeImageData(12, 12, (x, y) => ((x + y) % 2 ? 255 : 0));
  assert.ok(laplacianVariance(checker) > laplacianVariance(flat));
});

test('yawFromLandmarks returns low yaw for centered nose', () => {
  const landmarks = Array.from({ length: 68 }, (_, i) => ({ x: i, y: i }));
  landmarks[36] = { x: 10, y: 10 };
  landmarks[37] = { x: 12, y: 10 };
  landmarks[38] = { x: 14, y: 10 };
  landmarks[39] = { x: 16, y: 10 };
  landmarks[40] = { x: 14, y: 12 };
  landmarks[41] = { x: 12, y: 12 };
  landmarks[42] = { x: 30, y: 10 };
  landmarks[43] = { x: 32, y: 10 };
  landmarks[44] = { x: 34, y: 10 };
  landmarks[45] = { x: 36, y: 10 };
  landmarks[46] = { x: 34, y: 12 };
  landmarks[47] = { x: 32, y: 12 };
  landmarks[30] = { x: 23, y: 20 };
  assert.ok(yawFromLandmarks(landmarks) < 10);
});

test('selectDiverse keeps far descriptors', () => {
  const candidates = [
    { descriptor: new Float32Array([0, 0]), sharpness: 100 },
    { descriptor: new Float32Array([0.1, 0.1]), sharpness: 95 },
    { descriptor: new Float32Array([1, 1]), sharpness: 90 }
  ];
  const result = selectDiverse(candidates, { minDistance: 0.45, maxCount: 5, minCount: 2 });
  assert.equal(result.selected.length, 2);
  assert.ok(euclideanDistance(result.selected[0].descriptor, result.selected[1].descriptor) > 0.45);
});
