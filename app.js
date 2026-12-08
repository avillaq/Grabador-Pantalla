import {
  ui,
  setStatus,
  setError,
  setQualityNotice,
  setTimer,
  setPreviewStream,
  setMicMeterVisible,
  setMicMeterLevel,
  setTheme,
  populateSelect,
  getSettings,
  setControlsState,
  setMuteButtonState,
  setDeviceControlsState,
  setPipControlsEnabled,
  setConfigLocked,
} from "./modules/ui.js";
import {
  getDisplayStream,
  getCameraStream,
  getMicStream,
  mixAudioTracks,
  startAudioWorkletMeter,
  createCompositeStream,
  stopStreamTracks,
} from "./modules/media.js";
import { createRecorder } from "./modules/recorder.js";
import { createWakeLockController } from "./modules/wakeLock.js";
import {
  computeFitRect,
  normalizePipPosition,
  resolveCameraCaptureQuality,
  sanitizeFileName,
} from "./modules/utils.js";

const PREFS_KEY = "grabador_pantalla_prefs_v2";

const QUALITY_PRESETS = {
  low: {
    width: 1280,
    height: 720,
    fps: 24,
    videoBitsPerSecond: 3_000_000,
    audioBitsPerSecond: 128_000,
  },
  medium: {
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitsPerSecond: 7_500_000,
    audioBitsPerSecond: 160_000,
  },
  high: {
    width: 1920,
    height: 1080,
    fps: 60,
    videoBitsPerSecond: 12_000_000,
    audioBitsPerSecond: 192_000,
  },
  qhd: {
    width: 2560,
    height: 1440,
    fps: 30,
    videoBitsPerSecond: 14_000_000,
    audioBitsPerSecond: 192_000,
  },
  uhd: {
    width: 3840,
    height: 2160,
    fps: 30,
    videoBitsPerSecond: 22_000_000,
    audioBitsPerSecond: 192_000,
  },
};

const PIP_SCALE_MAP = {
  small: 0.2,
  medium: 0.25,
  large: 0.33,
};

const MODE = {
  SCREEN: "screen",
  SCREEN_MIC: "screen_mic",
  SCREEN_CAM: "screen_cam",
  SCREEN_CAM_MIC: "screen_cam_mic",
  CAM_MIC: "cam_mic",
  CAM: "cam",
};

let appState = "idle"; // idle | preparing | recording | paused | finalizing
let recorder = null;
let compositeController = null;
let audioMix = null;
let isMicMuted = false;

let timerId = null;
let startTime = 0;
let elapsedMs = 0;

let screenStream = null;
let cameraStream = null;
let micStream = null;
let finalStream = null;

let idlePreviewStream = null;
let idleMicStream = null;
let idleCameraKey = "";
let idleMicKey = "";
let meterAudioContext = null;
let meterWorkletHandle = null;
let meterRafId = null;
let meterSessionId = 0;
let previewRequestId = 0;
let pipCustomPos = null;

const wakeLock = createWakeLockController({
  isActive: () => appState === "recording",
});

function isScreenMode(mode) {
  return [MODE.SCREEN, MODE.SCREEN_MIC, MODE.SCREEN_CAM, MODE.SCREEN_CAM_MIC].includes(mode);
}

function needsCamera(mode) {
  return [MODE.SCREEN_CAM, MODE.SCREEN_CAM_MIC, MODE.CAM_MIC, MODE.CAM].includes(mode);
}

function needsMic(mode) {
  return [MODE.SCREEN_MIC, MODE.SCREEN_CAM_MIC, MODE.CAM_MIC].includes(mode);
}

function needsPip(mode) {
  return [MODE.SCREEN_CAM, MODE.SCREEN_CAM_MIC].includes(mode);
}

function isStreamLive(stream) {
  return Boolean(stream && stream.getTracks().some((t) => t.readyState === "live"));
}

function loadPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function savePreferences() {
  try {
    const settings = getSettings();
    const isDark = document.documentElement.classList.contains("dark");
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        theme: isDark ? "dark" : "light",
        mode: settings.mode,
        format: settings.format,
        quality: settings.quality,
        pipPosition: settings.pipPosition,
        pipSize: settings.pipSize,
        pipShape: settings.pipShape,
        pipMirror: settings.pipMirror,
        pipCustomPos,
        cameraId: settings.cameraId,
        micId: settings.micId,
      })
    );
  } catch {
    // Ignorar errores de almacenamiento privado
  }
}

function applySavedPreferences() {
  const prefs = loadPreferences();
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
  const isDark = prefs.theme ? prefs.theme === "dark" : Boolean(prefersDark);
  setTheme(isDark);

  if (prefs.mode && [...ui.mode.options].some((o) => o.value === prefs.mode)) {
    ui.mode.value = prefs.mode;
  }
  if (prefs.format && [...ui.format.options].some((o) => o.value === prefs.format)) {
    ui.format.value = prefs.format;
  }
  if (prefs.quality && [...ui.quality.options].some((o) => o.value === prefs.quality)) {
    ui.quality.value = prefs.quality;
  }
  if (prefs.pipPosition && [...ui.pipPosition.options].some((o) => o.value === prefs.pipPosition)) {
    ui.pipPosition.value = prefs.pipPosition;
  }
  if (prefs.pipSize && [...ui.pipSize.options].some((o) => o.value === prefs.pipSize)) {
    ui.pipSize.value = prefs.pipSize;
  }
  if (ui.pipShape && prefs.pipShape && [...ui.pipShape.options].some((o) => o.value === prefs.pipShape)) {
    ui.pipShape.value = prefs.pipShape;
  }
  if (typeof prefs.pipMirror === "boolean") {
    ui.pipMirror.checked = prefs.pipMirror;
  }
  if (
    prefs.pipCustomPos &&
    Number.isFinite(Number(prefs.pipCustomPos.x)) &&
    Number.isFinite(Number(prefs.pipCustomPos.y))
  ) {
    pipCustomPos = {
      x: Math.min(1, Math.max(0, Number(prefs.pipCustomPos.x))),
      y: Math.min(1, Math.max(0, Number(prefs.pipCustomPos.y))),
    };
  }
  return prefs;
}

function updateQualityNotice() {
  const { quality } = getSettings();
  setQualityNotice(
    quality === "uhd"
      ? "4K exige hardware potente y genera archivos más pesados; si notas tirones o lag, usa 2K (1440p)."
      : ""
  );
}

function updateInputAvailability(deviceCounts = {}) {
  const { mode } = getSettings();
  if (!needsMic(mode)) {
    setMicMeterVisible(false);
    setMicMeterLevel(0);
  }
  setDeviceControlsState({
    cameraEnabled: needsCamera(mode),
    micEnabled: needsMic(mode),
    hasCameras: deviceCounts.hasCameras,
    hasMics: deviceCounts.hasMics,
  });
  const pipActive = needsPip(mode);
  setPipControlsEnabled(pipActive);
  if (ui.previewPipHint) {
    ui.previewPipHint.hidden = !pipActive;
  }
  syncPipDragHandle();
}

function stopMicMeter() {
  meterSessionId += 1;
  if (meterWorkletHandle) {
    meterWorkletHandle.stop();
    meterWorkletHandle = null;
  }
  if (meterRafId) {
    cancelAnimationFrame(meterRafId);
    meterRafId = null;
  }
  if (meterAudioContext) {
    meterAudioContext.close().catch(() => {});
    meterAudioContext = null;
  }
  setMicMeterVisible(false);
}

function stopIdleCamera() {
  stopStreamTracks(idlePreviewStream);
  idlePreviewStream = null;
  idleCameraKey = "";
  if (appState === "idle") {
    setPreviewStream(null);
  }
}

