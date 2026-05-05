const ui = {
  mode: document.getElementById("mode"),
  cameraSelect: document.getElementById("cameraSelect"),
  micSelect: document.getElementById("micSelect"),
  quality: document.getElementById("quality"),
  fileName: document.getElementById("fileName"),
  startBtn: document.getElementById("startBtn"),
  pauseBtn: document.getElementById("pauseBtn"),
  stopBtn: document.getElementById("stopBtn"),
  saveBtn: document.getElementById("saveBtn"),
  refreshDevicesBtn: document.getElementById("refreshDevicesBtn"),
  preview: document.getElementById("preview"),
  playback: document.getElementById("playback"),
  timer: document.getElementById("timer"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
};

const statusClasses = ["status--idle", "status--recording", "status--paused"];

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

function setPlaybackBlob(blob) {
  if (!blob) {
    ui.playback.removeAttribute("src");
    ui.playback.hidden = true;
    return;
  }
  const url = URL.createObjectURL(blob);
  ui.playback.src = url;
  ui.playback.hidden = false;
  ui.playback.onloadeddata = () => URL.revokeObjectURL(url);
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
    micId: ui.micSelect.value,
    quality: ui.quality.value,
    fileName: ui.fileName.value.trim() || "grabacion",
  };
}

function setControlsState({
  isRecording,
  isPaused,
  canSave,
  canPause,
  canStop,
}) {
  ui.startBtn.disabled = isRecording;
  ui.pauseBtn.disabled = !canPause;
  ui.pauseBtn.textContent = isPaused ? "Reanudar" : "Pausar";
  ui.stopBtn.disabled = !canStop;
  ui.saveBtn.disabled = !canSave;
}

function setInputsEnabled({ cameraEnabled, micEnabled }) {
  ui.cameraSelect.disabled = !cameraEnabled;
  ui.micSelect.disabled = !micEnabled;
}

export {
  ui,
  setStatus,
  setError,
  setTimer,
  setPreviewStream,
  setPlaybackBlob,
  populateSelect,
  getSettings,
  setControlsState,
  setInputsEnabled,
};
