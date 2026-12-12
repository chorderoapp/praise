/*
 * The Instruments tab's sound: a shared song's stems played together, each switched on and off, and
 * the song's chords played on a small piano of the page's own.
 *
 *   <audio> per pitched stem (a blob URL: the whole file, downloaded first)
 *      └─ MediaElementSource ─ Gain (its volume, or 0 when off; 15 ms ramp) ─ pitched ─ transpose ─┐
 *   <audio> drums ─ MediaElementSource ─ Gain ─ Delay (as late as the transpose) ────────────────┼─ master
 *   the chords' piano: piano notes, scheduled ahead, moved by the transpose ─ Gain ─────────────┤
 *   a key pressed on the page's piano or a keyboard: the same, held ─ Gain ─ limiter ───────────┘
 *
 * **Why <audio> and not decoded buffers:** decoding six four-minute stems takes ~500 MB, which a
 * phone's browser does not survive; an <audio> element keeps its file compressed (~8 MB) and decodes
 * as it plays. The cost is keeping them in step, which a watchdog does: every 250 ms each stem is
 * compared with the first, and one more than 35 ms off twice running is put back in step
 * (`driftCheck`) — the app's mixer's rule, made tighter.
 *
 * **The clock** the page draws by and the piano is scheduled on is the audio context's, anchored to
 * the first stem and re-anchored whenever they part by more than 50 ms: smooth between the elements'
 * own coarse updates, and never far from what is heard.
 *
 * **Speed** (`setRate`) is every element's `playbackRate`, with its pitch kept (`preservesPitch`):
 * the clock runs at the same rate, and the piano's notes are scheduled and held that much longer.
 *
 * **Transpose** (`setTranspose`, six semitones each way, as in the app) moves the pitched stems in
 * an AudioWorklet of the page's own (`instruments-shift.js`) and the piano's notes by as many
 * semitones. The worklet is always `SHIFT_FRAME` samples late, moved or not, so the drums (never
 * moved: a drum has no key) go through a delay as long, the piano is scheduled that much later, and
 * the clock tells what is heard, not what the elements are playing. A browser without AudioWorklet
 * has no transpose, as an app build without the pitch patch has none.
 *
 * **The page's piano can be played** (`pressKey`, `releaseKey`), with a mouse, fingers or a MIDI
 * keyboard plugged in: the chords' piano's voice, sounding at once — not held back like the song,
 * since it is played now — and for as long as the key is held.
 *
 * **The piano's voice** is a recorded grand piano (`piano-samples.js`: the Salamander Grand Piano,
 * CC BY 3.0, a note every three semitones, the rest played faster or slower from the nearest),
 * loaded the first time a piano is wanted. Until it is in, or where it cannot be, a simple one of
 * oscillators plays.
 *
 * Without Web Audio (very old browsers) the elements' own volume and mute do it, and there is no
 * piano.
 */