function stopIdleMic() {
  stopMicMeter();
  stopStreamTracks(idleMicStream);
  idleMicStream = null;
  idleMicKey = "";
}

function stopIdlePreview() {
  stopIdleMic();
  stopIdleCamera();
}

/**
 * Inicia el vúmetro priorizando un AudioWorklet fuera del hilo principal
 * (reutilizando el AudioContext/nodo de mezcla si ya existe) y cayendo a
 * AnalyserNode + rAF solo si el navegador no soporta AudioWorklet.
 */
async function startMicMeter({
  stream = null,
  context = null,
  sourceNode = null,
  analyser = null,
} = {}) {
  if (!stream && !sourceNode && !analyser) return;
  stopMicMeter();
  const sessionId = meterSessionId;

  try {
    const workletHandle = await startAudioWorkletMeter({
      context,
      sourceNode,
      stream,
      intervalMs: 45,
      onLevel: (level) => {
        if (sessionId === meterSessionId && !document.hidden) {
          setMicMeterLevel(level);
        }
      },
    });
    if (sessionId !== meterSessionId) {
      workletHandle?.stop();
      return;
    }
    if (workletHandle) {
      meterWorkletHandle = workletHandle;
      setMicMeterVisible(true);
      return;
    }
  } catch {
    // Continuar con fallback AnalyserNode si AudioWorklet falla
  }

  try {
    let activeAnalyser = analyser;
    if (!activeAnalyser) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      let ctx;
      try {
        ctx = new AudioCtx({ latencyHint: "playback" });
      } catch {
        ctx = new AudioCtx();
      }
      meterAudioContext = ctx;
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      if (sessionId !== meterSessionId) {
        ctx.close().catch(() => {});
        return;
      }
      const source = ctx.createMediaStreamSource(stream);
      activeAnalyser = ctx.createAnalyser();
      activeAnalyser.fftSize = 512;
      source.connect(activeAnalyser);
    }

    const floatData =
      typeof activeAnalyser.getFloatTimeDomainData === "function"
        ? new Float32Array(activeAnalyser.fftSize)
        : null;
    const byteData = floatData ? null : new Uint8Array(activeAnalyser.fftSize);
    let lastDrawTime = 0;

    const tick = (now) => {
      if (sessionId !== meterSessionId || !activeAnalyser) return;
      if (!document.hidden && now - lastDrawTime >= 45) {
        lastDrawTime = now;
        let rms = 0;
        if (floatData) {
          activeAnalyser.getFloatTimeDomainData(floatData);
          let sum = 0;
          for (let i = 0; i < floatData.length; i++) {
            sum += floatData[i] * floatData[i];
          }
          rms = Math.sqrt(sum / floatData.length);
        } else {
          activeAnalyser.getByteTimeDomainData(byteData);
          let sum = 0;
          for (let i = 0; i < byteData.length; i++) {
            const normalized = (byteData[i] - 128) / 128;
            sum += normalized * normalized;
          }
          rms = Math.sqrt(sum / byteData.length);
        }
        setMicMeterLevel(Math.min(1, rms * 3.2));
      }
      meterRafId = requestAnimationFrame(tick);
    };

    setMicMeterVisible(true);
    meterRafId = requestAnimationFrame(tick);
  } catch {
    if (sessionId === meterSessionId) {
      stopMicMeter();
    }
  }
}

async function refreshDeviceSelects(preferredCameraId = "", preferredMicId = "") {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices.filter((d) => d.kind === "videoinput");
  const mics = devices.filter((d) => d.kind === "audioinput");

  const hasCameras = populateSelect(
    ui.cameraSelect,
    cameras,
    "Cámara no disponible",
    preferredCameraId
  );
  const hasMics = populateSelect(
    ui.micSelect,
    mics,
    "Micrófono no disponible",
    preferredMicId
  );

  return { hasCameras, hasMics };
}

