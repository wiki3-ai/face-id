import { laplacianVariance, yawFromLandmarks, selectDiverse } from './helpers.js';

const DB_NAME = 'face-id-demo-db';
const STORE = 'people';
const SETTINGS_KEY = 'face-id-demo-settings-v1';
const DISCLAIMER_KEY = 'face-id-demo-disclaimer-v1';
const DEFAULT_SETTINGS = { threshold: 0.5, minFaceSize: 150, blurThreshold: 90, consensusFrames: 2 };
const DEMO_PASSCODE_HASH = '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4'; // 1234

const el = {};
let stream = null;
let db = null;
let settings = loadSettings();
let modelsReady = false;
let overlayTimer = null;
let overlayStart = 0;
let enrollmentCaptureState = null;

window.addEventListener('DOMContentLoaded', async () => {
  cacheElements();
  bindUI();
  applySettingsToUI();
  await initDb();
  await refreshGallery();
  registerServiceWorker();
  openDisclaimer();
  try {
    await loadModels();
    modelsReady = true;
    setMeta(el.enrollStatus, 'Models ready.');
  } catch (error) {
    setMeta(el.enrollStatus, `Model load failed. Add /models assets. ${error.message}`);
  }
});

function cacheElements() {
  const ids = [
    'cameraPreview', 'startCameraBtn', 'stopCameraBtn', 'startCheckBtn', 'checkFileInput', 'resultBanner', 'resultMeta',
    'startEnrollBtn', 'enrollFileInput', 'enrollName', 'enrollNote', 'enrollStatus', 'galleryList', 'exportBtn', 'importInput',
    'thresholdInput', 'minFaceInput', 'blurInput', 'consensusInput', 'thresholdValue', 'minFaceValue', 'blurValue', 'consensusValue',
    'processingOverlay', 'processingText', 'processingElapsed', 'disclaimerDialog', 'dismissDisclaimer'
  ];
  for (const id of ids) el[id] = document.getElementById(id);
}

function bindUI() {
  document.querySelectorAll('.tabs button').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.tabs button').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab').forEach((tab) => tab.classList.remove('active'));
      button.classList.add('active');
      document.getElementById(`tab-${button.dataset.tab}`).classList.add('active');
    });
  });

  el.startCameraBtn.addEventListener('click', startCamera);
  el.stopCameraBtn.addEventListener('click', stopCamera);
  el.startEnrollBtn.addEventListener('click', handleEnrollLive);
  el.enrollFileInput.addEventListener('change', handleEnrollFile);
  el.startCheckBtn.addEventListener('click', handleVerifyLive);
  el.checkFileInput.addEventListener('change', handleVerifyFile);
  el.exportBtn.addEventListener('click', exportGallery);
  el.importInput.addEventListener('change', importGallery);
  el.dismissDisclaimer.addEventListener('click', () => {
    localStorage.setItem(DISCLAIMER_KEY, '1');
    el.disclaimerDialog.close();
  });

  ['threshold', 'minFaceSize', 'blurThreshold', 'consensusFrames'].forEach((key) => {
    const input = mapSettingToInput(key);
    input.addEventListener('input', () => {
      settings[key] = key === 'consensusFrames' || key === 'minFaceSize' || key === 'blurThreshold' ? Number(input.value) : Number(input.value);
      persistSettings();
      applySettingsToUI();
    });
  });
}

function mapSettingToInput(key) {
  return {
    threshold: el.thresholdInput,
    minFaceSize: el.minFaceInput,
    blurThreshold: el.blurInput,
    consensusFrames: el.consensusInput
  }[key];
}

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function persistSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function applySettingsToUI() {
  el.thresholdInput.value = String(settings.threshold);
  el.minFaceInput.value = String(settings.minFaceSize);
  el.blurInput.value = String(settings.blurThreshold);
  el.consensusInput.value = String(settings.consensusFrames);
  el.thresholdValue.textContent = settings.threshold.toFixed(2);
  el.minFaceValue.textContent = String(settings.minFaceSize);
  el.blurValue.textContent = String(settings.blurThreshold);
  el.consensusValue.textContent = String(settings.consensusFrames);
}

