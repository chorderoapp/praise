/*
 * The Instruments tab's transpose: the pitched instruments moved by whole semitones, their speed
 * kept — the web's side of the app mixer's transpose (`setPitch`, six semitones each way).
 *
 * **How.** A phase vocoder whose peaks keep their shape (Laroche & Dolson, "New phase-vocoder
 * techniques for pitch-shifting, harmonizing and other exotic effects", 1999). Every 512 samples the
 * last 2048 are windowed and taken apart into frequencies. Each peak moves, with the frequencies
 * around it, as one block to its new pitch, and is turned so that it carries on from where that
 * pitch was a moment before; then the frame is put back together and overlapped with its
 * neighbours. A note moved this way keeps its tone, and nothing is stretched or resampled.
 *
 * **Always 2048 samples late** (about 43 ms), transposed or not. Untransposed, the sound passes
 * through unchanged, only that much later, so the delay never jumps when the transpose changes. The
 * player holds back by the same amount what does not pass through here: the drums, which have no key
 * and are never moved, and the page's own piano (`LATENCY_FRAMES`). Going into and out of a
 * transpose is crossfaded over 256 samples, so it does not click.
 *
 * The two channels take turns, one half a hop after the other, so that no 128-sample block carries
 * more than one frame's work. A silent frame is skipped.
 *
 * Loaded by `audioWorklet.addModule` (`registerProcessor`). `module.exports` is for the tests.
 */