/**
 * Sincroniza la lista de dispositivos y solo reinicia la cámara o el micrófono
 * cuando realmente cambió su configuración o estado.
 */
async function syncDevicesAndPreview({
  preferredCameraId = "",
  preferredMicId = "",
  forceError = false,
  clearError = true,
  forceRestart = false,
} = {}) {
  if (appState !== "idle") return;

  const requestId = ++previewRequestId;
  const settings = getSettings();
  const cameraNeeded = needsCamera(settings.mode);
  const micNeeded = needsMic(settings.mode);

  if (!navigator.mediaDevices?.enumerateDevices) {
    setError("Este navegador no permite listar dispositivos multimedia.");
    return;
  }

  let capturedError = null;

  try {
    const quality = QUALITY_PRESETS[settings.quality] || QUALITY_PRESETS.medium;
    const cameraQuality = resolveCameraCaptureQuality(quality, {
      withScreen: isScreenMode(settings.mode),
    });
    const camIdToUse = settings.cameraId || preferredCameraId;
    const micIdToUse = settings.micId || preferredMicId;

    const nextCameraKey = cameraNeeded
      ? `${camIdToUse}:${cameraQuality.width}x${cameraQuality.height}@${cameraQuality.fps}`
      : "";
    const nextMicKey = micNeeded ? `${micIdToUse}` : "";

    const shouldRestartCamera =
      forceRestart ||
      !cameraNeeded ||
      !isStreamLive(idlePreviewStream) ||
      idleCameraKey !== nextCameraKey;

    const shouldRestartMic =
      forceRestart ||
      !micNeeded ||
      !isStreamLive(idleMicStream) ||
      idleMicKey !== nextMicKey;

    if (shouldRestartCamera) {
      stopIdleCamera();
      if (cameraNeeded) {
        try {
          idlePreviewStream = await getCameraStream({
            deviceId: camIdToUse || undefined,
            width: cameraQuality.width,
            height: cameraQuality.height,
            fps: cameraQuality.fps,
          });
          if (requestId !== previewRequestId || appState !== "idle") {
            stopStreamTracks(idlePreviewStream);
            idlePreviewStream = null;
            return;
          }
          idleCameraKey = nextCameraKey;
          setPreviewStream(idlePreviewStream);
        } catch (camError) {
          capturedError = camError;
        }
      }
    }

    if (shouldRestartMic) {
      stopIdleMic();
      if (micNeeded) {
        try {
          idleMicStream = await getMicStream({
            deviceId: micIdToUse || undefined,
          });
          if (requestId !== previewRequestId || appState !== "idle") {
            stopStreamTracks(idleMicStream);
            idleMicStream = null;
            return;
          }
          idleMicKey = nextMicKey;
          await startMicMeter({ stream: idleMicStream });
        } catch (micError) {
          capturedError = capturedError || micError;
        }
      }
    }

    const counts = await refreshDeviceSelects(preferredCameraId, preferredMicId);
    if (requestId !== previewRequestId || appState !== "idle") return;

    if (cameraNeeded && !camIdToUse && ui.cameraSelect.value && isStreamLive(idlePreviewStream)) {
      idleCameraKey = `${ui.cameraSelect.value}:${cameraQuality.width}x${cameraQuality.height}@${cameraQuality.fps}`;
    }
    if (micNeeded && !micIdToUse && ui.micSelect.value && isStreamLive(idleMicStream)) {
      idleMicKey = `${ui.micSelect.value}`;
    }

    updateInputAvailability(counts);

    if (capturedError) {
      if (
        capturedError?.name === "NotAllowedError" ||
        capturedError?.name === "PermissionDeniedError"
      ) {
        setError("Permisos denegados para cámara o micrófono.");
      } else if (forceError || cameraNeeded || micNeeded) {
        setError(capturedError?.message || "No se pudieron iniciar los dispositivos.");
      }
    } else if (clearError) {
      setError("");
    }
  } catch (error) {
    if (requestId !== previewRequestId) return;
    stopIdlePreview();
    if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
      setError("Permisos denegados para cámara o micrófono.");
    } else if (forceError || cameraNeeded || micNeeded) {
      setError(error?.message || "No se pudieron iniciar los dispositivos.");
    }
    updateInputAvailability({ hasCameras: false, hasMics: false });
  }
}