(function (root) {
  'use strict';

  let core = root.ChorderoInstrumentsCore;
  let WATCH_MS = 250;
  let SCHEDULE_MS = 50;
  let AHEAD_S = 0.15;
  let RAMP_S = 0.015;
  let READY_TIMEOUT_MS = 15000;
  /** The worklet, its name, and how late it is in samples: `FRAME` in `instruments-shift.js`. */
  let SHIFT_URL = 'instruments-shift.js';
  let SHIFT_NAME = 'chordero-transpose';
  let SHIFT_FRAME = 2048;

  /**
   * The whole file at `url`, with progress: `onProgress(received, total)`. A Blob, so the audio
   * element never streams it — every seek is instant and every stem has all of its song.
   */
  function fetchBlob(url, onProgress, signal) {
    return fetch(url, { signal: signal }).then(function (response) {
      if (!response.ok) throw new Error('http-' + response.status);
      let total = Number(response.headers.get('content-length')) || 0;
      if (!response.body || typeof response.body.getReader !== 'function') {
        return response.blob().then(function (blob) {
          onProgress(blob.size, blob.size);
          return blob;
        });
      }
      let reader = response.body.getReader();
      let chunks = [];
      let received = 0;
      function pump() {
        return reader.read().then(function (step) {
          if (step.done) {
            onProgress(received, total || received);
            return new Blob(chunks, { type: response.headers.get('content-type') || 'audio/mp4' });
          }
          chunks.push(step.value);
          received += step.value.length;
          onProgress(received, total);
          return pump();
        });
      }
      return pump();
    });
  }

  /** Resolves once the element can play through, or after a while regardless. */
  function whenReady(element) {
    return new Promise(function (resolve, reject) {
      if (element.readyState >= 4) {
        resolve();
        return;
      }
      let timer = setTimeout(done, READY_TIMEOUT_MS);
      function done() {
        clearTimeout(timer);
        element.removeEventListener('canplaythrough', done);
        element.removeEventListener('error', failed);
        resolve();
      }
      function failed() {
        clearTimeout(timer);
        element.removeEventListener('canplaythrough', done);
        element.removeEventListener('error', failed);
        reject(new Error('audio-error'));
      }
      element.addEventListener('canplaythrough', done);
      element.addEventListener('error', failed);
    });
  }

  // --- the recorded piano ----------------------------------------------------------------------

  /**
   * The recorded piano (`piano-samples.js`, ~2.6 MB): loaded once for the page, only when a piano
   * is first wanted — a key played, a keyboard plugged in, or the chords' piano switched on.
   */
  let SAMPLES_URL = 'piano-samples.js';
  /** Loud enough to be the start of a note; below it is the MP3's own silence. */
  let ONSET_LEVEL = 0.003;
  /** A recorded note's level at full strength, about the simple piano's. */
  let RECORDED_LEVEL = 0.55;
  let samplesScript = null;

  function loadSamplesScript() {
    if (root.ChorderoPianoSamples) return Promise.resolve(root.ChorderoPianoSamples);
    if (samplesScript) return samplesScript;
    samplesScript = new Promise(function (resolve, reject) {
      if (typeof document === 'undefined') {
        reject(new Error('no-document'));
        return;
      }
      let script = document.createElement('script');
      script.src = SAMPLES_URL;
      script.async = true;
      script.onload = function () {
        if (root.ChorderoPianoSamples) resolve(root.ChorderoPianoSamples);
        else reject(new Error('no-samples'));
      };
      script.onerror = function () {
        reject(new Error('could not load ' + SAMPLES_URL));
      };
      document.head.appendChild(script);
    }).catch(function (error) {
      samplesScript = null;
      throw error;
    });
    return samplesScript;
  }

  function base64Bytes(text) {
    let binary = atob(text);
    let bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  /** `decodeAudioData`, as a promise in old Safari too. */
  function decode(context, data) {
    return new Promise(function (resolve, reject) {
      let promise = context.decodeAudioData(data, resolve, reject);
      if (promise && typeof promise.catch === 'function') promise.catch(reject);
    });
  }

  /**
   * Where a recording's sound begins, in seconds, from its samples `data` at `sampleRate`: an MP3
   * starts with a few milliseconds of silence, which a key played by hand must not wait through.
   */
  function onsetOf(data, sampleRate) {
    let limit = Math.min(data.length, Math.round(sampleRate * 0.2));
    for (let i = 0; i < limit; i += 1) {
      if (Math.abs(data[i]) > ONSET_LEVEL) return Math.max(0, i - 24) / sampleRate;
    }
    return 0;
  }

  /** Of `samples` (`{midi}`, by pitch), the one nearest `midi`: it is played that much faster. */
  function nearestSample(samples, midi) {
    let best = null;
    for (let i = 0; i < samples.length; i += 1) {
      if (best === null || Math.abs(samples[i].midi - midi) < Math.abs(best.midi - midi)) {
        best = samples[i];
      }
    }
    return best;
  }

  /** A volume as the player takes it: a number from 0 to 1. */
  function clampVolume(volume) {
    let value = Number(volume);
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  }

  function createStemPlayer() {
    let AudioContextType = root.AudioContext || root.webkitAudioContext;
    let ctx = null;
    let master = null;
    /** The pitched stems meet here, then go through the transpose; the drums through `held`. */
    let pitched = null;
    let held = null;
    let shifter = null;
    /** The keys pressed on the page's piano, and where they sound. */
    let hand = null;
    let pressed = {};
    /** The recorded piano, decoded: `[{midi, buffer, start}]` by pitch, or null till it is. */
    let samples = null;
    let sampling = null;
    /** Seconds the transpose holds everything back, and where it stands. */
    let latency = 0;
    let transpose = 0;
    /** Where the last play began: nothing earlier is heard until it is played again. */
    let startedAt = 0;
    let tracks = [];
    let piano = { notes: [], gain: null, on: false, volume: 1, next: 0, voices: [] };
    let playing = false;
    let anchor = { song: 0, ctx: 0 };
    let strikes = [];
    let watchTimer = null;
    let scheduleTimer = null;
    let unlocked = false;
    let endedListeners = [];
    let rate = 1;

    function audioNow() {
      return ctx ? ctx.currentTime : performance.now() / 1000;
    }

    function first() {
      return tracks[0] ? tracks[0].element : null;
    }

    function reanchor() {
      let lead = first();
      if (lead) anchor = { song: lead.currentTime, ctx: audioNow() };
    }

    /** Where the elements are, in seconds, smoothly: what goes into the sound now. */
    function fedTime() {
      let lead = first();
      if (!lead) return 0;
      if (!playing) return lead.currentTime;
      return anchor.song + (audioNow() - anchor.ctx) * rate;
    }

    /** What is heard now: the elements' place, less what the transpose holds back. */
    function heardTime() {
      return fedTime() - (playing ? latency * rate : 0);
    }

    /** Where the song is, as heard, in seconds, smoothly: what the page draws by. */
    function time() {
      let lead = first();
      if (!lead) return 0;
      if (!playing) return lead.currentTime;
      let at = Math.max(startedAt, heardTime());
      return Math.min(at, lead.duration || at);
    }

    function duration() {
      let lead = first();
      return lead && isFinite(lead.duration) ? lead.duration : 0;
    }

    // --- the chords' piano ---------------------------------------------------------------------

    /**
     * Load and decode the recorded piano, once. Resolves true when it is ready; false where it
     * cannot be (then the simple piano goes on playing).
     */
    function wantSamples() {
      if (sampling || !ctx) return sampling || Promise.resolve(false);
      let forCtx = ctx;
      sampling = loadSamplesScript()
        .then(function (kit) {
          return Promise.all(
            Object.keys(kit.notes).map(function (key) {
              return decode(forCtx, base64Bytes(kit.notes[key])).then(function (buffer) {
                return {
                  midi: Number(key),
                  buffer: buffer,
                  start: onsetOf(buffer.getChannelData(0), buffer.sampleRate),
                };
              });
            }),
          );
        })
        .then(function (decoded) {
          if (ctx !== forCtx) return false;
          samples = decoded.sort(function (a, b) {
            return a.midi - b.midi;
          });
          return true;
        })
        .catch(function (error) {
          if (ctx === forCtx) console.warn('[instruments] a simple piano plays instead', error);
          return false;
        });
      return sampling;
    }

    /** A piano note from `when` into `into`, sounding until `letGo`: recorded once it is loaded. */
    function strike(midi, velocity, when, into) {
      return samples
        ? strikeRecorded(midi, velocity, when, into)
        : strikeSimple(midi, velocity, when, into);
    }

    /**
     * The recorded piano's nearest note, played faster or slower to `midi`. Softer is quieter and
     * darker, as a piano's hammer is.
     */
    function strikeRecorded(midi, velocity, when, into) {
      let sample = nearestSample(samples, midi);
      let strength = Math.max(0.05, Math.min(1, velocity / 127));
      let out = ctx.createGain();
      out.gain.value = RECORDED_LEVEL * Math.pow(strength, 1.5);
      let tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 1500 + 18000 * strength * strength;
      let source = ctx.createBufferSource();
      source.buffer = sample.buffer;
      source.playbackRate.value = Math.pow(2, (midi - sample.midi) / 12);
      source.connect(tone);
      tone.connect(out);
      out.connect(into);
      source.start(when, sample.start);
      source.onended = function () {
        out.disconnect();
      };
      return { out: out, sources: [source] };
    }

    /**
     * The simple piano, while the recorded one loads or where it cannot: struck, falling back at
     * once, then dying away slowly, as a piano's string does.
     */
    function strikeSimple(midi, velocity, when, into) {
      let frequency = 440 * Math.pow(2, (midi - 69) / 12);
      let peak = 0.11 * Math.max(0.15, velocity / 127);
      let out = ctx.createGain();
      out.gain.setValueAtTime(0, when);
      out.gain.linearRampToValueAtTime(peak, when + 0.006);
      out.gain.setTargetAtTime(peak * 0.32, when + 0.006, 0.4);
      out.gain.setTargetAtTime(0, when + 0.8, 3);
      let tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = Math.min(9000, frequency * 7);
      tone.connect(out);
      out.connect(into);
      let oscillators = [
        [1, 1, 'triangle'],
        [2, 0.35, 'sine'],
        [3, 0.12, 'sine'],
      ].map(function (partial) {
        let osc = ctx.createOscillator();
        let level = ctx.createGain();
        osc.type = partial[2];
        osc.frequency.value = frequency * partial[0];
        level.gain.value = partial[1];
        osc.connect(level);
        level.connect(tone);
        osc.start(when);
        return osc;
      });
      oscillators[0].onended = function () {
        out.disconnect();
      };
      return { out: out, sources: oscillators };
    }

    /** Let a note go at `at`: it dies away in a moment, as a damper stops a string, and stops. */
    function letGo(entry, at) {
      entry.out.gain.cancelScheduledValues(at);
      entry.out.gain.setTargetAtTime(0, at, 0.1);
      entry.sources.forEach(function (source) {
        source.stop(at + 0.6);
      });
    }

    /** One of the chords' piano's notes, `length` seconds long. */
    function voice(midi, velocity, when, length) {
      let entry = strike(midi, velocity, when, piano.gain);
      letGo(entry, when + Math.max(0.12, length));
      piano.voices.push(entry);
      entry.sources[0].onended = function () {
        entry.out.disconnect();
        piano.voices = piano.voices.filter(function (other) {
          return other !== entry;
        });
      };
    }

    /** Silence every piano note sounding or waiting. */
    function hushPiano() {
      let now = audioNow();
      piano.voices.forEach(function (entry) {
        try {
          entry.out.gain.cancelScheduledValues(now);
          entry.out.gain.setTargetAtTime(0, now, 0.02);
          entry.sources.forEach(function (source) {
            source.stop(now + 0.1);
          });
        } catch (_ignored) {
          // Already stopped.
        }
      });
      piano.voices = [];
    }

    /** From where the song is: the first piano note not yet played. */
    function seekPiano(seconds) {
      let ms = seconds * 1000;
      let low = 0;
      let high = piano.notes.length;
      while (low < high) {
        let mid = (low + high) >> 1;
        if (piano.notes[mid].start < ms) low = mid + 1;
        else high = mid;
      }
      piano.next = low;
    }

    function schedulePiano() {
      if (!ctx || !playing || !piano.on || piano.notes.length === 0) return;
      // Timed by what is heard, so the piano comes as late as the transposed stems.
      let song = heardTime();
      let until = (song + AHEAD_S * rate) * 1000;
      let now = audioNow();
      while (piano.next < piano.notes.length && piano.notes[piano.next].start < until) {
        let note = piano.notes[piano.next];
        let when = now + Math.max(0, note.start / 1000 - song) / rate;
        let midi = Math.max(0, Math.min(127, note.midi + transpose));
        voice(midi, note.velocity, when, (note.end - note.start) / 1000 / rate);
        piano.next += 1;
      }
    }

    // --- keeping the stems together -------------------------------------------------------------

    function watch() {
      let lead = first();
      if (!lead || !playing) return;
      let gaps = tracks.slice(1).map(function (track) {
        return track.element.currentTime - lead.currentTime;
      });
      let check = core.driftCheck(strikes, gaps);
      strikes = check.strikes;
      check.reseek.forEach(function (index) {
        tracks[index + 1].element.currentTime = lead.currentTime;
      });
      if (Math.abs(fedTime() - lead.currentTime) > 0.05) reanchor();
    }

    /** A stem at its volume when heard, silent when not: faded, so there is no click. */
    function level(track) {
      let target = track.on ? track.volume : 0;
      if (track.gain && ctx) {
        track.gain.gain.cancelScheduledValues(ctx.currentTime);
        track.gain.gain.setTargetAtTime(target, ctx.currentTime, RAMP_S / 3);
      } else {
        // Without Web Audio the element's own volume does it.
        track.element.muted = !track.on;
        track.element.volume = track.volume;
      }
    }

    function applyRate(element) {
      element.defaultPlaybackRate = rate;
      element.playbackRate = rate;
      element.preservesPitch = true;
      element.mozPreservesPitch = true;
      element.webkitPreservesPitch = true;
    }

    function startTimers() {
      stopTimers();
      watchTimer = setInterval(watch, WATCH_MS);
      scheduleTimer = setInterval(schedulePiano, SCHEDULE_MS);
    }

    function stopTimers() {
      if (watchTimer !== null) clearInterval(watchTimer);
      if (scheduleTimer !== null) clearInterval(scheduleTimer);
      watchTimer = null;
      scheduleTimer = null;
    }

    function playAll() {
      tracks.forEach(function (track) {
        let started = track.element.play();
        if (started && typeof started.catch === 'function') started.catch(function () {});
      });
      playing = true;
      unlocked = true;
      strikes = [];
      reanchor();
      startedAt = anchor.song;
      seekPiano(startedAt);
      startTimers();
      schedulePiano();
    }

    /** Every stem moved to `seconds`, waiting until each has got there. */
    function seekAll(seconds) {
      return Promise.all(
        tracks.map(function (track) {
          return new Promise(function (resolve) {
            let element = track.element;
            if (Math.abs(element.currentTime - seconds) < 0.001) {
              resolve();
              return;
            }
            let timer = setTimeout(done, 1500);
            function done() {
              clearTimeout(timer);
              element.removeEventListener('seeked', done);
              resolve();
            }
            element.addEventListener('seeked', done);
            element.currentTime = seconds;
          });
        }),
      );
    }

    /** The transpose's worklet, or null where there is none (or it would not load). */
    function loadShifter() {
      if (!ctx.audioWorklet || typeof root.AudioWorkletNode !== 'function') {
        return Promise.resolve(null);
      }
      return ctx.audioWorklet
        .addModule(SHIFT_URL)
        .then(function () {
          return new root.AudioWorkletNode(ctx, SHIFT_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
          });
        })
        .catch(function (error) {
          // A song left while it was opening closes its context, and the load with it: not worth a word.
          if (ctx) console.warn('[instruments] no transpose in this browser', error);
          return null;
        });
    }

    return {
      /**
       * The stems, as blob URLs, in order: the first is the one the others follow. Resolves once
       * every one can play.
       */
      load: function (parts) {
        let wired = Promise.resolve();
        if (AudioContextType) {
          ctx = new AudioContextType();
          master = ctx.createGain();
          master.connect(ctx.destination);
          piano.gain = ctx.createGain();
          piano.gain.gain.value = 0;
          piano.gain.connect(master);
          // Played by hand, so a little louder than the chords under the band; a limiter after it,
          // so ten fingers at once do not clip.
          hand = ctx.createGain();
          hand.gain.value = 1.6;
          let limiter = ctx.createDynamicsCompressor();
          limiter.threshold.value = -8;
          limiter.knee.value = 6;
          limiter.ratio.value = 12;
          limiter.attack.value = 0.003;
          limiter.release.value = 0.25;
          hand.connect(limiter);
          limiter.connect(master);
          pitched = ctx.createGain();
          held = ctx.createDelay(1);
          held.connect(master);
          wired = loadShifter().then(function (node) {
            if (!ctx) return;
            if (node === null) {
              pitched.connect(master);
              return;
            }
            shifter = node;
            latency = SHIFT_FRAME / ctx.sampleRate;
            held.delayTime.value = latency;
            pitched.connect(shifter);
            shifter.connect(master);
          });
        }
        tracks = parts.map(function (part) {
          let element = new Audio();
          element.preload = 'auto';
          element.src = part.url;
          applyRate(element);
          let gain = null;
          if (ctx) {
            let source = ctx.createMediaElementSource(element);
            gain = ctx.createGain();
            source.connect(gain);
            // A drum has no key: never moved, only held back as long as the moved ones.
            gain.connect(part.name === 'drums' ? held : pitched);
          }
          return { name: part.name, element: element, gain: gain, on: true, volume: 1 };
        });
        if (tracks[0]) {
          tracks[0].element.addEventListener('ended', function () {
            playing = false;
            stopTimers();
            hushPiano();
            tracks.forEach(function (track) {
              track.element.pause();
            });
            endedListeners.forEach(function (listener) {
              listener();
            });
          });
        }
        return wired.then(function () {
          return Promise.all(
            tracks.map(function (track) {
              return whenReady(track.element);
            }),
          );
        });
      },

      play: function () {
        if (playing || tracks.length === 0) return;
        if (ctx && ctx.state !== 'running') ctx.resume();
        let at = time();
        if (duration() > 0 && at >= duration() - 0.05) at = 0;
        if (!unlocked) {
          // The first play is in the tap's own call: Safari lets an element play only from a tap.
          tracks.forEach(function (track) {
            track.element.currentTime = at;
          });
          playAll();
          return;
        }
        seekAll(at).then(playAll);
      },

      pause: function () {
        if (!playing) return;
        let at = time();
        playing = false;
        stopTimers();
        hushPiano();
        tracks.forEach(function (track) {
          track.element.pause();
        });
        tracks.forEach(function (track) {
          track.element.currentTime = at;
        });
      },

      /** Move to `seconds`, playing on if it was playing. */
      seek: function (seconds) {
        let at = Math.max(0, Math.min(duration() || seconds, seconds));
        let was = playing;
        if (was) {
          playing = false;
          stopTimers();
          hushPiano();
          tracks.forEach(function (track) {
            track.element.pause();
          });
        }
        return seekAll(at).then(function () {
          if (was) playAll();
        });
      },

      isPlaying: function () {
        return playing;
      },

      /** Play at `next` times the speed (half to one and a half), the pitch kept. */
      setRate: function (next) {
        let clamped = Math.min(core.RATE_MAX, Math.max(core.RATE_MIN, next));
        if (!(clamped > 0) || clamped === rate) return;
        let at = fedTime();
        rate = clamped;
        tracks.forEach(function (track) {
          applyRate(track.element);
        });
        if (!playing) return;
        anchor = { song: at, ctx: audioNow() };
        // The notes already queued were timed for the old speed.
        hushPiano();
        seekPiano(heardTime());
        schedulePiano();
      },

      rate: function () {
        return rate;
      },

      /**
       * Move the pitched stems and the piano by `semitones` (six each way), the speed kept. The
       * piano's notes already queued are played again in the new key.
       */
      setTranspose: function (semitones) {
        if (!shifter) return;
        let value = core.clampTranspose(semitones);
        if (value === transpose) return;
        transpose = value;
        shifter.port.postMessage({ semitones: value });
        if (!playing) return;
        hushPiano();
        seekPiano(heardTime());
        schedulePiano();
      },

      transpose: function () {
        return transpose;
      },

      /** Whether this browser can transpose. */
      canTranspose: function () {
        return shifter !== null;
      },
      time: time,
      duration: duration,

      /** Hear a stem, or not. Its volume is kept for when it is heard again. */
      setHeard: function (name, on) {
        tracks.forEach(function (track) {
          if (track.name !== name) return;
          track.on = Boolean(on);
          level(track);
        });
      },

      /** A stem's volume, 0 to 1, faded to as it plays. */
      setVolume: function (name, volume) {
        tracks.forEach(function (track) {
          if (track.name !== name) return;
          track.volume = clampVolume(volume);
          level(track);
        });
      },

      /** The chords' piano part: notes `{start, end, midi, velocity}` in ms, sorted by start. */
      setPianoNotes: function (notes) {
        piano.notes = notes || [];
        seekPiano(time());
      },

      /** The chords' piano's volume, 0 to 1. */
      setPianoVolume: function (volume) {
        piano.volume = clampVolume(volume);
        if (!ctx || !piano.on) return;
        piano.gain.gain.cancelScheduledValues(ctx.currentTime);
        piano.gain.gain.setTargetAtTime(piano.volume, ctx.currentTime, RAMP_S / 3);
      },

      /** Hear the chords' piano, or not. */
      setPianoHeard: function (on) {
        piano.on = on && ctx !== null;
        if (!ctx) return;
        piano.gain.gain.cancelScheduledValues(ctx.currentTime);
        piano.gain.gain.setTargetAtTime(on ? piano.volume : 0, ctx.currentTime, RAMP_S / 3);
        if (on) {
          wantSamples();
          seekPiano(time());
          schedulePiano();
        } else {
          hushPiano();
        }
      },

      /**
       * Sound a key pressed on the page's piano (`midi`, `velocity` 1–127) at once, until
       * `releaseKey`. The same key pressed again is struck again. False where nothing can sound.
       */
      pressKey: function (midi, velocity) {
        if (!ctx) return false;
        if (ctx.state !== 'running') ctx.resume();
        // The first key plays the simple piano; the recorded one takes over once it is in.
        wantSamples();
        let now = ctx.currentTime;
        if (pressed[midi]) letGo(pressed[midi], now);
        pressed[midi] = strike(midi, velocity || 100, now, hand);
        return true;
      },

      /** A key on the page's piano let go: it dies away. */
      releaseKey: function (midi) {
        let entry = pressed[midi];
        if (!entry || !ctx) return;
        delete pressed[midi];
        letGo(entry, ctx.currentTime);
      },

      /**
       * Load the recorded piano now, before a key is played (a keyboard was plugged in). Resolves
       * true once it plays, false where the simple piano stays.
       */
      preparePiano: function () {
        return wantSamples();
      },

      /** Whether the chords can be heard here at all. */
      canPlayPiano: function () {
        return Boolean(AudioContextType);
      },

      onEnded: function (listener) {
        endedListeners.push(listener);
      },

      destroy: function () {
        playing = false;
        stopTimers();
        tracks.forEach(function (track) {
          track.element.pause();
          track.element.removeAttribute('src');
          track.element.load();
        });
        tracks = [];
        endedListeners = [];
        if (shifter) shifter.port.close();
        shifter = null;
        pressed = {};
        samples = null;
        sampling = null;
        if (ctx) ctx.close();
        ctx = null;
      },
    };
  }

  root.ChorderoStemAudio = {
    createStemPlayer: createStemPlayer,
    fetchBlob: fetchBlob,
    onsetOf: onsetOf,
    nearestSample: nearestSample,
  };
})(this);
