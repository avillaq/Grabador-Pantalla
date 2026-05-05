import {
  ui,
  setStatus,
  setError,
  setTimer,
  setPreviewStream,
  populateSelect,
  getSettings,
  setControlsState,
  setInputsEnabled,
} from "./modules/ui.js";
import {
  getDisplayStream,
  getCameraStream,
  getMicStream,
  mixAudioTracks,
  createCompositeStream,
  stopStreamTracks,
} from "./modules/media.js";
import { createRecorder } from "./modules/recorder.js";

const QUALITY_PRESETS = {
  low: {
    width: 1280,
    height: 720,
    fps: 24,
    videoBitsPerSecond: 2_500_000,
    audioBitsPerSecond: 128_000,
  },
  medium: {
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitsPerSecond: 5_000_000,
    audioBitsPerSecond: 160_000,
  },
  high: {
    width: 1920,
    height: 1080,
    fps: 60,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000,
  },
};

const MODE = {
  SCREEN: "screen",
  SCREEN_MIC: "screen_mic",
  SCREEN_CAM: "screen_cam",
  SCREEN_CAM_MIC: "screen_cam_mic",
  CAM: "cam",
};

let recorder = null;
let recordedChunks = [];
let compositeStop = null;
let audioContext = null;
let timerId = null;
let startTime = 0;
let elapsedMs = 0;

let screenStream = null;
let cameraStream = null;
let micStream = null;
let finalStream = null;

function isScreenMode(mode) {
  return [MODE.SCREEN, MODE.SCREEN_MIC, MODE.SCREEN_CAM, MODE.SCREEN_CAM_MIC].includes(
    mode
  );
}

function needsCamera(mode) {
  return [MODE.SCREEN_CAM, MODE.SCREEN_CAM_MIC, MODE.CAM].includes(mode);
}

function needsMic(mode) {
  return [MODE.SCREEN_MIC, MODE.SCREEN_CAM_MIC].includes(mode);
}

function updateInputAvailability() {
  const { mode } = getSettings();
  setInputsEnabled({
    cameraEnabled: needsCamera(mode),
    micEnabled: needsMic(mode),
  });
}

async function requestPermissions({ needsCam, needsMic }) {
  if (!needsCam && !needsMic) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: needsCam,
      audio: needsMic,
    });
    stopStreamTracks(stream);
  } catch (error) {
    throw new Error("Permisos denegados para camara o microfono.");
  }
}

async function refreshDevices() {
  try {
    const { mode } = getSettings();
    await requestPermissions({
      needsCam: needsCamera(mode),
      needsMic: needsMic(mode),
    });
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices.filter((device) => device.kind === "videoinput");
    const mics = devices.filter((device) => device.kind === "audioinput");

    populateSelect(ui.cameraSelect, cameras, "Camara no disponible");
    populateSelect(ui.micSelect, mics, "Microfono no disponible");
    updateInputAvailability();
  } catch (error) {
    setError("No se pudieron cargar los dispositivos.");
  }
}

function resetState() {
  recordedChunks = [];
  elapsedMs = 0;
  setPreviewStream(null);
  setTimer(0);
  setControlsState({
    isRecording: false,
    isPaused: false,
    canPause: false,
    canStop: false,
  });
  setStatus("Listo", "idle");
  setError("");
}

function startTimer() {
  startTime = performance.now();
  timerId = window.setInterval(() => {
    const elapsed = elapsedMs + (performance.now() - startTime);
    setTimer(elapsed);
  }, 250);
}

function stopTimer() {
  if (timerId) {
    window.clearInterval(timerId);
    timerId = null;
    elapsedMs += performance.now() - startTime;
  }
}

function cleanupStreams() {
  if (compositeStop) {
    compositeStop();
    compositeStop = null;
  }
  stopStreamTracks(screenStream);
  stopStreamTracks(cameraStream);
  stopStreamTracks(micStream);
  stopStreamTracks(finalStream);
  screenStream = null;
  cameraStream = null;
  micStream = null;
  finalStream = null;
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }
}

function bindScreenEnded(stream) {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  track.addEventListener("ended", () => stopRecording(true), { once: true });
}