function startTimer() {
  startTime = performance.now();
  timerId = window.setInterval(() => {
    const elapsed = elapsedMs + (performance.now() - startTime);
    setTimer(elapsed);
  }, 250);
}

function stopTimer() {
  if (timerId !== null) {
    window.clearInterval(timerId);
    timerId = null;
    elapsedMs += performance.now() - startTime;
  }
  return elapsedMs;
}

function cleanupStreams() {
  stopIdlePreview();
  stopMicMeter();

  if (compositeController) {
    compositeController.stop();
    compositeController = null;
  }

  stopStreamTracks(screenStream);
  stopStreamTracks(cameraStream);
  stopStreamTracks(micStream);
  stopStreamTracks(finalStream);

  screenStream = null;
  cameraStream = null;
  micStream = null;
  finalStream = null;

  if (audioMix?.context) {
    audioMix.context.close().catch(() => {});
  }
  audioMix = null;
  isMicMuted = false;
  setPreviewStream(null);
}

function bindTrackEnded(stream) {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    track.addEventListener(
      "ended",
      () => {
        if (appState === "recording" || appState === "paused") {
          stopRecording(true);
        }
      },
      { once: true }
    );
  });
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
    bindTrackEnded(screenStream);
  }

  if (cameraNeeded) {
    const cameraQuality = resolveCameraCaptureQuality(quality, { withScreen: screenNeeded });
    cameraStream = await getCameraStream({
      deviceId: settings.cameraId || undefined,
      width: cameraQuality.width,
      height: cameraQuality.height,
      fps: cameraQuality.fps,
    });
    bindTrackEnded(cameraStream);
  }

  if (micNeeded) {
    micStream = await getMicStream({
      deviceId: settings.micId || undefined,
    });
    bindTrackEnded(micStream);
  }

  let baseStream = null;

  if (screenNeeded && cameraNeeded) {
    compositeController = await createCompositeStream({
      screenStream,
      cameraStream,
      width: quality.width,
      height: quality.height,
      fps: quality.fps,
      pipScale: PIP_SCALE_MAP[settings.pipSize] || 0.25,
      pipPosition: settings.pipPosition,
      pipShape: settings.pipShape,
      pipMirror: settings.pipMirror,
      pipCustomPos,
    });
    baseStream = compositeController.stream;
  } else if (screenNeeded) {
    baseStream = screenStream;
  } else if (cameraNeeded) {
    baseStream = cameraStream;
  }

  audioMix = await mixAudioTracks({ screenStream, micStream });

  if (baseStream && audioMix.track) {
    finalStream = new MediaStream([...baseStream.getVideoTracks(), audioMix.track]);
  } else if (baseStream) {
    finalStream = new MediaStream(baseStream.getTracks());
  } else {
    throw new Error("No se pudo construir la captura.");
  }

  return { stream: finalStream, quality };
}

function restoreToIdle(statusText = "Listo", { resetTimer = true } = {}) {
  appState = "idle";
  recorder = null;
  wakeLock.release();
  if (resetTimer) {
    elapsedMs = 0;
    setTimer(0);
  }
  setConfigLocked(false);
  setControlsState({
    isRecording: false,
    isPaused: false,
    canPause: false,
    canStop: false,
    canStart: true,
  });
  setMuteButtonState({ visible: false, muted: false, disabled: true });
  setStatus(statusText, "idle");
  syncPipDragHandle();
  updateInputAvailability();
}