function openDisclaimer() {
  if (!localStorage.getItem(DISCLAIMER_KEY)) {
    el.disclaimerDialog.showModal();
  }
}

async function loadModels() {
  const modelPath = '/models';
  await faceapi.nets.tinyFaceDetector.loadFromUri(modelPath);
  await faceapi.nets.faceLandmark68Net.loadFromUri(modelPath);
  await faceapi.nets.faceRecognitionNet.loadFromUri(modelPath);
}

async function startCamera() {
  if (stream) return;
  stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
  el.cameraPreview.srcObject = stream;
}

function stopCamera() {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
  stream = null;
  el.cameraPreview.srcObject = null;
}

async function handleEnrollLive() {
  const name = el.enrollName.value.trim();
  if (!name) return setMeta(el.enrollStatus, 'Name is required.');
  if (!modelsReady) return setMeta(el.enrollStatus, 'Models not ready.');
  const unlocked = await promptPasscode();
  if (!unlocked) return setMeta(el.enrollStatus, 'Enrollment passcode failed.');
  await ensureCamera();

  if (!enrollmentCaptureState) {
    enrollmentCaptureState = { stop: false };
    el.startEnrollBtn.textContent = 'Stop Enrollment';
    setMeta(el.enrollStatus, 'Enrollment recording started. Tap again to stop (3-5s).');
    captureEnrollmentLive(name, el.enrollNote.value.trim(), enrollmentCaptureState).finally(() => {
      enrollmentCaptureState = null;
      el.startEnrollBtn.textContent = 'Start 4s Enrollment';
    });
    return;
  }

  enrollmentCaptureState.stop = true;
}

async function captureEnrollmentLive(name, note, captureState) {
  try {
    withOverlay('Enrollment capture…');
    const canvases = await captureLiveFramesWithStop(5000, 5, captureState);
    if (canvases.length < 8) throw new Error('Capture too short — record at least ~3 seconds.');
    const enrollment = await runEnrollmentPipeline(canvases);
    await putPerson({
      id: crypto.randomUUID(),
      name,
      note,
      createdAt: new Date().toISOString(),
      descriptors: enrollment.selected.map((item) => Array.from(item.descriptor))
    });
    setMeta(el.enrollStatus, `Saved ${enrollment.selected.length} descriptors from ${enrollment.passed}/${enrollment.sampled} passing frames.`);
    await refreshGallery();
  } catch (error) {
    setMeta(el.enrollStatus, error.message);
  } finally {
    clearOverlay();
  }
}

async function handleEnrollFile(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  const name = el.enrollName.value.trim();
  if (!name) return setMeta(el.enrollStatus, 'Name is required.');
  if (!files.length || !modelsReady) return;
  const unlocked = await promptPasscode();
  if (!unlocked) return setMeta(el.enrollStatus, 'Enrollment passcode failed.');

  try {
    withOverlay('Enrollment file processing…');
    const canvases = await sampleFiles(files, 15);
    const enrollment = await runEnrollmentPipeline(canvases);
    await putPerson({
      id: crypto.randomUUID(),
      name,
      note: el.enrollNote.value.trim(),
      createdAt: new Date().toISOString(),
      descriptors: enrollment.selected.map((item) => Array.from(item.descriptor))
    });
    setMeta(el.enrollStatus, `Saved ${enrollment.selected.length} descriptors from ${enrollment.passed}/${enrollment.sampled} passing frames.`);
    await refreshGallery();
  } catch (error) {
    setMeta(el.enrollStatus, error.message);
  } finally {
    clearOverlay();
  }
}

