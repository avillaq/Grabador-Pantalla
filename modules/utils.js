/**
 * Formatea milisegundos como MM:SS o HH:MM:SS si supera una hora.
 * @param {number} ms
 * @returns {string}
 */
export function formatTime(ms) {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Formatea bytes en una cadena legible (KB, MB, GB).
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** idx;
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

/**
 * Limpia un nombre de archivo para evitar caracteres inválidos en sistemas de archivos.
 * @param {string} rawName
 * @param {string} [fallback="grabacion"]
 * @returns {string}
 */
export function sanitizeFileName(rawName, fallback = "grabacion") {
  const cleaned = String(rawName || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\.+$/g, "")
    .trim()
    .replace(/\s+/g, "-");
  return cleaned || fallback;
}

/**
 * Genera un sufijo legible de fecha/hora para evitar sobrescribir archivos.
 * @param {Date} [date]
 * @returns {string}
 */
export function buildTimestampSuffix(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const mi = pad(date.getMinutes());
  return `${yyyy}${mm}${dd}-${hh}${mi}`;
}

/**
 * Calcula dimensiones pares (múltiplo de 2) que caben dentro de maxWidth x maxHeight
 * preservando la relación de aspecto de la fuente.
 * Los códecs H.264/VP9 requieren dimensiones pares.
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @param {number} maxWidth
 * @param {number} maxHeight
 * @returns {{ width: number, height: number }}
 */
export function computeEvenDimensions(sourceWidth, sourceHeight, maxWidth, maxHeight) {
  const srcW = Math.max(2, Math.round(sourceWidth || maxWidth || 1280));
  const srcH = Math.max(2, Math.round(sourceHeight || maxHeight || 720));
  const limW = Math.max(2, Math.round(maxWidth || srcW));
  const limH = Math.max(2, Math.round(maxHeight || srcH));

  const scale = Math.min(1, limW / srcW, limH / srcH);
  let width = Math.max(2, Math.floor((srcW * scale) / 2) * 2);
  let height = Math.max(2, Math.floor((srcH * scale) / 2) * 2);

  if (width % 2 !== 0) width -= 1;
  if (height % 2 !== 0) height -= 1;

  return { width: Math.max(2, width), height: Math.max(2, height) };
}

/**
 * Calcula coordenadas de recorte y dibujo para ajustar una fuente en un rectángulo destino
 * usando modo 'contain' (sin recorte) o 'cover' (recorte centrado sin deformación).
 */
export function computeFitRect(sourceWidth, sourceHeight, targetRect, mode = "contain") {
  const sw = Math.max(1, Number(sourceWidth) || targetRect.width || 1);
  const sh = Math.max(1, Number(sourceHeight) || targetRect.height || 1);
  const tw = Math.max(1, Number(targetRect.width) || 1);
  const th = Math.max(1, Number(targetRect.height) || 1);

  if (mode === "cover") {
    const targetRatio = tw / th;
    const sourceRatio = sw / sh;
    let cropW = sw;
    let cropH = sh;
    let sx = 0;
    let sy = 0;

    if (sourceRatio > targetRatio) {
      cropW = sh * targetRatio;
      sx = (sw - cropW) / 2;
    } else if (sourceRatio < targetRatio) {
      cropH = sw / targetRatio;
      sy = (sh - cropH) / 2;
    }

    return {
      sx: Math.max(0, sx),
      sy: Math.max(0, sy),
      sWidth: Math.max(1, cropW),
      sHeight: Math.max(1, cropH),
      dx: targetRect.x,
      dy: targetRect.y,
      dWidth: tw,
      dHeight: th,
    };
  }

  const scale = Math.min(tw / sw, th / sh);
  const dWidth = Math.max(1, Math.round(sw * scale));
  const dHeight = Math.max(1, Math.round(sh * scale));
  const dx = Math.round(targetRect.x + (tw - dWidth) / 2);
  const dy = Math.round(targetRect.y + (th - dHeight) / 2);

  return {
    sx: 0,
    sy: 0,
    sWidth: sw,
    sHeight: sh,
    dx,
    dy,
    dWidth,
    dHeight,
  };
}

/**
 * Normaliza una coordenada (x, y) en píxeles del canvas al rango [0..1] dentro del área
 * válida del PiP (respetando márgenes), para que sobreviva cambios de tamaño/forma.
 */
export function computePipMargin(canvasWidth) {
  return Math.max(4, Math.round((Number(canvasWidth) || 0) * 0.004));
}

export function normalizePipPosition({
  x,
  y,
  canvasWidth,
  canvasHeight,
  pipWidth,
  pipHeight,
  margin,
}) {
  const safeMargin = Number.isFinite(margin) ? margin : computePipMargin(canvasWidth);
  const minX = safeMargin;
  const maxX = Math.max(minX, canvasWidth - pipWidth - safeMargin);
  const minY = safeMargin;
  const maxY = Math.max(minY, canvasHeight - pipHeight - safeMargin);

  const clampedX = Math.min(maxX, Math.max(minX, Number(x) || minX));
  const clampedY = Math.min(maxY, Math.max(minY, Number(y) || minY));

  return {
    x: maxX > minX ? (clampedX - minX) / (maxX - minX) : 0,
    y: maxY > minY ? (clampedY - minY) / (maxY - minY) : 0,
  };
}

/**
 * Calcula el rectángulo de la cámara Picture-in-Picture dentro del canvas.
 * Soporta posiciones de esquina, 'custom' con pipCustomPos ({ x: 0..1, y: 0..1 })
 * y formas: 'landscape' (16:9 uniforme), 'square' (1:1), 'circle' (circular) y 'native'.
 */
export function computePipRect({
  canvasWidth,
  canvasHeight,
  cameraWidth,
  cameraHeight,
  pipScale = 0.25,
  pipPosition = "bottom-right",
  pipShape = "landscape",
  pipCustomPos = null,
}) {
  const scale = Math.min(Math.max(pipScale, 0.14), 0.4);
  const baseSide = Math.min(canvasWidth, canvasHeight * (16 / 9));
  const shape = ["landscape", "square", "circle", "native"].includes(pipShape)
    ? pipShape
    : "landscape";

  let pipWidth;
  let pipHeight;
  let radius;

  if (shape === "square" || shape === "circle") {
    const side = Math.max(64, Math.round(baseSide * scale * 0.78));
    pipWidth = side;
    pipHeight = side;
    radius = shape === "circle" ? Math.floor(side / 2) : Math.min(18, Math.round(side * 0.08));
  } else {
    const ratio =
      shape === "native" && cameraHeight > 0 && cameraWidth > 0 ? cameraWidth / cameraHeight : 16 / 9;
    pipWidth = Math.max(80, Math.round(baseSide * scale));
    pipHeight = Math.max(60, Math.round(pipWidth / ratio));
    radius = Math.min(18, Math.round(pipWidth * 0.06));
  }

  const margin = computePipMargin(canvasWidth);
  const minX = margin;
  const maxX = Math.max(minX, canvasWidth - pipWidth - margin);
  const minY = margin;
  const maxY = Math.max(minY, canvasHeight - pipHeight - margin);

  let x = maxX;
  let y = maxY;

  if (
    pipPosition === "custom" &&
    pipCustomPos &&
    Number.isFinite(Number(pipCustomPos.x)) &&
    Number.isFinite(Number(pipCustomPos.y))
  ) {
    const nx = Math.min(1, Math.max(0, Number(pipCustomPos.x)));
    const ny = Math.min(1, Math.max(0, Number(pipCustomPos.y)));
    x = Math.round(minX + nx * (maxX - minX));
    y = Math.round(minY + ny * (maxY - minY));
  } else {
    if (pipPosition.includes("left")) {
      x = minX;
    }
    if (pipPosition.includes("top")) {
      y = minY;
    }
  }

  return { x, y, width: pipWidth, height: pipHeight, radius };
}

/**
 * Calcula el diseño lateral (Split): pantalla grande a la izquierda y cámara en columna
 * derecha sin superponerse nunca sobre la presentación.
 */
export function computeSplitLayout({
  canvasWidth,
  canvasHeight,
  cameraWidth,
  cameraHeight,
  pipScale = 0.25,
  pipShape = "landscape",
  padding = 16,
  gap = 12,
}) {
  const innerBox = {
    x: padding,
    y: padding,
    width: Math.max(2, canvasWidth - padding * 2),
    height: Math.max(2, canvasHeight - padding * 2),
  };

  const sidebarRatio = pipScale <= 0.21 ? 0.2 : pipScale >= 0.3 ? 0.26 : 0.22;
  const sidebarWidth = Math.max(160, Math.round(innerBox.width * sidebarRatio));
  const stageWidth = Math.max(240, innerBox.width - sidebarWidth - gap);

  const screenRect = {
    x: innerBox.x,
    y: innerBox.y,
    width: stageWidth,
    height: innerBox.height,
    radius: 12,
  };

  const cameraBox = {
    x: innerBox.x + stageWidth + gap,
    y: innerBox.y,
    width: innerBox.width - stageWidth - gap,
    height: innerBox.height,
  };

  const shape = ["landscape", "square", "circle", "native"].includes(pipShape)
    ? pipShape
    : "landscape";

  let camWidth;
  let camHeight;
  let camRadius;

  if (shape === "square" || shape === "circle") {
    const side = Math.max(64, Math.min(cameraBox.width, cameraBox.height));
    camWidth = side;
    camHeight = side;
    camRadius = shape === "circle" ? Math.floor(side / 2) : Math.min(18, Math.round(side * 0.06));
  } else {
    const ratio =
      shape === "native" && cameraWidth > 0 && cameraHeight > 0 ? cameraWidth / cameraHeight : 16 / 9;
    camWidth = Math.max(64, Math.min(cameraBox.width, Math.round(cameraBox.height * ratio)));
    camHeight = Math.max(48, Math.round(camWidth / ratio));
    if (camHeight > cameraBox.height) {
      camHeight = cameraBox.height;
      camWidth = Math.max(64, Math.round(camHeight * ratio));
    }
    camRadius = Math.min(18, Math.round(camWidth * 0.04));
  }

  const cameraRect = {
    x: Math.round(cameraBox.x + (cameraBox.width - camWidth) / 2),
    y: Math.round(cameraBox.y + (cameraBox.height - camHeight) / 2),
    width: camWidth,
    height: camHeight,
    radius: camRadius,
  };

  return { screenRect, cameraRect };
}

/**
 * Resuelve la resolución y FPS de captura para la cámara de forma automática:
 * - Si acompaña a pantalla (PiP / Split): tope 1280x720 @ 30 fps para evitar sobrecarga.
 * - Si es solo cámara: hasta 1920x1080 respetando los FPS del preset.
 */
export function resolveCameraCaptureQuality(quality = {}, { withScreen = false } = {}) {
  const qWidth = Number(quality?.width) || 1920;
  const qHeight = Number(quality?.height) || 1080;
  const qFps = Number(quality?.fps) || 30;

  if (withScreen) {
    return {
      width: Math.min(qWidth, 1280),
      height: Math.min(qHeight, 720),
      fps: Math.min(qFps, 30),
    };
  }

  return {
    width: Math.min(qWidth, 1920),
    height: Math.min(qHeight, 1080),
    fps: qFps,
  };
}