(function () {
  'use strict';

  /** Samples in a frame; also how late the sound comes out. */
  let FRAME = 2048;
  /** Samples between frames: four frames overlap at every sample. */
  let HOP = 512;
  let HALF = FRAME / 2;
  let RING = FRAME * 4;
  /** Samples over which a transpose fades in or out. */
  let FADE = 256;
  /** How far the sound moves each way: the app mixer's `MAX_TRANSPOSE`. */
  let MAX_SEMITONES = 6;
  let NAME = 'chordero-transpose';
  /** A peak quieter than this, against the loudest frequency's power (about −90 dB), is not one. */
  let PEAK_FLOOR = 1e-9;
  /** A frame no louder than this is silence, and skipped. */
  let SILENT = 1e-7;
  let TWO_PI = Math.PI * 2;
  /** A Hann window before and after, four frames overlapping: the squares sum to 1.5. */
  let OVERLAP_GAIN = 1 / 1.5;

  let WINDOW = new Float64Array(FRAME);
  for (let n = 0; n < FRAME; n += 1) WINDOW[n] = 0.5 - 0.5 * Math.cos((TWO_PI * n) / FRAME);

  // A complex FFT of HALF points does a real one of FRAME points: these are its turns.
  let TURN_RE = new Float64Array(HALF / 2);
  let TURN_IM = new Float64Array(HALF / 2);
  for (let k = 0; k < HALF / 2; k += 1) {
    TURN_RE[k] = Math.cos((TWO_PI * k) / HALF);
    TURN_IM[k] = -Math.sin((TWO_PI * k) / HALF);
  }
  let SPLIT_RE = new Float64Array(HALF + 1);
  let SPLIT_IM = new Float64Array(HALF + 1);
  for (let k = 0; k <= HALF; k += 1) {
    SPLIT_RE[k] = Math.cos((TWO_PI * k) / FRAME);
    SPLIT_IM[k] = -Math.sin((TWO_PI * k) / FRAME);
  }
  let REVERSED = new Uint32Array(HALF);
  for (let i = 0, bits = Math.log2(HALF); i < HALF; i += 1) {
    let r = 0;
    for (let b = 0; b < bits; b += 1) r = (r << 1) | ((i >> b) & 1);
    REVERSED[i] = r;
  }

  // Scratch shared by every channel: a worklet runs one block at a time.
  let scratchRe = new Float64Array(HALF);
  let scratchIm = new Float64Array(HALF);

  /** In place, HALF points: forward, or inverse without the 1/HALF. */
  function fft(re, im, inverse) {
    for (let i = 0; i < HALF; i += 1) {
      let j = REVERSED[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= HALF; size <<= 1) {
      let half = size >> 1;
      let step = HALF / size;
      for (let start = 0; start < HALF; start += size) {
        for (let k = 0; k < half; k += 1) {
          let wr = TURN_RE[k * step];
          let wi = inverse ? -TURN_IM[k * step] : TURN_IM[k * step];
          let a = start + k;
          let b = a + half;
          let tr = re[b] * wr - im[b] * wi;
          let ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }

  /** A real frame of FRAME samples into its HALF + 1 frequencies. */
  function forwardReal(frame, outRe, outIm) {
    let zr = scratchRe;
    let zi = scratchIm;
    for (let n = 0; n < HALF; n += 1) {
      zr[n] = frame[2 * n];
      zi[n] = frame[2 * n + 1];
    }
    fft(zr, zi, false);
    for (let k = 0; k <= HALF; k += 1) {
      let a = k % HALF;
      let b = (HALF - k) % HALF;
      // The even samples' spectrum and the odd samples', from the packed one.
      let er = (zr[a] + zr[b]) / 2;
      let ei = (zi[a] - zi[b]) / 2;
      let or = (zi[a] + zi[b]) / 2;
      let oi = -(zr[a] - zr[b]) / 2;
      let wr = SPLIT_RE[k];
      let wi = SPLIT_IM[k];
      outRe[k] = er + wr * or - wi * oi;
      outIm[k] = ei + wr * oi + wi * or;
    }
  }

  /** HALF + 1 frequencies back into a real frame of FRAME samples. */
  function inverseReal(inRe, inIm, frame) {
    let zr = scratchRe;
    let zi = scratchIm;
    for (let k = 0; k < HALF; k += 1) {
      let ar = inRe[k];
      let ai = inIm[k];
      let br = inRe[HALF - k];
      let bi = -inIm[HALF - k];
      let er = (ar + br) / 2;
      let ei = (ai + bi) / 2;
      let dr = (ar - br) / 2;
      let di = (ai - bi) / 2;
      let wr = SPLIT_RE[k];
      let wi = -SPLIT_IM[k];
      let or = dr * wr - di * wi;
      let oi = dr * wi + di * wr;
      zr[k] = er - oi;
      zi[k] = ei + or;
    }
    fft(zr, zi, true);
    for (let n = 0; n < HALF; n += 1) {
      frame[2 * n] = zr[n] / HALF;
      frame[2 * n + 1] = zi[n] / HALF;
    }
  }

  function wrapPhase(phase) {
    return phase - TWO_PI * Math.round(phase / TWO_PI);
  }

  /** One channel: what came in, and the moved sound waiting to go out. */
  function Channel(offset) {
    /** This channel's frames start this many samples into each hop. */
    this.offset = offset;
    this.ring = new Float32Array(RING);
    this.sum = new Float64Array(RING);
    this.frame = new Float64Array(FRAME);
    this.power = new Float64Array(HALF + 1);
    this.peaks = new Int32Array(HALF + 1);
    // This frame and the one before, as heard and as moved.
    this.re = new Float64Array(HALF + 1);
    this.im = new Float64Array(HALF + 1);
    this.lastRe = new Float64Array(HALF + 1);
    this.lastIm = new Float64Array(HALF + 1);
    this.outRe = new Float64Array(HALF + 1);
    this.outIm = new Float64Array(HALF + 1);
    this.lastOutRe = new Float64Array(HALF + 1);
    this.lastOutIm = new Float64Array(HALF + 1);
  }

  /** The frame's last two spectra become the ones before. */
  Channel.prototype.turn = function () {
    let t = this.lastRe;
    this.lastRe = this.re;
    this.re = t;
    t = this.lastIm;
    this.lastIm = this.im;
    this.im = t;
    t = this.lastOutRe;
    this.lastOutRe = this.outRe;
    this.outRe = t;
    t = this.lastOutIm;
    this.lastOutIm = this.outIm;
    this.outIm = t;
  };

  /**
   * Moves `channels` channels by whole semitones. `process` takes a block in and gives a block out,
   * FRAME samples later; `setSemitones` moves it, from the next frame on.
   */
  function PitchShifter(channels) {
    this.channels = [];
    for (let c = 0; c < channels; c += 1) {
      this.channels.push(new Channel(Math.floor((c * HOP) / channels)));
    }
    /** Samples taken in so far: the index of the next one. */
    this.received = 0;
    this.semitones = 0;
    this.ratio = 1;
    /** Frames are being made. */
    this.running = false;
    /** How much of what goes out is the moved sound, 0 to 1, and where it is going. */
    this.mix = 0;
    this.target = 0;
  }

  PitchShifter.prototype.setSemitones = function (semitones) {
    let value = Math.round(Number(semitones));
    if (!Number.isFinite(value)) value = 0;
    value = Math.max(-MAX_SEMITONES, Math.min(MAX_SEMITONES, value));
    this.semitones = value;
    this.ratio = Math.pow(2, value / 12);
    this.target = value === 0 ? 0 : 1;
    if (value !== 0 && !this.running) this.start();
  };

  /**
   * Begin making frames. The ones the next samples out need are made at once, from what is still in
   * the ring; and since unmoved is what was passing through, the frame before them is taken as it was.
   */
  PitchShifter.prototype.start = function () {
    this.running = true;
    let next = this.received - FRAME;
    for (let c = 0; c < this.channels.length; c += 1) {
      let channel = this.channels[c];
      channel.sum.fill(0);
      let last = next - ((((next - channel.offset) % HOP) + HOP) % HOP);
      let first = last - (FRAME / HOP - 1) * HOP;
      this.analyse(channel, first - HOP);
      channel.outRe.set(channel.re);
      channel.outIm.set(channel.im);
      channel.turn();
      for (let at = first; at <= last; at += HOP) this.frameAt(channel, at);
    }
  };

  /** The frame starting at sample `start`, windowed, in frequencies; false when it is silent. */
  PitchShifter.prototype.analyse = function (channel, start) {
    let frame = channel.frame;
    let loudest = 0;
    for (let n = 0; n < FRAME; n += 1) {
      let at = start + n;
      let value = at < 0 || at >= this.received ? 0 : channel.ring[at % RING];
      if (value > loudest) loudest = value;
      else if (-value > loudest) loudest = -value;
      // The frame's middle at 0, so each frequency's phase is read at the middle.
      frame[(n + HALF) % FRAME] = value * WINDOW[n];
    }
    if (loudest < SILENT) {
      channel.re.fill(0);
      channel.im.fill(0);
      return false;
    }
    forwardReal(frame, channel.re, channel.im);
    return true;
  };

  /** Each peak, and the frequencies around it, moved to its new pitch and turned to carry on. */
  PitchShifter.prototype.move = function (channel) {
    let re = channel.re;
    let im = channel.im;
    let lastRe = channel.lastRe;
    let lastIm = channel.lastIm;
    let outRe = channel.outRe;
    let outIm = channel.outIm;
    let lastOutRe = channel.lastOutRe;
    let lastOutIm = channel.lastOutIm;
    let power = channel.power;
    let peaks = channel.peaks;
    let ratio = this.ratio;
    outRe.fill(0);
    outIm.fill(0);

    let loudest = 0;
    for (let k = 0; k <= HALF; k += 1) {
      power[k] = re[k] * re[k] + im[k] * im[k];
      if (power[k] > loudest) loudest = power[k];
    }
    let floor = loudest * PEAK_FLOOR;
    let count = 0;
    for (let k = 2; k <= HALF - 2; k += 1) {
      let p = power[k];
      if (
        p > floor &&
        p > power[k - 1] &&
        p >= power[k + 1] &&
        p > power[k - 2] &&
        p >= power[k + 2]
      ) {
        peaks[count] = k;
        count += 1;
      }
    }

    let expected = (TWO_PI * HOP) / FRAME;
    let from = 0;
    for (let i = 0; i < count; i += 1) {
      let peak = peaks[i];
      // The peak's block runs to the quietest frequency before the next peak.
      let to = HALF;
      if (i + 1 < count) {
        let next = peaks[i + 1];
        let quietest = peak + 1;
        for (let k = peak + 2; k < next; k += 1) {
          if (power[k] < power[quietest]) quietest = k;
        }
        to = quietest - 1;
      }

      // Its true frequency, in bins, from how far its phase turned since the frame before.
      let phase = Math.atan2(im[peak], re[peak]);
      let lastPower = lastRe[peak] * lastRe[peak] + lastIm[peak] * lastIm[peak];
      let frequency = peak;
      if (lastPower > power[peak] * 1e-6) {
        let turned = phase - Math.atan2(lastIm[peak], lastRe[peak]) - expected * peak;
        frequency = peak + wrapPhase(turned) / expected;
      }
      let shift = Math.round((ratio - 1) * frequency);
      let lands = peak + shift;
      if (lands >= 0 && lands <= HALF) {
        // Carry on from where the moved sound was at that pitch a frame ago.
        let there = lastOutRe[lands] * lastOutRe[lands] + lastOutIm[lands] * lastOutIm[lands];
        let target =
          there > power[peak] * 1e-6
            ? Math.atan2(lastOutIm[lands], lastOutRe[lands]) + expected * ratio * frequency
            : phase;
        let turn = target - phase;
        let cos = Math.cos(turn);
        let sin = Math.sin(turn);
        let low = Math.max(from, -shift);
        let high = Math.min(to, HALF - shift);
        for (let k = low; k <= high; k += 1) {
          let j = k + shift;
          outRe[j] += re[k] * cos - im[k] * sin;
          outIm[j] += re[k] * sin + im[k] * cos;
        }
      }
      from = to + 1;
    }
    outIm[0] = 0;
    outIm[HALF] = 0;
  };

  /** The frame starting at `start`: moved, put back together, and added to what is waiting to go out. */
  PitchShifter.prototype.frameAt = function (channel, start) {
    if (this.analyse(channel, start)) {
      this.move(channel);
      let frame = channel.frame;
      inverseReal(channel.outRe, channel.outIm, frame);
      let sum = channel.sum;
      // What has gone out already is not added to: it would come round again with the ring.
      let played = this.received - FRAME;
      for (let n = 0; n < FRAME; n += 1) {
        let at = start + n;
        if (at < played) continue;
        sum[at % RING] += frame[(n + HALF) % FRAME] * WINDOW[n] * OVERLAP_GAIN;
      }
    } else {
      channel.outRe.fill(0);
      channel.outIm.fill(0);
    }
    channel.turn();
  };

  /**
   * One block: `input` and `output` are arrays of channels (`Float32Array`s of `length`). A missing
   * input is silence; a mono input feeds every channel.
   */
  PitchShifter.prototype.process = function (input, output, length) {
    let channels = this.channels;
    let sources = input && input.length > 0 ? input : null;
    let step = 1 / FADE;
    for (let i = 0; i < length; i += 1) {
      let at = this.received;
      let slot = at % RING;
      for (let c = 0; c < channels.length; c += 1) {
        let source = sources ? sources[Math.min(c, sources.length - 1)] : null;
        channels[c].ring[slot] = source ? source[i] : 0;
      }
      this.received = at + 1;

      // A frame is due once its last sample is in.
      let start = at + 1 - FRAME;
      if (this.running && start >= 0) {
        for (let c = 0; c < channels.length; c += 1) {
          if ((start - channels[c].offset) % HOP === 0) this.frameAt(channels[c], start);
        }
      }

      if (this.mix < this.target) this.mix = Math.min(this.target, this.mix + step);
      else if (this.mix > this.target) this.mix = Math.max(this.target, this.mix - step);

      // Out goes the sample that came in FRAME samples ago, moved or as it was.
      let out = at - FRAME;
      let outSlot = ((out % RING) + RING) % RING;
      for (let c = 0; c < channels.length; c += 1) {
        let channel = channels[c];
        let dry = out >= 0 ? channel.ring[outSlot] : 0;
        let wet = 0;
        if (this.running) {
          wet = out >= 0 ? channel.sum[outSlot] : 0;
          channel.sum[outSlot] = 0;
        }
        if (output[c]) output[c][i] = dry + (wet - dry) * this.mix;
      }
      // Back where it started and faded out: no more frames until the next transpose.
      if (this.running && this.target === 0 && this.mix === 0) this.running = false;
    }
  };

  let api = {
    NAME: NAME,
    FRAME: FRAME,
    HOP: HOP,
    FADE: FADE,
    MAX_SEMITONES: MAX_SEMITONES,
    PitchShifter: PitchShifter,
    forwardReal: forwardReal,
    inverseReal: inverseReal,
  };

  if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
    class TransposeProcessor extends AudioWorkletProcessor {
      constructor(options) {
        super();
        let start = options && options.processorOptions ? options.processorOptions.semitones : 0;
        this.shifter = new PitchShifter(2);
        if (start) this.shifter.setSemitones(start);
        this.port.onmessage = (event) => {
          let data = event.data || {};
          if (typeof data.semitones === 'number') this.shifter.setSemitones(data.semitones);
        };
      }

      process(inputs, outputs) {
        let output = outputs[0];
        if (output && output.length > 0) this.shifter.process(inputs[0], output, output[0].length);
        return true;
      }
    }
    registerProcessor(NAME, TransposeProcessor);
  }

  if (typeof module === 'object' && module.exports) module.exports = api;
})();
