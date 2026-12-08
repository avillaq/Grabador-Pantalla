class MicVolumeProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions || {};
    const intervalMs = Math.max(20, Number(opts.intervalMs) || 45);
    const rate = typeof sampleRate === "number" && sampleRate > 0 ? sampleRate : 48000;
    this.targetSamples = Math.max(128, Math.round((rate * intervalMs) / 1000));
    this.gainFactor = Number(opts.gainFactor) > 0 ? Number(opts.gainFactor) : 3.2;
    this.sumSquares = 0;
    this.sampleCount = 0;
    this.lastWasSilent = false;
    this.stopped = false;

    this.port.onmessage = (event) => {
      if (event?.data?.type === "stop") {
        this.stopped = true;
      }
    };
  }

  process(inputs) {
    if (this.stopped) return false;

    const inputChannel = inputs?.[0]?.[0];
    if (!inputChannel || inputChannel.length === 0) {
      return true;
    }

    for (let i = 0; i < inputChannel.length; i++) {
      const sample = inputChannel[i];
      this.sumSquares += sample * sample;
    }
    this.sampleCount += inputChannel.length;

    if (this.sampleCount >= this.targetSamples) {
      const rms = Math.sqrt(this.sumSquares / this.sampleCount);
      const level = Math.min(1, rms * this.gainFactor);
      const isSilent = level < 0.004;

      if (!isSilent || !this.lastWasSilent) {
        this.port.postMessage({
          type: "level",
          level: isSilent ? 0 : level,
        });
      }

      this.lastWasSilent = isSilent;
      this.sumSquares = 0;
      this.sampleCount = 0;
    }

    return true;
  }
}

registerProcessor("mic-volume-processor", MicVolumeProcessor);
