import {
  computeEvenDimensions,
  computeFitRect,
  computePipMargin,
  computePipRect,
  computeSplitLayout,
} from "./utils.js";

const loadedWorkletContexts = new WeakSet();

function applyVideoContentHint(stream, hint) {
  if (!stream || !hint) return stream;
  stream.getVideoTracks().forEach((track) => {
    try {
      if (track && "contentHint" in track) {
        track.contentHint = hint;
      }
    } catch {
      // Ignorar si el navegador bloquea la propiedad
    }
  });
  return stream;
}

async function getDisplayStream({ width, height, fps, withAudio }) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      cursor: "always",
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: fps },
    },
    audio: !!withAudio,
  });
  return applyVideoContentHint(stream, "detail");
}

async function getCameraStream({ deviceId, width, height, fps }) {
  const baseVideo = {
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: fps },
  };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { ...baseVideo, deviceId: { exact: deviceId } } : baseVideo,
      audio: false,
    });
    return applyVideoContentHint(stream, "motion");
  } catch (error) {
    if (deviceId && (error?.name === "OverconstrainedError" || error?.name === "NotFoundError")) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: baseVideo,
        audio: false,
      });
      return applyVideoContentHint(stream, "motion");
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
 * limitador suave anti-clipping y nodos reutilizables para el vúmetro.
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
      micTapNode: null,
      micAnalyser: null,
      setMicMuted: () => {},
    };
  }

  if (!micAudioTracks.length) {
    return {
      track: screenAudioTracks[0],
      context: null,
      micTapNode: null,
      micAnalyser: null,
      setMicMuted: () => {},
    };
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let context;
  try {
    context = new AudioCtx({ latencyHint: "playback" });
  } catch {
    context = new AudioCtx();
  }
  if (context.state === "suspended") {
    await context.resume();
  }

  const destination = context.createMediaStreamDestination();
  destination.channelCount = 2;
  destination.channelCountMode = "explicit";

  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -6;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.12;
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
    micTapNode: micGain,
    micAnalyser,
    setMicMuted(muted) {
      micGain.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.015);
    },
  };
}

/**
 * Conecta un vúmetro basado en AudioWorklet fuera del hilo principal,
 * reutilizando el AudioContext/nodo existente cuando está disponible.
 */
async function startAudioWorkletMeter({
  context = null,
  sourceNode = null,
  stream = null,
  onLevel = null,
  intervalMs = 45,
} = {}) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx || !("audioWorklet" in AudioCtx.prototype)) {
    return null;
  }

  const ownsContext = !context;
  let activeContext = context;
  if (!activeContext) {
    try {
      activeContext = new AudioCtx({ latencyHint: "playback" });
    } catch {
      activeContext = new AudioCtx();
    }
  }

  try {
    if (activeContext.state === "suspended") {
      await activeContext.resume();
    }

    if (!loadedWorkletContexts.has(activeContext)) {
      await activeContext.audioWorklet.addModule(new URL("./volumeProcessor.js", import.meta.url));
      loadedWorkletContexts.add(activeContext);
    }

    const inputSource =
      sourceNode || (stream ? activeContext.createMediaStreamSource(stream) : null);
    if (!inputSource) {
      if (ownsContext && activeContext.state !== "closed") {
        activeContext.close().catch(() => {});
      }
      return null;
    }

    const workletNode = new AudioWorkletNode(activeContext, "mic-volume-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      processorOptions: {
        intervalMs,
        gainFactor: 3.2,
      },
    });

    const silentSink = activeContext.createGain();
    silentSink.gain.value = 0;

    workletNode.port.onmessage = (event) => {
      if (event?.data?.type === "level" && typeof onLevel === "function") {
        onLevel(event.data.level);
      }
    };

    inputSource.connect(workletNode);
    workletNode.connect(silentSink);
    silentSink.connect(activeContext.destination);

    return {
      stop() {
        try {
          workletNode.port.postMessage({ type: "stop" });
        } catch {
          // Ignorar
        }
        try {
          inputSource.disconnect(workletNode);
        } catch {
          // Ignorar
        }
        try {
          workletNode.disconnect();
          silentSink.disconnect();
        } catch {
          // Ignorar
        }
        if (ownsContext && activeContext.state !== "closed") {
          activeContext.close().catch(() => {});
        }
      },
    };
  } catch (err) {
    if (ownsContext && activeContext && activeContext.state !== "closed") {
      activeContext.close().catch(() => {});
    }
    throw err;
  }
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
  const r = Math.min(Math.max(0, radius), width / 2, height / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, width, height, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

function drawCameraOverlay(ctx, cameraVideo, rect, mirror) {
  const fit = computeFitRect(cameraVideo.videoWidth, cameraVideo.videoHeight, rect, "cover");

  ctx.save();
  drawRoundedRectPath(ctx, rect.x + 2, rect.y + 4, rect.width, rect.height, rect.radius);
  ctx.fillStyle = "rgba(2, 6, 23, 0.35)";
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, rect.radius);
  ctx.clip();

  if (mirror) {
    ctx.translate(rect.x + rect.width, rect.y);
    ctx.scale(-1, 1);
    ctx.drawImage(
      cameraVideo,
      fit.sx,
      fit.sy,
      fit.sWidth,
      fit.sHeight,
      0,
      0,
      fit.dWidth,
      fit.dHeight
    );
  } else {
    ctx.drawImage(
      cameraVideo,
      fit.sx,
      fit.sy,
      fit.sWidth,
      fit.sHeight,
      fit.dx,
      fit.dy,
      fit.dWidth,
      fit.dHeight
    );
  }
  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, rect.radius);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
  ctx.stroke();
  ctx.restore();
}

