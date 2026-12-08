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
  startBtn: document.getElementById("startBtn"),
  pauseBtn: document.getElementById("pauseBtn"),
  muteMicBtn: document.getElementById("muteMicBtn"),
  stopBtn: document.getElementById("stopBtn"),
  timer: document.getElementById("timer"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
  preview: document.getElementById("preview"),
  pipDragHandle: document.getElementById("pipDragHandle"),
  previewPipHint: document.getElementById("previewPipHint"),
  micMeter: document.getElementById("micMeter"),
  micMeterBar: document.getElementById("micMeterBar"),
};

const statusClasses = ["status--idle", "status--recording", "status--paused"];
let configLocked = false;
let lastMicPercent = -1;
let lastMicHot = false;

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
  ui.timer.textContent = formatTime(ms);
}

function setPreviewStream(stream) {
  ui.preview.srcObject = stream || null;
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

function setControlsState({ isRecording, isPaused, canPause, canStop, canStart = !isRecording }) {
  ui.startBtn.disabled = !canStart;
  ui.pauseBtn.disabled = !canPause;
  ui.pauseBtn.textContent = isPaused ? "Reanudar" : "Pausar";
  ui.stopBtn.disabled = !canStop;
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
  ui.mode.disabled = configLocked;
  ui.format.disabled = configLocked;
  ui.quality.disabled = configLocked;
  ui.fileName.disabled = configLocked;
  ui.refreshDevicesBtn.disabled = configLocked;

  ui.cameraSelect.disabled = configLocked || !availability.cameraEnabled || !availability.hasCameras;
  ui.micSelect.disabled = configLocked || !availability.micEnabled || !availability.hasMics;

  // PIP se puede ajustar en vivo durante la grabación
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

function setConfigLocked(isLocked) {
  configLocked = isLocked;
  syncDisabledStates();
}

export {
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
};
