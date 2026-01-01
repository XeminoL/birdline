import { scanVideo, grabFrame, workSize } from './scan.mjs';
import { CourtView } from './court-view.mjs';
import { whiteness, snapCorners, lineAgreement } from '../physics/snap.mjs';
import { cameraFromCorners, scaleCamera, project } from '../physics/camera.mjs';
import { lines, netTop } from '../physics/court.mjs';

const CORNER_NAMES = ['far left', 'far right', 'near right', 'near left'];
const WORK_NOISE = 1.5;
const STILL_AT = 0.2;
const KMH = 3.6;
const SAMPLE = 'sample/rally.mp4';

const $ = (id) => document.getElementById(id);
const state = { corners: [], camera: null, game: 'singles', file: null };
const courtView = new CourtView($('court'));

function setStep(name) {
  document.body.dataset.step = name;
}

function say(id, text) {
  $(id).textContent = text;
}

function drawStill() {
  const video = $('video');
  const canvas = $('taps');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  context.drawImage(video, 0, 0);
  const size = Math.max(3, canvas.width / 320);
  context.lineWidth = size;
  if (state.camera) {
    context.strokeStyle = '#f2b134';
    for (const [a, b] of lines()) {
      const p = project(state.camera, a);
      const q = project(state.camera, b);
      context.beginPath();
      context.moveTo(p[0], p[1]);
      context.lineTo(q[0], q[1]);
      context.stroke();
    }
    context.strokeStyle = '#e0583c';
    context.beginPath();
    netTop().forEach((point, i) => {
      const [u, v] = project(state.camera, point);
      if (i) context.lineTo(u, v);
      else context.moveTo(u, v);
    });
    context.stroke();
  }
  context.fillStyle = '#e0583c';
  for (const [u, v] of state.corners) {
    context.beginPath();
    context.arc(u, v, 2 * size, 0, 2 * Math.PI);
    context.fill();
  }
}

function promptCorner() {
  const next = state.corners.length;
  if (next < 4) say('tap-hint', `Tap the ${CORNER_NAMES[next]} corner of the court, on the outside line.`);
}

function finishCorners() {
  const video = $('video');
  const frame = grabFrame(video);
  const map = whiteness(frame.data, frame.width, frame.height);
  const snapped = snapCorners(map, state.corners);
  state.corners = snapped.corners;
  state.camera = cameraFromCorners(snapped.corners, frame.width, frame.height);
  const agreement = lineAgreement(map, state.camera, lines(), project).overall;
  say('tap-hint', `Check the yellow lines sit on the court lines and the red line on top of the net (${Math.round(100 * agreement)}% of the court lines line up). If not, start the corners again.`);
  $('go').disabled = false;
  drawStill();
}

function onTap(event) {
  if (state.corners.length >= 4) return;
  const canvas = $('taps');
  const box = canvas.getBoundingClientRect();
  state.corners.push([((event.clientX - box.left) * canvas.width) / box.width, ((event.clientY - box.top) * canvas.height) / box.height]);
  drawStill();
  if (state.corners.length === 4) finishCorners();
  else promptCorner();
}

function resetCorners() {
  state.corners = [];
  state.camera = null;
  $('go').disabled = true;
  drawStill();
  promptCorner();
}

function loadFile(file) {
  if (!file) return;
  state.file = file;
  const video = $('video');
  video.src = URL.createObjectURL(file);
  video.onloadeddata = () => {
    video.currentTime = Math.min(STILL_AT, video.duration / 2);
    video.onseeked = () => {
      video.onseeked = null;
      setStep('corners');
      resetCorners();
    };
  };
  video.onerror = () => say('drop-hint', 'This file did not open as a video in this browser. MP4 from a phone usually works.');
}

function centimetres(metres) {
  return `${Math.max(0, Math.round(100 * Math.abs(metres)))} cm`;
}

function verdictSentence(finish) {
  const { word, margin, sigma, edge } = finish.verdict;
  const spread = `give or take ${centimetres(sigma)}`;
  if (word === 'IN') return `Landed ${centimetres(margin)} inside the ${edge}, ${spread}.`;
  if (word === 'OUT') return `Landed ${centimetres(margin)} past the ${edge}, ${spread}.`;
  return `About ${centimetres(margin)} from the ${edge}, ${spread}. That is closer than this video can tell.`;
}