function handleFatalRecorderError(error) {
  if (appState === "idle") return;
  console.error("Error durante la grabación:", error);
  setError(error?.message || "Ocurrió un error durante la grabación.");
  stopTimer();
  cleanupStreams();
  restoreToIdle("Error");
  syncDevicesAndPreview({ clearError: false });
}

function downloadRecording(blob, fileName, format) {
  const cleanName = sanitizeFileName(fileName, "grabacion");
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${cleanName}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function startRecording() {
  if (appState !== "idle") return;

  const settings = getSettings();
  if (isScreenMode(settings.mode) && !navigator.mediaDevices?.getDisplayMedia) {
    setError("Este navegador no soporta grabación de pantalla.");
    return;
  }

  setError("");
  elapsedMs = 0;
  setTimer(0);
  stopIdlePreview();
  setConfigLocked(true);

  appState = "preparing";
  setStatus("Preparando...", "idle");
  setControlsState({
    isRecording: true,
    isPaused: false,
    canPause: false,
    canStop: false,
    canStart: false,
  });

  let createdRecorder = null;

  try {
    const { stream, quality } = await buildStreams(settings);
    if (appState !== "preparing") {
      cleanupStreams();
      return;
    }

    if (stream.getVideoTracks().every((t) => t.readyState === "ended")) {
      throw new Error("La fuente de video se detuvo antes de iniciar la grabación.");
    }

    setPreviewStream(stream);

    const hasMic = needsMic(settings.mode) && Boolean(micStream);
    if (hasMic) {
      await startMicMeter({
        stream: micStream,
        context: audioMix?.context || null,
        sourceNode: audioMix?.micTapNode || null,
        analyser: audioMix?.micAnalyser || null,
      });
    } else {
      stopMicMeter();
    }

    createdRecorder = await createRecorder(stream, quality, {
      format: settings.format,
      onError: handleFatalRecorderError,
    });

    if (stream.getVideoTracks().every((t) => t.readyState === "ended")) {
      await createdRecorder.stop().catch(() => {});
      throw new Error("La fuente de video se detuvo antes de iniciar la grabación.");
    }

    recorder = createdRecorder;
    recorder.start();
    appState = "recording";
    wakeLock.sync();
    startTimer();
    setStatus("Grabando", "recording");
    setControlsState({
      isRecording: true,
      isPaused: false,
      canPause: true,
      canStop: true,
      canStart: false,
    });
    setMuteButtonState({ visible: hasMic, muted: false, disabled: false });
    syncPipDragHandle();
  } catch (error) {
    console.error("No se pudo iniciar la grabación:", error);
    cleanupStreams();
    const isCancel = error?.name === "NotAllowedError" && isScreenMode(settings.mode);
    setError(
      isCancel
        ? "Selección de pantalla cancelada o permiso denegado."
        : error?.message || "No se pudo iniciar la grabación."
    );
    restoreToIdle("Listo");
    syncDevicesAndPreview({ clearError: false });
  }
}

async function stopRecording(fromEnded = false) {
  if (!recorder || (appState !== "recording" && appState !== "paused")) {
    if (fromEnded) cleanupStreams();
    return;
  }

  appState = "finalizing";
  wakeLock.release();
  stopTimer();
  setStatus("Procesando...", "idle");
  setControlsState({
    isRecording: true,
    isPaused: false,
    canPause: false,
    canStop: false,
    canStart: false,
  });
  setMuteButtonState({ visible: false, muted: false, disabled: true });

  const activeRecorder = recorder;
  const settings = getSettings();

  try {
    const result = await activeRecorder.stop();
    if (appState !== "finalizing") return;
    cleanupStreams();

    if (result?.blob) {
      downloadRecording(result.blob, settings.fileName, result.format);
      restoreToIdle("Finalizado", { resetTimer: false });
    } else {
      restoreToIdle("Listo");
    }

    syncDevicesAndPreview();
  } catch (error) {
    handleFatalRecorderError(error);
  }
}

function togglePause() {
  if (!recorder) return;

  if (appState === "recording") {
    recorder.pause();
    compositeController?.pause?.();
    appState = "paused";
    wakeLock.release();
    stopTimer();
    setStatus("En pausa", "paused");
    setControlsState({
      isRecording: true,
      isPaused: true,
      canPause: true,
      canStop: true,
      canStart: false,
    });
  } else if (appState === "paused") {
    compositeController?.resume?.();
    recorder.resume();
    appState = "recording";
    wakeLock.sync();
    startTimer();
    setStatus("Grabando", "recording");
    setControlsState({
      isRecording: true,
      isPaused: false,
      canPause: true,
      canStop: true,
      canStart: false,
    });
  }
}

function toggleMicMute() {
  if (!audioMix) return;
  isMicMuted = !isMicMuted;
  audioMix.setMicMuted(isMicMuted);
  setMuteButtonState({ visible: true, muted: isMicMuted, disabled: false });
}

function getRenderedPreviewBox() {
  const video = ui.preview;
  const stack = video?.parentElement;
  if (!video || !stack) return null;

  const videoRect = video.getBoundingClientRect();
  const stackRect = stack.getBoundingClientRect();
  if (!videoRect.width || !videoRect.height) return null;

  const sourceW = video.videoWidth || compositeController?.getMetrics?.()?.canvasWidth || 16;
  const sourceH = video.videoHeight || compositeController?.getMetrics?.()?.canvasHeight || 9;
  const content = computeFitRect(
    sourceW,
    sourceH,
    { x: 0, y: 0, width: videoRect.width, height: videoRect.height },
    "contain"
  );

  return {
    left: videoRect.left - stackRect.left - stack.clientLeft + content.dx,
    top: videoRect.top - stackRect.top - stack.clientTop + content.dy,
    width: content.dWidth,
    height: content.dHeight,
  };
}

function syncPipDragHandle() {
  const handle = ui.pipDragHandle;
  if (!handle) return;

  const canDrag =
    Boolean(compositeController) &&
    (appState === "recording" || appState === "paused" || appState === "preparing") &&
    needsPip(getSettings().mode);
  if (!canDrag) {
    handle.hidden = true;
    return;
  }

  const metrics = compositeController.getMetrics?.();
  if (!metrics?.pipRect) {
    handle.hidden = true;
    return;
  }

  const box = getRenderedPreviewBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    handle.hidden = true;
    return;
  }

  const scaleX = box.width / metrics.canvasWidth;
  const scaleY = box.height / metrics.canvasHeight;
  const pip = metrics.pipRect;

  handle.hidden = false;
  handle.style.left = `${Math.round(box.left + pip.x * scaleX)}px`;
  handle.style.top = `${Math.round(box.top + pip.y * scaleY)}px`;
  handle.style.width = `${Math.max(16, Math.round(pip.width * scaleX))}px`;
  handle.style.height = `${Math.max(16, Math.round(pip.height * scaleY))}px`;
  handle.style.borderRadius =
    metrics.pipShape === "circle"
      ? "50%"
      : `${Math.max(4, Math.round((pip.radius || 0) * Math.min(scaleX, scaleY)))}px`;
}

