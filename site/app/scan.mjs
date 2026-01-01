import { toGray, candidates } from '../physics/detect.mjs';

export const WORK_WIDTH = 960;
const PLAYBACK_RATE = 0.5;

export function workSize(video) {
  const width = Math.min(WORK_WIDTH, video.videoWidth);
  return { width, height: Math.round((video.videoHeight * width) / video.videoWidth) };
}

export function grabFrame(video, width = video.videoWidth, height = video.videoHeight) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(video, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

export function scanVideo(video, onProgress) {
  const { width, height } = workSize(video);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const grays = [];
  const frames = [];
  return new Promise((resolve, reject) => {
    const step = (_, meta) => {
      context.drawImage(video, 0, 0, width, height);
      grays.push(toGray(context.getImageData(0, 0, width, height).data, width, height));
      frames.push({ t: meta.mediaTime, candidates: [] });
      if (grays.length >= 3) {
        const middle = grays.length - 2;
        frames[middle].candidates = candidates(grays[middle - 1], grays[middle], grays[middle + 1], width, height);
        grays[middle - 1] = null;
      }
      onProgress(video.currentTime / video.duration);
      if (!video.ended) video.requestVideoFrameCallback(step);
    };
    video.onended = () => resolve({ frames, width, height });
    video.onerror = () => reject(new Error('The video could not be played.'));
    video.currentTime = 0;
    video.muted = true;
    video.playbackRate = PLAYBACK_RATE;
    video.requestVideoFrameCallback(step);
    video.play().catch(reject);
  });
}