function showResult({ flights, finish }) {
  setStep('result');
  courtView.show({ flights, finish });
  const verdict = $('verdict');
  if (!finish) {
    verdict.textContent = 'No call';
    verdict.dataset.word = 'none';
    say('verdict-line', 'No shuttle flight was found. A steady phone with the whole court in view works best.');
    $('facts').replaceChildren();
    return;
  }
  verdict.textContent = finish.verdict.word === 'TOO CLOSE' ? 'Too close' : finish.verdict.word;
  verdict.dataset.word = finish.verdict.word.toLowerCase().replace(' ', '-');
  say('verdict-line', verdictSentence(finish));
  const last = flights[flights.length - 1];
  const unseen = Math.max(0, finish.time - last.t1);
  const facts = [
    `Last shot left the racket at ${Math.round(finish.launchSpeed * KMH)} km/h and came down at ${Math.round(finish.landingSpeed * KMH)} km/h.`,
    `Air drag took ${Math.round(100 * finish.dragShare)}% of its energy on the way.`,
    `The shuttle was followed for ${last.t1 - last.t0 < 1 ? (last.t1 - last.t0).toFixed(2) : (last.t1 - last.t0).toFixed(1)} s. The last ${unseen.toFixed(2)} s before it touched down comes from the flight equation.`,
  ];
  $('facts').replaceChildren(...facts.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  drawReplay(flights);
}

function drawReplay(flights) {
  const video = $('video');
  const canvas = $('trail');
  const { width } = workSize(video);
  const factor = video.videoWidth / width;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const paint = () => {
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.lineWidth = Math.max(2, canvas.width / 480);
    context.strokeStyle = '#f2b134';
    for (const flight of flights) {
      const points = video.paused ? flight.pixels : flight.pixels.filter((p) => p.t <= video.currentTime + 1e-3);
      if (points.length < 2) continue;
      context.beginPath();
      points.forEach((p, i) => (i ? context.lineTo(p.pixel[0] * factor, p.pixel[1] * factor) : context.moveTo(p.pixel[0] * factor, p.pixel[1] * factor)));
      context.stroke();
    }
    if (!video.paused && !video.ended) video.requestVideoFrameCallback(paint);
  };
  video.onplay = () => video.requestVideoFrameCallback(paint);
  video.onseeked = paint;
  video.onpause = paint;
  video.controls = true;
  video.playbackRate = 1;
  video.currentTime = 0;
  paint();
}

async function run() {
  setStep('working');
  const video = $('video');
  const scanned = await scanVideo(video, (share) => ($('progress').value = share));
  const workCamera = scaleCamera(state.camera, scanned.width / video.videoWidth);
  say('working-hint', 'Fitting the flight. This can take half a minute.');
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    worker.terminate();
    showResult(data);
  };
  worker.onerror = () => {
    worker.terminate();
    setStep('corners');
    say('tap-hint', 'Something went wrong while fitting the flight. Try the corners again.');
  };
  worker.postMessage({ frames: scanned.frames.map((f) => ({ ...f, camera: workCamera })), noise: WORK_NOISE, width: scanned.width, game: state.game });
}

async function loadSample() {
  say('drop-hint', 'Loading the sample rally.');
  try {
    const blob = await (await fetch(SAMPLE)).blob();
    loadFile(new File([blob], 'rally.mp4', { type: 'video/mp4' }));
  } catch {
    say('drop-hint', 'The sample did not load. Check the connection and try again.');
  }
}

function wire() {
  $('file').addEventListener('change', (e) => loadFile(e.target.files[0]));
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => e.preventDefault());
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    loadFile(e.dataTransfer.files[0]);
  });
  $('sample').addEventListener('click', loadSample);
  $('taps').addEventListener('click', onTap);
  $('redo').addEventListener('click', resetCorners);
  $('go').addEventListener('click', run);
  $('again').addEventListener('click', () => location.reload());
  for (const input of document.querySelectorAll('input[name="game"]')) input.addEventListener('change', (e) => (state.game = e.target.value));
  setStep('drop');
}

wire();