/**
 * Crea un stream compuesto (Pantalla + PIP o Split de cámara) usando un Web Worker como reloj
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
  pipShape = "landscape",
  pipMirror = true,
  pipCustomPos = null,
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
    pipShape,
    pipMirror,
    pipCustomPos: pipCustomPos ? { ...pipCustomPos } : null,
    paused: false,
    stopped: false,
  };

  let cachedPipKey = "";
  let cachedPipRect = null;
  let cachedSplitKey = "";
  let cachedSplitLayout = null;

  const getPipRect = () => {
    const customKey = state.pipCustomPos ? `${state.pipCustomPos.x},${state.pipCustomPos.y}` : "";
    const key = `${canvas.width}x${canvas.height}:${cameraVideo.videoWidth}x${cameraVideo.videoHeight}:${state.pipScale}:${state.pipPosition}:${state.pipShape}:${customKey}`;
    if (key !== cachedPipKey || !cachedPipRect) {
      cachedPipKey = key;
      cachedPipRect = computePipRect({
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        cameraWidth: cameraVideo.videoWidth,
        cameraHeight: cameraVideo.videoHeight,
        pipScale: state.pipScale,
        pipPosition: state.pipPosition,
        pipShape: state.pipShape,
        pipCustomPos: state.pipCustomPos,
      });
    }
    return cachedPipRect;
  };

  const getSplitLayout = () => {
    const key = `${canvas.width}x${canvas.height}:${cameraVideo.videoWidth}x${cameraVideo.videoHeight}:${state.pipScale}:${state.pipShape}`;
    if (key !== cachedSplitKey || !cachedSplitLayout) {
      cachedSplitKey = key;
      cachedSplitLayout = computeSplitLayout({
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        cameraWidth: cameraVideo.videoWidth,
        cameraHeight: cameraVideo.videoHeight,
        pipScale: state.pipScale,
        pipShape: state.pipShape,
      });
    }
    return cachedSplitLayout;
  };

  const drawFrame = () => {
    if (state.stopped || state.paused) return;

    if (state.pipPosition === "split") {
      const { screenRect, cameraRect } = getSplitLayout();
      ctx.fillStyle = "#060911";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      drawRoundedRectPath(ctx, screenRect.x, screenRect.y, screenRect.width, screenRect.height, screenRect.radius);
      ctx.fillStyle = "#000000";
      ctx.fill();
      ctx.clip();

      if (screenVideo.readyState >= 2 && screenVideo.videoWidth > 0) {
        const fit = computeFitRect(screenVideo.videoWidth, screenVideo.videoHeight, screenRect, "contain");
        ctx.drawImage(
          screenVideo,
          fit.sx,
          fit.sy,
          fit.sWidth,
          fit.sHeight,
          fit.dx,
          fit.dy,
          fit.dWidth,
          fit.dHeight
        );
      }
      ctx.restore();

      ctx.save();
      drawRoundedRectPath(ctx, screenRect.x, screenRect.y, screenRect.width, screenRect.height, screenRect.radius);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.stroke();
      ctx.restore();

      if (cameraVideo.readyState >= 2 && cameraVideo.videoWidth > 0) {
        drawCameraOverlay(ctx, cameraVideo, cameraRect, state.pipMirror);
      }
      return;
    }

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
      drawCameraOverlay(ctx, cameraVideo, getPipRect(), state.pipMirror);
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
    if (typeof next.pipShape === "string") state.pipShape = next.pipShape;
    if (typeof next.pipMirror === "boolean") state.pipMirror = next.pipMirror;
    if (next.pipCustomPos && typeof next.pipCustomPos === "object") {
      state.pipCustomPos = { x: next.pipCustomPos.x, y: next.pipCustomPos.y };
    }
  };

  const getMetrics = () => ({
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    pipPosition: state.pipPosition,
    pipShape: state.pipShape,
    pipRect: state.pipPosition === "split" ? null : getPipRect(),
    margin: computePipMargin(canvas.width),
  });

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

  return { stream, pause, resume, stop, updateOptions, getMetrics };
}

export {
  getDisplayStream,
  getCameraStream,
  getMicStream,
  mixAudioTracks,
  startAudioWorkletMeter,
  createCompositeStream,
  stopStreamTracks,
};
