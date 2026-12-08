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
 * Calcula el rectángulo de la cámara Picture-in-Picture dentro del canvas.
 * @param {{
 *   canvasWidth: number,
 *   canvasHeight: number,
 *   cameraWidth: number,
 *   cameraHeight: number,
 *   pipScale?: number,
 *   pipPosition?: string,
 * }} params
 */
export function computePipRect({
  canvasWidth,
  canvasHeight,
  cameraWidth,
  cameraHeight,
  pipScale = 0.25,
  pipPosition = "bottom-right",
}) {
  const scale = Math.min(Math.max(pipScale, 0.14), 0.4);
  const baseSide = Math.min(canvasWidth, canvasHeight * (16 / 9));
  const pipWidth = Math.max(80, Math.round(baseSide * scale));
  const ratio = cameraHeight > 0 && cameraWidth > 0 ? cameraWidth / cameraHeight : 16 / 9;
  const pipHeight = Math.max(60, Math.round(pipWidth / ratio));
  const margin = Math.max(12, Math.round(canvasWidth * 0.02));

  let x = canvasWidth - pipWidth - margin;
  let y = canvasHeight - pipHeight - margin;

  if (pipPosition.includes("left")) {
    x = margin;
  }
  if (pipPosition.includes("top")) {
    y = margin;
  }

  const radius = Math.min(18, Math.round(pipWidth * 0.06));
  return { x, y, width: pipWidth, height: pipHeight, radius };
}
