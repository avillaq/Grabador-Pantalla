import { formatTime, sanitizeFileName } from "./utils.js";

const ui = {
  themeToggleBtn: document.getElementById("themeToggleBtn"),
  mode: document.getElementById("mode"),
  cameraControls: document.getElementById("cameraControls"),
  cameraSelect: document.getElementById("cameraSelect"),
  micControls: document.getElementById("micControls"),
  micSelect: document.getElementById("micSelect"),
  deviceActions: document.getElementById("deviceActions"),
  refreshDevicesBtn: document.getElementById("refreshDevicesBtn"),
  pipControls: document.getElementById("pipControls"),
  pipPosition: document.getElementById("pipPosition"),
  pipSize: document.getElementById("pipSize"),
  pipShape: document.getElementById("pipShape"),
  pipMirror: document.getElementById("pipMirror"),
  format: document.getElementById("format"),
  quality: document.getElementById("quality"),
  qualityNotice: document.getElementById("qualityNotice"),
  fileName: document.getElementById("fileName"),
  selectScreenBtn: document.getElementById("selectScreenBtn"),
  startBtn: document.getElementById("startBtn"),
  pauseBtn: document.getElementById("pauseBtn"),
  muteMicBtn: document.getElementById("muteMicBtn"),
  stopBtn: document.getElementById("stopBtn"),
  releaseScreenBtn: document.getElementById("releaseScreenBtn"),
  timer: document.getElementById("timer"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
  preview: document.getElementById("preview"),
  previewPlaceholder: document.getElementById("previewPlaceholder"),
  pipDragHandle: document.getElementById("pipDragHandle"),
  countdownOverlay: document.getElementById("countdownOverlay"),
  countdownValue: document.getElementById("countdownValue"),
  previewPipHint: document.getElementById("previewPipHint"),
  micMeter: document.getElementById("micMeter"),
  micMeterBar: document.getElementById("micMeterBar"),
};

const statusClasses = ["status--idle", "status--ready", "status--recording", "status--paused"];
const baseDocumentTitle = typeof document !== "undefined" ? document.title : "Grabador Estudio";
let configLockMode = false; // false | "sources" | true
let lastMicPercent = -1;
let lastMicHot = false;
let lastTimerText = "";
let recordingTitleMode = "idle"; // "idle" | "recording" | "paused"
let lastDocumentTitle = baseDocumentTitle;

function syncDocumentTitle() {
  const timeText = lastTimerText || "00:00";
  let nextTitle = baseDocumentTitle;
  if (recordingTitleMode === "recording") {
    nextTitle = `${timeText} - Grabando`;
  } else if (recordingTitleMode === "paused") {
    nextTitle = `${timeText} - Pausa`;
  }
  if (nextTitle !== lastDocumentTitle) {
    lastDocumentTitle = nextTitle;
    document.title = nextTitle;
  }
}

function setRecordingTitleMode(mode) {
  const nextMode = mode === "recording" || mode === "paused" ? mode : "idle";
  if (nextMode === recordingTitleMode) return;
  recordingTitleMode = nextMode;
  syncDocumentTitle();
}

const availability = {
  cameraEnabled: false,
  micEnabled: false,
  pipEnabled: false,
  hasCameras: false,
  hasMics: false,
};

function setStatus(text, state) {
  ui.status.textContent = text;
  ui.status.classList.remove(...statusClasses);
  ui.status.classList.add(`status--${state}`);
}

function setError(message) {
  ui.error.textContent = message || "";
  ui.error.hidden = !message;
}

function setQualityNotice(message) {
  if (!ui.qualityNotice) return;
  ui.qualityNotice.textContent = message || "";
  ui.qualityNotice.hidden = !message;
}

function setTimer(ms) {
  const formatted = formatTime(ms);
  if (formatted === lastTimerText) return;
  lastTimerText = formatted;
  ui.timer.textContent = formatted;
  if (recordingTitleMode !== "idle") {
    syncDocumentTitle();
  }
}

function setPreviewStream(stream) {
  ui.preview.srcObject = stream || null;
  if (ui.previewPlaceholder) {
    ui.previewPlaceholder.hidden = Boolean(stream);
  }
}

function setPreviewPlaceholderText(text) {
  if (ui.previewPlaceholder) {
    ui.previewPlaceholder.textContent = text;
  }
}

function setCountdown(value) {
  if (!ui.countdownOverlay || !ui.countdownValue) return;
  if (value === null || value === undefined || value === "") {
    ui.countdownOverlay.hidden = true;
    return;
  }
  ui.countdownValue.textContent = String(value);
  ui.countdownOverlay.hidden = false;
  ui.countdownValue.style.animation = "none";
  void ui.countdownValue.offsetWidth;
  ui.countdownValue.style.animation = "";
}

function setMicMeterVisible(isVisible) {
  ui.micMeter.hidden = !isVisible;
  if (!isVisible) {
    lastMicPercent = -1;
    lastMicHot = false;
    ui.micMeterBar.style.width = "0%";
    ui.micMeterBar.classList.remove("is-hot");
  }
}

function setMicMeterLevel(level) {
  const clamped = Math.min(1, Math.max(0, level));
  const pct = Math.round(clamped * 100);
  if (pct !== lastMicPercent) {
    lastMicPercent = pct;
    ui.micMeterBar.style.width = `${pct}%`;
  }
  const isHot = clamped > 0.82;
  if (isHot !== lastMicHot) {
    lastMicHot = isHot;
    ui.micMeterBar.classList.toggle("is-hot", isHot);
  }
}

function setTheme(isDark) {
  document.documentElement.classList.toggle("dark", isDark);
  ui.themeToggleBtn.textContent = isDark ? "Modo claro" : "Modo oscuro";
  ui.themeToggleBtn.setAttribute("aria-pressed", String(isDark));
}

/**
 * Rellena un <select> preservando la selección actual o un ID preferido si sigue disponible.
 */
function populateSelect(select, devices, placeholder, preferredId = "") {
  const previousValue = select.value || preferredId;
  select.innerHTML = "";

  if (!devices.length) {
    const option = document.createElement("option");
    option.textContent = placeholder;
    option.value = "";
    select.appendChild(option);
    select.disabled = true;
    return false;
  }

  devices.forEach((device, index) => {
    const option = document.createElement("option");
    option.value = device.deviceId;
    option.textContent = device.label || `${placeholder.replace("no disponible", "")} ${index + 1}`.trim();
    select.appendChild(option);
  });

  if (previousValue && devices.some((d) => d.deviceId === previousValue)) {
    select.value = previousValue;
  }
  return true;
}

function getSettings() {
  return {
    mode: ui.mode.value,
    cameraId: ui.cameraSelect.value,
    pipPosition: ui.pipPosition.value,
    pipSize: ui.pipSize.value,
    pipShape: ui.pipShape ? ui.pipShape.value : "landscape",
    pipMirror: ui.pipMirror.checked,
    micId: ui.micSelect.value,
    format: ui.format.value,
    quality: ui.quality.value,
    fileName: sanitizeFileName(ui.fileName.value, "grabacion"),
  };
}

function setControlsState({
  showSelectScreen = false,
  selectScreenLabel = "Seleccionar pantalla",
  selectScreenPrimary = true,
  canSelectScreen = false,
  showStart = false,
  canStart = false,
  startLabel = "Iniciar grabación",
  startPrimary = true,
  startTitle = "",
  showPause = false,
  isPaused = false,
  canPause = false,
  showStop = false,
  canStop = false,
  stopLabel = "Detener",
  stopVariant = "danger",
  showReleaseScreen = false,
  canReleaseScreen = false,
}) {
  if (ui.selectScreenBtn) {
    ui.selectScreenBtn.hidden = !showSelectScreen;
    ui.selectScreenBtn.textContent = selectScreenLabel;
    ui.selectScreenBtn.disabled = !canSelectScreen;
    ui.selectScreenBtn.classList.toggle("primary", selectScreenPrimary);
    ui.selectScreenBtn.classList.toggle("ghost", !selectScreenPrimary);
  }

  ui.startBtn.hidden = !showStart;
  ui.startBtn.disabled = !canStart;
  ui.startBtn.textContent = startLabel;
  ui.startBtn.classList.toggle("primary", startPrimary);
  if (startTitle) {
    ui.startBtn.setAttribute("title", startTitle);
  } else {
    ui.startBtn.removeAttribute("title");
  }

  ui.pauseBtn.hidden = !showPause;
  ui.pauseBtn.disabled = !canPause;
  ui.pauseBtn.textContent = isPaused ? "Reanudar" : "Pausar";

  ui.stopBtn.hidden = !showStop;
  ui.stopBtn.disabled = !canStop;
  ui.stopBtn.textContent = stopLabel;
  ui.stopBtn.classList.toggle("danger", stopVariant === "danger");
  ui.stopBtn.classList.toggle("ghost", stopVariant === "ghost");

  if (ui.releaseScreenBtn) {
    ui.releaseScreenBtn.hidden = !showReleaseScreen;
    ui.releaseScreenBtn.disabled = !canReleaseScreen;
  }
}

function setMuteButtonState({ visible, muted, disabled = false }) {
  const label = muted ? "Activar micrófono" : "Silenciar micrófono";
  ui.muteMicBtn.hidden = !visible;
  ui.muteMicBtn.disabled = disabled;
  ui.muteMicBtn.classList.toggle("is-muted", muted);
  ui.muteMicBtn.setAttribute("aria-label", label);
  ui.muteMicBtn.setAttribute("title", label);
  ui.muteMicBtn.setAttribute("aria-pressed", String(muted));
}

function syncDisabledStates() {
  const sourcesLocked = configLockMode === true || configLockMode === "sources";
  const outputLocked = configLockMode === true;

  ui.mode.disabled = sourcesLocked;
  ui.quality.disabled = sourcesLocked;
  ui.refreshDevicesBtn.disabled = sourcesLocked;

  ui.format.disabled = outputLocked;
  ui.fileName.disabled = outputLocked;

  ui.cameraSelect.disabled = sourcesLocked || !availability.cameraEnabled || !availability.hasCameras;
  ui.micSelect.disabled = sourcesLocked || !availability.micEnabled || !availability.hasMics;

  // PIP se puede ajustar en vista previa y en vivo durante la grabación
  ui.pipPosition.disabled = !availability.pipEnabled;
  ui.pipSize.disabled = !availability.pipEnabled;
  if (ui.pipShape) ui.pipShape.disabled = !availability.pipEnabled;
  ui.pipMirror.disabled = !availability.pipEnabled;
}

function setDeviceControlsState({ cameraEnabled, micEnabled, hasCameras, hasMics }) {
  availability.cameraEnabled = cameraEnabled;
  availability.micEnabled = micEnabled;
  if (typeof hasCameras === "boolean") availability.hasCameras = hasCameras;
  if (typeof hasMics === "boolean") availability.hasMics = hasMics;

  const showActions = cameraEnabled || micEnabled;
  ui.cameraControls.classList.toggle("is-collapsed", !cameraEnabled);
  ui.micControls.classList.toggle("is-collapsed", !micEnabled);
  ui.deviceActions.classList.toggle("is-collapsed", !showActions);
  syncDisabledStates();
}

function setPipControlsEnabled(isEnabled) {
  availability.pipEnabled = isEnabled;
  ui.pipControls.classList.toggle("is-collapsed", !isEnabled);
  syncDisabledStates();
}

function setConfigLocked(lockMode) {
  configLockMode = lockMode;
  syncDisabledStates();
}

export {
  ui,
  setStatus,
  setError,
  setQualityNotice,
  setTimer,
  setRecordingTitleMode,
  setPreviewStream,
  setPreviewPlaceholderText,
  setCountdown,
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
};