function bindPipDragHandle() {
  const handle = ui.pipDragHandle;
  if (!handle) return;

  let dragState = null;

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !compositeController) return;
    const metrics = compositeController.getMetrics?.();
    const box = getRenderedPreviewBox();
    if (!metrics?.pipRect || !box || !box.width || !box.height) return;

    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    handle.classList.add("is-dragging");
    dragState = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPipX: metrics.pipRect.x,
      startPipY: metrics.pipRect.y,
    };
  });

  handle.addEventListener("pointermove", (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId || !compositeController) return;
    const metrics = compositeController.getMetrics?.();
    const box = getRenderedPreviewBox();
    if (!metrics?.pipRect || !box || !box.width || !box.height) return;

    const dxCanvas = ((event.clientX - dragState.startClientX) * metrics.canvasWidth) / box.width;
    const dyCanvas = ((event.clientY - dragState.startClientY) * metrics.canvasHeight) / box.height;
    pipCustomPos = normalizePipPosition({
      x: dragState.startPipX + dxCanvas,
      y: dragState.startPipY + dyCanvas,
      canvasWidth: metrics.canvasWidth,
      canvasHeight: metrics.canvasHeight,
      pipWidth: metrics.pipRect.width,
      pipHeight: metrics.pipRect.height,
      margin: metrics.margin,
    });

    if (ui.pipPosition.value !== "custom") {
      ui.pipPosition.value = "custom";
    }
    compositeController.updateOptions({
      pipPosition: "custom",
      pipCustomPos,
    });
    syncPipDragHandle();
  });

  const endDrag = (event) => {
    if (!dragState || (event.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;
    dragState = null;
    handle.classList.remove("is-dragging");
    try {
      handle.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignorar
    }
    savePreferences();
  };

  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);

  ui.preview?.addEventListener("loadedmetadata", syncPipDragHandle);
  ui.preview?.addEventListener("resize", syncPipDragHandle);
  if (typeof ResizeObserver !== "undefined" && ui.preview) {
    new ResizeObserver(syncPipDragHandle).observe(ui.preview);
  }
}