async function handleVerifyLive() {
  if (!modelsReady) return;
  await ensureCamera();
  try {
    withOverlay('Verifying…');
    const canvases = await captureLiveFrames(2000, 5);
    const result = await runVerifyPipeline(canvases);
    renderResult(result);
  } catch (error) {
    renderResult({ status: 'NO USABLE FACE', colorClass: 'no-face', message: error.message, guidance: true });
  } finally {
    clearOverlay();
  }
}

async function handleVerifyFile(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  if (!files.length || !modelsReady) return;
  try {
    withOverlay('Verifying files…');
    const canvases = await sampleFiles(files, 8);
    const result = await runVerifyPipeline(canvases);
    renderResult(result);
  } catch (error) {
    renderResult({ status: 'NO USABLE FACE', colorClass: 'no-face', message: error.message, guidance: true });
  } finally {
    clearOverlay();
  }
}

async function runEnrollmentPipeline(canvases) {
  const sampled = pickEvenly(canvases, 15);
  const passing = await processFrames(sampled);
  if (passing.length < 2) throw new Error('Video too poor — retake. Need at least 2 quality faces.');
  const diverse = selectDiverse(passing, { minDistance: 0.45, maxCount: 5, minCount: 3 });
  if (diverse.selected.length < 2) throw new Error('Video too poor — retake.');
  return { selected: diverse.selected.slice(0, 5), passed: passing.length, sampled: sampled.length };
}

async function runVerifyPipeline(canvases) {
  const sampled = pickEvenly(canvases, 10);
  const passing = await processFrames(sampled);
  if (!passing.length) {
    return {
      status: 'NO USABLE FACE — retake',
      colorClass: 'no-face',
      message: `0/${sampled.length} frames passed quality gates.`,
      guidance: true
    };
  }

  const top = [...passing].sort((a, b) => b.sharpness - a.sharpness).slice(0, 3);
  const people = await getAllPeople();
  if (!people.length) {
    return {
      status: 'NOT KNOWN',
      colorClass: 'not-known',
      message: `${top.length} top frames evaluated. Gallery empty.`,
      guidance: true
    };
  }

  const labels = people.map((person) => new faceapi.LabeledFaceDescriptors(person.id, person.descriptors.map((d) => new Float32Array(d))));
  const nameById = new Map(people.map((person) => [person.id, person.name]));
  const matcher = new faceapi.FaceMatcher(labels, settings.threshold);

  const matches = top.map((frame, index) => {
    const best = matcher.findBestMatch(frame.descriptor);
    return { index, best, sharpness: frame.sharpness };
  });

  const counted = new Map();
  for (const match of matches) {
    if (match.best.label === 'unknown') continue;
    const current = counted.get(match.best.label) || [];
    current.push(match);
    counted.set(match.best.label, current);
  }

  let winner = null;
  for (const [label, votes] of counted.entries()) {
    if (!winner || votes.length > winner.votes.length) winner = { label, votes };
  }

  const passedText = `${passing.length}/${sampled.length} frames passed quality gates.`;
  const topFramesText = `Top frames used: ${top.map((_, i) => `#${i + 1}`).join(', ')}.`;
  if (winner && winner.votes.length >= settings.consensusFrames) {
    const avgDistance = winner.votes.reduce((sum, v) => sum + v.best.distance, 0) / winner.votes.length;
    return {
      status: `KNOWN: ${nameById.get(winner.label) || winner.label}`,
      colorClass: 'known',
      message: `${passedText}\n${topFramesText}\nConsensus ${winner.votes.length}/${top.length}. Avg distance ${avgDistance.toFixed(3)}.`
    };
  }

  const totalMatches = [...counted.values()].reduce((sum, votes) => sum + votes.length, 0);
  if (totalMatches === 1) {
    const single = [...counted.values()][0][0];
    return {
      status: 'UNCLEAR — retake recommended',
      colorClass: 'unclear',
      message: `${passedText}\n${topFramesText}\nOnly one frame matched (distance ${single.best.distance.toFixed(3)}).`,
      guidance: true
    };
  }

  return {
    status: 'NOT KNOWN',
    colorClass: 'not-known',
    message: `${passedText}\n${topFramesText}\nNo consensus match under threshold ${settings.threshold.toFixed(2)}.`,
    guidance: true
  };
}

