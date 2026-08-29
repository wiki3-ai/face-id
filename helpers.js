export function laplacianVariance(imageData) {
  if (!imageData || imageData.width < 3 || imageData.height < 3) return 0;
  const gray = toGray(imageData);
  const w = imageData.width;
  const h = imageData.height;
  const kernel = [0, 1, 0, 1, -4, 1, 0, 1, 0];
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let v = 0;
      let i = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const idx = (y + ky) * w + (x + kx);
          v += gray[idx] * kernel[i++];
        }
      }
      sum += v;
      sumSq += v * v;
      count++;
    }
  }

  if (!count) return 0;
  const mean = sum / count;
  return (sumSq / count) - mean * mean;
}

function toGray(imageData) {
  const { data } = imageData;
  const gray = new Float32Array(imageData.width * imageData.height);
  for (let i = 0, g = 0; i < data.length; i += 4, g++) {
    gray[g] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return gray;
}

export function yawFromLandmarks(landmarks) {
  if (!landmarks || landmarks.length < 48) return Number.POSITIVE_INFINITY;
  const nose = landmarks[30] || landmarks[Math.floor(landmarks.length / 2)];
  const leftEye = averagePoint(landmarks.slice(36, 42));
  const rightEye = averagePoint(landmarks.slice(42, 48));
  const eyeMidX = (leftEye.x + rightEye.x) / 2;
  const interocular = Math.abs(rightEye.x - leftEye.x);
  if (!interocular) return Number.POSITIVE_INFINITY;
  const ratio = Math.abs(nose.x - eyeMidX) / interocular;
  return (Math.atan(ratio) * 180) / Math.PI;
}

function averagePoint(points) {
  const acc = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
  return { x: acc.x / points.length, y: acc.y / points.length };
}

export function euclideanDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Number.POSITIVE_INFINITY;
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    total += d * d;
  }
  return Math.sqrt(total);
}

export function selectDiverse(candidates, options = {}) {
  const minDistance = options.minDistance ?? 0.45;
  const maxCount = options.maxCount ?? 5;
  const minCount = options.minCount ?? 3;
  const sorted = [...(candidates || [])].sort((a, b) => b.sharpness - a.sharpness);
  const selected = [];

  for (const candidate of sorted) {
    if (!candidate?.descriptor) continue;
    const diverse = selected.every((picked) => euclideanDistance(candidate.descriptor, picked.descriptor) > minDistance);
    if (diverse) selected.push(candidate);
    if (selected.length >= maxCount) break;
  }

  return { selected, accepted: selected.length >= minCount || selected.length >= 2 };
}
