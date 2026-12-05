import { computeEvenDimensions, computePipRect } from "./utils.js";

async function getDisplayStream({ width, height, fps, withAudio }) {
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      cursor: "always",
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: fps },
    },
    audio: !!withAudio,
  });
}

async function getCameraStream({ deviceId, width, height, fps }) {
  const baseVideo = {
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: fps },
  };
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { ...baseVideo, deviceId: { exact: deviceId } } : baseVideo,
      audio: false,
    });
  } catch (error) {
    if (deviceId && (error?.name === "OverconstrainedError" || error?.name === "NotFoundError")) {
      return navigator.mediaDevices.getUserMedia({
        video: baseVideo,
        audio: false,
      });
    }
    throw error;
  }
}

async function getMicStream({ deviceId }) {
  const baseAudio = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { ...baseAudio, deviceId: { exact: deviceId } } : baseAudio,
      video: false,
    });
  } catch (error) {
    if (deviceId && (error?.name === "OverconstrainedError" || error?.name === "NotFoundError")) {
      return navigator.mediaDevices.getUserMedia({
        audio: baseAudio,
        video: false,
      });
    }
    throw error;
  }
}

function stopStreamTracks(stream) {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

/**
 * Mezcla las pistas de audio del sistema y del micrófono con control de ganancia,
 * compresor anti-clipping y un AnalyserNode reutilizable para el vúmetro.
 * Si solo hay audio de pantalla/pestaña (sin micrófono), devuelve la pista directa
 * para evitar re-muestreo y desfase de reloj en AudioContext al minimizar.
 */
async function mixAudioTracks({ screenStream, micStream }) {
  const screenAudioTracks = screenStream ? screenStream.getAudioTracks() : [];
  const micAudioTracks = micStream ? micStream.getAudioTracks() : [];

  if (!screenAudioTracks.length && !micAudioTracks.length) {
    return {
      track: null,
      context: null,
      micAnalyser: null,
      setMicMuted: () => {},
    };
  }

  if (!micAudioTracks.length) {
    return {
      track: screenAudioTracks[0],
      context: null,
      micAnalyser: null,
      setMicMuted: () => {},
    };
  }

  const context = new AudioContext();
  if (context.state === "suspended") {
    await context.resume();
  }

  const destination = context.createMediaStreamDestination();
  destination.channelCount = 2;
  destination.channelCountMode = "explicit";

  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.2;
  compressor.connect(destination);

  if (screenAudioTracks.length) {
    const systemGain = context.createGain();
    systemGain.gain.value = 1;
    screenAudioTracks.forEach((track) => {
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(systemGain);
    });
    systemGain.connect(compressor);
  }

  const micGain = context.createGain();
  micGain.gain.value = 1;
  const micAnalyser = context.createAnalyser();
  micAnalyser.fftSize = 512;

  micAudioTracks.forEach((track) => {
    const source = context.createMediaStreamSource(new MediaStream([track]));
    source.connect(micGain);
  });
  micGain.connect(micAnalyser);
  micGain.connect(compressor);

  return {
    track: destination.stream.getAudioTracks()[0] || null,
    context,
    micAnalyser,
    setMicMuted(muted) {
      micGain.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.015);
    },
  };
}

function waitForVideoReady(video) {
  return new Promise((resolve) => {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      resolve();
      return;
    }
    const onReady = () => {
      if (video.videoWidth > 0 || video.readyState >= 2) {
        video.removeEventListener("loadedmetadata", onReady);
        video.removeEventListener("loadeddata", onReady);
        resolve();
      }
    };
    video.addEventListener("loadedmetadata", onReady);
    video.addEventListener("loadeddata", onReady);
  });
}

function drawRoundedRectPath(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, width, height, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }
}

/**
 * Crea un stream compuesto (Pantalla + PIP de cámara) usando un Web Worker como reloj
 * para evitar el throttling de requestAnimationFrame en segundo plano.
 */