async function buildStreams(settings) {
  const quality = QUALITY_PRESETS[settings.quality] || QUALITY_PRESETS.medium;
  const screenNeeded = isScreenMode(settings.mode);
  const cameraNeeded = needsCamera(settings.mode);
  const micNeeded = needsMic(settings.mode);

  if (screenNeeded) {
    screenStream = await getDisplayStream({
      width: quality.width,
      height: quality.height,
      fps: quality.fps,
      withAudio: true,
    });
    bindScreenEnded(screenStream);
  }

  if (cameraNeeded) {
    if (!settings.cameraId) {
      throw new Error("No hay camara disponible.");
    }
    cameraStream = await getCameraStream({
      deviceId: settings.cameraId,
      width: quality.width,
      height: quality.height,
      fps: quality.fps,
    });
  }

  if (micNeeded) {
    if (!settings.micId) {
      throw new Error("No hay microfono disponible.");
    }
    micStream = await getMicStream({ deviceId: settings.micId });
  }

  let baseStream = null;

  if (screenNeeded && cameraNeeded) {
    const composite = await createCompositeStream({
      screenStream,
      cameraStream,
      width: quality.width,
      height: quality.height,
      fps: quality.fps,
    });
    compositeStop = composite.stop;
    baseStream = composite.stream;
  } else if (screenNeeded) {
    baseStream = screenStream;
  } else if (cameraNeeded) {
    baseStream = cameraStream;
  }

  const { track, context } = mixAudioTracks(screenStream, micStream);
  audioContext = context;

  if (baseStream && track) {
    finalStream = new MediaStream([...baseStream.getVideoTracks(), track]);
  } else if (baseStream) {
    finalStream = new MediaStream(baseStream.getTracks());
  } else {
    throw new Error("No se pudo construir la captura.");
  }

  return { stream: finalStream, quality };
}

async function startRecording() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    setError("Este navegador no soporta grabacion de pantalla.");
    return;
  }

  setError("");
  elapsedMs = 0;
  setTimer(0);
  setControlsState({
    isRecording: true,
    isPaused: false,
    canPause: true,
    canStop: true,
  });
  setStatus("Preparando...", "idle");

  try {
    const settings = getSettings();
    await requestPermissions({
      needsCam: needsCamera(settings.mode),
      needsMic: needsMic(settings.mode),
    });
    const { stream, quality } = await buildStreams(settings);

    setPreviewStream(stream);

    const recorderSetup = createRecorder(stream, quality);
    recorder = recorderSetup.recorder;
    recordedChunks = [];

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) recordedChunks.push(event.data);
    };

    recorder.onerror = () => {
      setError("Ocurrio un error en la grabacion.");
    };

    recorder.onstop = () => {
      const mimeType = recorderSetup.mimeType || "video/webm";
      const recordingBlob = new Blob(recordedChunks, { type: mimeType });
      downloadRecording(recordingBlob, settings.fileName);
      setControlsState({
        isRecording: false,
        isPaused: false,
        canPause: false,
        canStop: false,
      });
      setStatus("Finalizado", "idle");
      stopTimer();
      cleanupStreams();
    };

    recorder.start(500);
    startTimer();
    setStatus("Grabando", "recording");
  } catch (error) {
    setError(error.message || "No se pudo iniciar la grabacion.");
    cleanupStreams();
    setControlsState({
      isRecording: false,
      isPaused: false,
      canSave: false,
      canPause: false,
      canStop: false,
    });
    setStatus("Listo", "idle");
  }
}

function stopRecording(fromEnded = false) {
  if (!recorder || recorder.state === "inactive") {
    if (fromEnded) cleanupStreams();
    return;
  }
  recorder.stop();
}

function togglePause() {
  if (!recorder) return;
  if (recorder.state === "recording") {
    recorder.pause();
    setStatus("En pausa", "paused");
    setControlsState({
      isRecording: true,
      isPaused: true,
      canSave: false,
      canPause: true,
      canStop: true,
    });
    stopTimer();
  } else if (recorder.state === "paused") {
    recorder.resume();
    setStatus("Grabando", "recording");
    setControlsState({
      isRecording: true,
      isPaused: false,
      canSave: false,
      canPause: true,
      canStop: true,
    });
    startTimer();
  }
}

function downloadRecording(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${fileName}.webm`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function init() {
  resetState();
  refreshDevices();
  updateInputAvailability();

  ui.mode.addEventListener("change", () => {
    updateInputAvailability();
  });

  ui.refreshDevicesBtn.addEventListener("click", refreshDevices);
  ui.startBtn.addEventListener("click", startRecording);
  ui.stopBtn.addEventListener("click", () => stopRecording(false));
  ui.pauseBtn.addEventListener("click", togglePause);

  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", refreshDevices);
  }
}

init();