function updateLivePipOptions() {
  savePreferences();
  if (!compositeController) {
    syncPipDragHandle();
    return;
  }
  const settings = getSettings();
  compositeController.updateOptions({
    pipScale: PIP_SCALE_MAP[settings.pipSize] || 0.25,
    pipPosition: settings.pipPosition,
    pipShape: settings.pipShape,
    pipMirror: settings.pipMirror,
    pipCustomPos,
  });
  syncPipDragHandle();
}

function init() {
  const savedPrefs = applySavedPreferences();

  restoreToIdle("Listo");
  updateQualityNotice();
  updateInputAvailability();
  syncDevicesAndPreview({
    preferredCameraId: savedPrefs.cameraId || "",
    preferredMicId: savedPrefs.micId || "",
  });

  ui.themeToggleBtn.addEventListener("click", () => {
    const nextDark = !document.documentElement.classList.contains("dark");
    setTheme(nextDark);
    savePreferences();
  });

  ui.mode.addEventListener("change", () => {
    savePreferences();
    updateInputAvailability();
    syncDevicesAndPreview();
  });

  ui.cameraSelect.addEventListener("change", () => {
    savePreferences();
    syncDevicesAndPreview();
  });

  ui.micSelect.addEventListener("change", () => {
    savePreferences();
    syncDevicesAndPreview();
  });

  ui.quality.addEventListener("change", () => {
    savePreferences();
    updateQualityNotice();
    if (appState === "idle" && needsCamera(getSettings().mode)) {
      syncDevicesAndPreview();
    }
  });

  ui.format.addEventListener("change", savePreferences);
  ui.pipPosition.addEventListener("change", updateLivePipOptions);
  ui.pipSize.addEventListener("change", updateLivePipOptions);
  ui.pipShape?.addEventListener("change", updateLivePipOptions);
  ui.pipMirror.addEventListener("change", updateLivePipOptions);

  ui.refreshDevicesBtn.addEventListener("click", () => {
    syncDevicesAndPreview({ forceError: true, forceRestart: true });
  });

  ui.startBtn.addEventListener("click", startRecording);
  ui.stopBtn.addEventListener("click", () => stopRecording(false));
  ui.pauseBtn.addEventListener("click", togglePause);
  ui.muteMicBtn.addEventListener("click", toggleMicMute);
  bindPipDragHandle();

  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", () => {
      if (appState === "idle") {
        syncDevicesAndPreview();
      }
    });
  }
}

init();