async function createCompositeStream({
  screenStream,
  cameraStream,
  width,
  height,
  fps = 30,
  pipScale = 0.25,
  pipPosition = "bottom-right",
  pipMirror = true,
}) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const screenVideo = document.createElement("video");
  screenVideo.srcObject = screenStream;
  screenVideo.muted = true;
  screenVideo.playsInline = true;

  const cameraVideo = document.createElement("video");
  cameraVideo.srcObject = cameraStream;
  cameraVideo.muted = true;
  cameraVideo.playsInline = true;

  await Promise.all([
    screenVideo.play(),
    cameraVideo.play(),
    waitForVideoReady(screenVideo),
    waitForVideoReady(cameraVideo),
  ]);

  const screenTrack = screenStream.getVideoTracks()[0];
  const trackSettings = screenTrack?.getSettings() || {};
  const srcWidth = screenVideo.videoWidth || trackSettings.width || width || 1280;
  const srcHeight = screenVideo.videoHeight || trackSettings.height || height || 720;

  const targetSize = computeEvenDimensions(srcWidth, srcHeight, width, height);
  canvas.width = targetSize.width;
  canvas.height = targetSize.height;
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
  }

  const state = {
    pipScale,
    pipPosition,
    pipMirror,
    paused: false,
    stopped: false,
  };

  let cachedPipKey = "";
  let cachedPipRect = null;

  const getPipRect = () => {
    const key = `${canvas.width}x${canvas.height}:${cameraVideo.videoWidth}x${cameraVideo.videoHeight}:${state.pipScale}:${state.pipPosition}`;
    if (key !== cachedPipKey || !cachedPipRect) {
      cachedPipKey = key;
      cachedPipRect = computePipRect({
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        cameraWidth: cameraVideo.videoWidth,
        cameraHeight: cameraVideo.videoHeight,
        pipScale: state.pipScale,
        pipPosition: state.pipPosition,
      });
    }
    return cachedPipRect;
  };

  const drawFrame = () => {
    if (state.stopped || state.paused) return;

    if (screenVideo.readyState >= 2 && screenVideo.videoWidth > 0) {
      const sw = screenVideo.videoWidth;
      const sh = screenVideo.videoHeight;
      const scale = Math.min(canvas.width / sw, canvas.height / sh);
      const drawW = Math.round(sw * scale);
      const drawH = Math.round(sh * scale);
      const offsetX = Math.round((canvas.width - drawW) / 2);
      const offsetY = Math.round((canvas.height - drawH) / 2);

      // Evitar limpiar 2M de píxeles si la captura cubre todo el canvas
      if (offsetX !== 0 || offsetY !== 0 || drawW < canvas.width || drawH < canvas.height) {
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(screenVideo, offsetX, offsetY, drawW, drawH);
    } else {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (cameraVideo.readyState >= 2 && cameraVideo.videoWidth > 0) {
      const rect = getPipRect();

      ctx.save();
      drawRoundedRectPath(ctx, rect.x + 2, rect.y + 4, rect.width, rect.height, rect.radius);
      ctx.fillStyle = "rgba(2, 6, 23, 0.35)";
      ctx.fill();
      ctx.restore();

      ctx.save();
      drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, rect.radius);
      ctx.clip();

      if (state.pipMirror) {
        ctx.translate(rect.x + rect.width, rect.y);
        ctx.scale(-1, 1);
        ctx.drawImage(cameraVideo, 0, 0, rect.width, rect.height);
      } else {
        ctx.drawImage(cameraVideo, rect.x, rect.y, rect.width, rect.height);
      }
      ctx.restore();

      ctx.save();
      drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, rect.radius);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
      ctx.stroke();
      ctx.restore();
    }
  };

  let worker = null;
  let fallbackIntervalId = null;

  const startTicking = () => {
    if (worker) {
      worker.postMessage({ type: "start", fps });
      return;
    }
    if (fallbackIntervalId === null) {
      const intervalMs = Math.max(8, Math.round(1000 / Math.max(1, fps)));
      fallbackIntervalId = window.setInterval(drawFrame, intervalMs);
    }
  };

  const stopTicking = () => {
    if (worker) {
      worker.postMessage({ type: "stop" });
    }
    if (fallbackIntervalId !== null) {
      window.clearInterval(fallbackIntervalId);
      fallbackIntervalId = null;
    }
  };

  drawFrame();

  try {
    worker = new Worker(new URL("./timer.worker.js", import.meta.url));
    worker.onmessage = () => drawFrame();
  } catch {
    worker = null;
  }
  startTicking();

  const stream = canvas.captureStream(fps);

  const updateOptions = (next = {}) => {
    if (typeof next.pipScale === "number") state.pipScale = next.pipScale;
    if (typeof next.pipPosition === "string") state.pipPosition = next.pipPosition;
    if (typeof next.pipMirror === "boolean") state.pipMirror = next.pipMirror;
  };

  const pause = () => {
    if (state.stopped || state.paused) return;
    state.paused = true;
    stopTicking();
  };

  const resume = () => {
    if (state.stopped || !state.paused) return;
    state.paused = false;
    drawFrame();
    startTicking();
  };

  const stop = () => {
    state.stopped = true;
    stopTicking();
    if (worker) {
      worker.terminate();
      worker = null;
    }
    screenVideo.pause();
    cameraVideo.pause();
    screenVideo.srcObject = null;
    cameraVideo.srcObject = null;
  };

  return { stream, pause, resume, stop, updateOptions };
}

export {
  getDisplayStream,
  getCameraStream,
  getMicStream,
  mixAudioTracks,
  createCompositeStream,
  stopStreamTracks,
};
