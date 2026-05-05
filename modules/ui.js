const ui = {
  mode: document.getElementById("mode"),
  cameraControls: document.getElementById("cameraControls"),
  cameraSelect: document.getElementById("cameraSelect"),
  micControls: document.getElementById("micControls"),
  deviceActions: document.getElementById("deviceActions"),
  pipControls: document.getElementById("pipControls"),
  pipPosition: document.getElementById("pipPosition"),
  pipSize: document.getElementById("pipSize"),
  micSelect: document.getElementById("micSelect"),
  quality: document.getElementById("quality"),
  fileName: document.getElementById("fileName"),
  startBtn: document.getElementById("startBtn"),
  pauseBtn: document.getElementById("pauseBtn"),
  stopBtn: document.getElementById("stopBtn"),
  refreshDevicesBtn: document.getElementById("refreshDevicesBtn"),
  preview: document.getElementById("preview"),
  micMeter: document.getElementById("micMeter"),
  micMeterBar: document.getElementById("micMeterBar"),
  timer: document.getElementById("timer"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
};

const statusClasses = ["status--idle", "status--recording", "status--paused"];
let configLocked = false;

function setStatus(text, state) {
  ui.status.textContent = text;
  ui.status.classList.remove(...statusClasses);
  ui.status.classList.add(`status--${state}`);
}

function setError(message) {
  ui.error.textContent = message || "";
  ui.error.hidden = !message;
}

function formatTime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function setTimer(ms) {
  ui.timer.textContent = formatTime(ms);
}

function setPreviewStream(stream) {
  ui.preview.srcObject = stream || null;
}

function setMicMeterVisible(isVisible) {
  ui.micMeter.hidden = !isVisible;
}

function setMicMeterLevel(level) {
  const clamped = Math.min(1, Math.max(0, level));
  ui.micMeterBar.style.width = `${Math.round(clamped * 100)}%`;
}


function populateSelect(select, devices, placeholder) {
  select.innerHTML = "";
  if (!devices.length) {
    const option = document.createElement("option");
    option.textContent = placeholder;
    option.value = "";
    select.appendChild(option);
    select.disabled = true;
    return;
  }
  select.disabled = false;
  devices.forEach((device) => {
    const option = document.createElement("option");
    option.value = device.deviceId;
    option.textContent = device.label || placeholder;
    select.appendChild(option);
  });
}

function getSettings() {
  return {
    mode: ui.mode.value,
    cameraId: ui.cameraSelect.value,
    pipPosition: ui.pipPosition.value,
    pipSize: ui.pipSize.value,
    micId: ui.micSelect.value,
    quality: ui.quality.value,
    fileName: ui.fileName.value.trim() || "grabacion",
  };
}

function setControlsState({ isRecording, isPaused, canPause, canStop }) {
  ui.startBtn.disabled = isRecording;
  ui.pauseBtn.disabled = !canPause;
  ui.pauseBtn.textContent = isPaused ? "Reanudar" : "Pausar";
  ui.stopBtn.disabled = !canStop;
}

function setDeviceControlsState({ cameraEnabled, micEnabled }) {
  const showActions = cameraEnabled || micEnabled;
  ui.cameraControls.classList.toggle("is-collapsed", !cameraEnabled);
  ui.micControls.classList.toggle("is-collapsed", !micEnabled);
  ui.deviceActions.classList.toggle("is-collapsed", !showActions);
  if (configLocked) {
    ui.cameraSelect.disabled = true;
    ui.micSelect.disabled = true;
    return;
  }
  ui.cameraSelect.disabled = !cameraEnabled;
  ui.micSelect.disabled = !micEnabled;
}

function setPipControlsEnabled(isEnabled) {
  ui.pipControls.classList.toggle("is-collapsed", !isEnabled);
  if (configLocked) {
    ui.pipPosition.disabled = true;
    ui.pipSize.disabled = true;
    return;
  }
  ui.pipPosition.disabled = !isEnabled;
  ui.pipSize.disabled = !isEnabled;
}

function setConfigLocked(isLocked) {
  configLocked = isLocked;
  ui.mode.disabled = isLocked;
  ui.quality.disabled = isLocked;
  ui.fileName.disabled = isLocked;
  ui.refreshDevicesBtn.disabled = isLocked;
  if (isLocked) {
    ui.cameraSelect.disabled = true;
    ui.micSelect.disabled = true;
    ui.pipPosition.disabled = true;
    ui.pipSize.disabled = true;
  }
}

export {
  ui,
  setStatus,
  setError,
  setTimer,
  setPreviewStream,
  setMicMeterVisible,
  setMicMeterLevel,
  populateSelect,
  getSettings,
  setControlsState,
  setDeviceControlsState,
  setPipControlsEnabled,
  setConfigLocked,
};
