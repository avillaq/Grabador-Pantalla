let timerId = null;

function stopTimer() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function startTimer(fps) {
  stopTimer();
  const safeFps = Math.min(120, Math.max(1, Number(fps) || 30));
  const intervalMs = Math.max(8, Math.round(1000 / safeFps));
  timerId = setInterval(() => {
    self.postMessage({ type: "tick", timestamp: performance.now() });
  }, intervalMs);
}

self.onmessage = (event) => {
  const { type, fps } = event.data || {};
  if (type === "start") {
    startTimer(fps);
  } else if (type === "setFps") {
    if (timerId !== null) {
      startTimer(fps);
    }
  } else if (type === "stop") {
    stopTimer();
  }
};