function renderResult(result) {
  el.resultBanner.className = `result ${result.colorClass}`;
  el.resultBanner.textContent = result.status;
  el.resultBanner.classList.remove('hidden');
  el.resultMeta.textContent = `${result.message || ''}${result.guidance ? '\nManual ID verification required.' : ''}`.trim();
}

async function ensureCamera() {
  if (!stream) await startCamera();
  if (el.cameraPreview.readyState < 2) await once(el.cameraPreview, 'loadeddata');
}

async function captureLiveFrames(durationMs, fps) {
  const frames = [];
  const intervalMs = Math.max(120, Math.floor(1000 / fps));
  const canvas = document.createElement('canvas');
  canvas.width = el.cameraPreview.videoWidth || 640;
  canvas.height = el.cameraPreview.videoHeight || 480;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const started = performance.now();
  while (performance.now() - started < durationMs) {
    ctx.drawImage(el.cameraPreview, 0, 0, canvas.width, canvas.height);
    const snapshot = document.createElement('canvas');
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;
    snapshot.getContext('2d').drawImage(canvas, 0, 0);
    frames.push(snapshot);
    await sleep(intervalMs);
  }

  return frames;
}

async function captureLiveFramesWithStop(durationMs, fps, stopState) {
  const frames = [];
  const intervalMs = Math.max(120, Math.floor(1000 / fps));
  const canvas = document.createElement('canvas');
  canvas.width = el.cameraPreview.videoWidth || 640;
  canvas.height = el.cameraPreview.videoHeight || 480;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const started = performance.now();
  while (performance.now() - started < durationMs) {
    ctx.drawImage(el.cameraPreview, 0, 0, canvas.width, canvas.height);
    const snapshot = document.createElement('canvas');
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;
    snapshot.getContext('2d').drawImage(canvas, 0, 0);
    frames.push(snapshot);
    if (stopState?.stop) break;
    await sleep(intervalMs);
  }

  return frames;
}

async function sampleFiles(files, maxFrames) {
  const canvases = [];
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      const img = await loadImageFile(file);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      canvases.push(c);
      continue;
    }

    if (file.type.startsWith('video/')) {
      const videoFrames = await sampleVideoFile(file, maxFrames);
      canvases.push(...videoFrames);
    }
  }
  return pickEvenly(canvases, maxFrames);
}

async function sampleVideoFile(file, sampleCount) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  await once(video, 'loadedmetadata');

  const duration = Math.max(video.duration, 0.2);
  const points = Array.from({ length: sampleCount }, (_, i) => ((i + 0.5) / sampleCount) * Math.max(duration - 0.05, 0.05));
  const frames = [];
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  for (const point of points) {
    await seekVideo(video, point);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const snap = document.createElement('canvas');
    snap.width = canvas.width;
    snap.height = canvas.height;
    snap.getContext('2d').drawImage(canvas, 0, 0);
    frames.push(snap);
  }

  URL.revokeObjectURL(url);
  return frames;
}

async function processFrames(canvases) {
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
  const outputs = [];

  for (const canvas of canvases) {
    const tensor = faceapi.tf.browser.fromPixels(canvas);
    let detection;
    try {
      detection = await faceapi.detectSingleFace(tensor, options).withFaceLandmarks().withFaceDescriptor();
    } finally {
      tensor.dispose();
    }

    if (!detection) continue;
    if (detection.detection.box.width < settings.minFaceSize) continue;

    const crop = cropFace(canvas, detection.detection.box);
    const sharpness = laplacianVariance(crop);
    if (sharpness < settings.blurThreshold) continue;

    const yaw = yawFromLandmarks(detection.landmarks.positions);
    if (yaw > 25) continue;

    outputs.push({ descriptor: detection.descriptor, sharpness, yaw });
    faceapi.tf.dispose(detection.tensor);
  }

  return outputs;
}

