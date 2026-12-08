const ID = {
  Segment: 0x8538067,
  Info: 0x549a966,
  TimecodeScale: 0xad7b1,
  Duration: 0x489,
};

class WebmBase {
  constructor(name = "Unknown", type = "Unknown") {
    this.name = name;
    this.type = type;
    this.source = null;
    this.data = null;
  }

  updateBySource() {}

  setSource(source) {
    this.source = source;
    this.updateBySource();
  }

  updateByData() {}

  setData(data) {
    this.data = data;
    this.updateByData();
  }
}

const padHex = (hex) => (hex.length % 2 === 1 ? `0${hex}` : hex);

class WebmUint extends WebmBase {
  constructor() {
    super("Uint", "Uint");
  }

  updateBySource() {
    let hex = "";
    for (let i = 0; i < this.source.length; i++) {
      hex += padHex(this.source[i].toString(16));
    }
    this.data = hex;
  }

  updateByData() {
    const len = this.data.length / 2;
    this.source = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      this.source[i] = parseInt(this.data.slice(i * 2, i * 2 + 2), 16);
    }
  }

  getValue() {
    return parseInt(this.data, 16);
  }

  setValue(value) {
    this.setData(padHex(Math.max(0, Math.round(value)).toString(16)));
  }
}

class WebmFloat extends WebmBase {
  constructor() {
    super("Float", "Float");
  }

  _arrayType() {
    return this.source && this.source.length === 4 ? Float32Array : Float64Array;
  }

  updateBySource() {
    const bytes = this.source.slice().reverse();
    const TypedArray = this._arrayType();
    this.data = new TypedArray(bytes.buffer)[0];
  }

  updateByData() {
    const TypedArray = this._arrayType();
    const fa = new TypedArray([this.data]);
    const bytes = new Uint8Array(fa.buffer);
    this.source = bytes.reverse();
  }

  getValue() {
    return this.data;
  }

  setValue(value) {
    this.setData(value);
  }
}

class WebmContainer extends WebmBase {
  constructor(name = "Container") {
    super(name, "Container");
    this.offset = 0;
  }

  readByte() {
    return this.source[this.offset++];
  }

  readVint() {
    const b0 = this.readByte();
    if (b0 === undefined || b0 === 0) {
      throw new Error("Invalid EBML VINT");
    }
    const bytes = 8 - b0.toString(2).length;
    let value = b0 - (1 << (7 - bytes));
    for (let i = 0; i < bytes; i++) {
      const next = this.readByte();
      if (next === undefined) throw new Error("Truncated EBML VINT");
      value = value * 256 + next;
    }
    return value;
  }

  updateBySource() {
    this.data = [];
    for (this.offset = 0; this.offset < this.source.length; ) {
      const id = this.readVint();
      const len = this.readVint();
      const end = Math.min(this.offset + len, this.source.length);
      const bytes = this.source.slice(this.offset, end);

      let Ctor = WebmBase;
      if (id === ID.Segment || id === ID.Info) Ctor = WebmContainer;
      else if (id === ID.TimecodeScale) Ctor = WebmUint;
      else if (id === ID.Duration) Ctor = WebmFloat;

      const elem = new Ctor();
      elem.setSource(bytes);
      this.data.push({ id, data: elem });
      this.offset = end;
    }
  }

  writeVint(value, draft) {
    let bytes = 1;
    let flag = 0x80;
    while (value >= flag && bytes < 8) {
      bytes++;
      flag *= 0x80;
    }
    if (!draft) {
      let val = flag + value;
      for (let i = bytes - 1; i >= 0; i--) {
        const byteVal = val % 256;
        this.source[this.offset + i] = byteVal;
        val = (val - byteVal) / 256;
      }
    }
    this.offset += bytes;
  }

  writeSections(draft) {
    this.offset = 0;
    for (const section of this.data) {
      const content = section.data.source;
      const len = content.length;
      this.writeVint(section.id, draft);
      this.writeVint(len, draft);
      if (!draft) {
        this.source.set(content, this.offset);
      }
      this.offset += len;
    }
    return this.offset;
  }

  updateByData() {
    const len = this.writeSections(true);
    this.source = new Uint8Array(len);
    this.writeSections(false);
  }

  getSectionById(id) {
    for (const section of this.data || []) {
      if (section.id === id) return section.data;
    }
    return null;
  }
}

class WebmFile extends WebmContainer {
  constructor(src) {
    super("File");
    this.setSource(src);
  }

  fixDuration(durationMs) {
    const segment = this.getSectionById(ID.Segment);
    if (!segment) return false;
    const info = segment.getSectionById(ID.Info);
    if (!info) return false;

    let scale = info.getSectionById(ID.TimecodeScale);
    if (!scale) {
      scale = new WebmUint();
      scale.setValue(1_000_000);
      info.data.push({ id: ID.TimecodeScale, data: scale });
    } else {
      scale.setValue(1_000_000);
    }

    let durationElem = info.getSectionById(ID.Duration);
    if (durationElem) {
      if (durationElem.getValue() > 0) return false;
      durationElem.setValue(durationMs);
    } else {
      durationElem = new WebmFloat();
      durationElem.setValue(durationMs);
      info.data.push({ id: ID.Duration, data: durationElem });
    }

    info.updateByData();
    segment.updateByData();
    this.updateByData();
    return true;
  }
}

/**
 * Inyecta la duración real en milisegundos dentro de un buffer WebM cuando falta o es 0.
 * @param {Uint8Array} bytes
 * @param {number} durationMs
 * @returns {{ bytes: Uint8Array, fixed: boolean }}
 */
export function fixWebmBuffer(bytes, durationMs) {
  const safeDuration = Math.max(0, Number(durationMs) || 0);
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || safeDuration <= 0) {
    return { bytes, fixed: false };
  }
  try {
    const file = new WebmFile(bytes);
    const fixed = file.fixDuration(safeDuration);
    return {
      bytes: fixed ? file.source : bytes,
      fixed,
    };
  } catch {
    return { bytes, fixed: false };
  }
}

/**
 * Corrige el metadato Duration de un Blob WebM generado por MediaRecorder.
 * @param {Blob} blob
 * @param {number} durationMs
 * @returns {Promise<Blob>}
 */
export async function fixWebmDuration(blob, durationMs) {
  if (!blob || !String(blob.type || "").toLowerCase().includes("webm")) {
    return blob;
  }
  const safeDuration = Math.max(0, Number(durationMs) || 0);
  if (safeDuration <= 0) return blob;

  try {
    const buf = await blob.arrayBuffer();
    const result = fixWebmBuffer(new Uint8Array(buf), safeDuration);
    if (result.fixed) {
      return new Blob([result.bytes], { type: blob.type || "video/webm" });
    }
  } catch {
    // Mantener el Blob original si no se pudo analizar
  }
  return blob;
}