function cropFace(canvas, box) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const w = Math.min(canvas.width - x, Math.floor(box.width));
  const h = Math.min(canvas.height - y, Math.floor(box.height));
  return ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h));
}

function pickEvenly(array, count) {
  if (array.length <= count) return array;
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(array[Math.floor((i * array.length) / count)]);
  }
  return out;
}

async function promptPasscode() {
  const code = window.prompt('Enrollment passcode (demo):');
  if (!code) return false;
  const hash = await sha256(code);
  // TODO-PROD: replace static passcode hash with a real authenticated admin flow.
  return hash === DEMO_PASSCODE_HASH;
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function withOverlay(text) {
  overlayStart = performance.now();
  el.processingText.textContent = text;
  el.processingOverlay.classList.remove('hidden');
  updateElapsed();
  clearInterval(overlayTimer);
  overlayTimer = setInterval(updateElapsed, 100);
}

function updateElapsed() {
  el.processingElapsed.textContent = `${((performance.now() - overlayStart) / 1000).toFixed(1)}s`;
}

function clearOverlay() {
  clearInterval(overlayTimer);
  el.processingOverlay.classList.add('hidden');
}

function setMeta(target, message) {
  target.textContent = message;
}

function once(target, event) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    target.addEventListener(event, () => resolve(), { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

function seekVideo(video, time) {
  return new Promise((resolve, reject) => {
    const onSeeked = () => resolve();
    const onError = (e) => reject(e);
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = Math.min(Math.max(time, 0), Math.max(video.duration - 0.02, 0));
  });
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(img.src);
      resolve(img);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

async function initDb() {
  db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode = 'readonly') {
  return db.transaction(store, mode).objectStore(store);
}

async function putPerson(person) {
  await new Promise((resolve, reject) => {
    const req = tx(STORE, 'readwrite').put(person);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function deletePerson(id) {
  await new Promise((resolve, reject) => {
    const req = tx(STORE, 'readwrite').delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function getAllPeople() {
  return new Promise((resolve, reject) => {
    const req = tx(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function refreshGallery() {
  const people = await getAllPeople();
  el.galleryList.innerHTML = '';

  if (!people.length) {
    el.galleryList.innerHTML = '<li>No enrollments yet.</li>';
    return;
  }

  for (const person of people) {
    const li = document.createElement('li');
    const info = document.createElement('div');
    info.innerHTML = `<strong>${escapeHtml(person.name)}</strong><br><small>${new Date(person.createdAt).toLocaleString()} · ${person.descriptors?.length || 0} descriptors</small>`;

    const remove = document.createElement('button');
    remove.className = 'ghost';
    remove.textContent = 'Delete';
    remove.addEventListener('click', async () => {
      await deletePerson(person.id);
      await refreshGallery();
    });

    li.appendChild(info);
    li.appendChild(remove);
    el.galleryList.appendChild(li);
  }
}

async function exportGallery() {
  const people = await getAllPeople();
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    people: people.map(({ id, name, note, createdAt, descriptors }) => ({ id, name, note, createdAt, descriptors }))
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `face-gallery-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function importGallery(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    const payload = JSON.parse(await file.text());
    if (!Array.isArray(payload.people)) throw new Error('Invalid import format.');
    for (const person of payload.people) {
      if (!person?.id || !Array.isArray(person.descriptors)) continue;
      await putPerson({
        id: person.id,
        name: String(person.name || 'Unknown'),
        note: String(person.note || ''),
        createdAt: String(person.createdAt || new Date().toISOString()),
        descriptors: person.descriptors.map((desc) => Array.from(desc || []))
      });
    }
    await refreshGallery();
    setMeta(el.enrollStatus, 'Import complete.');
  } catch (error) {
    setMeta(el.enrollStatus, `Import failed: ${error.message}`);
  }
}

function escapeHtml(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (char) => map[char]);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
}
