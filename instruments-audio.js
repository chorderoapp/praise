/*
 * The Instruments tab's sound: a shared song's stems played together, each switched on and off, and
 * the song's chords played on a small piano of the page's own.
 *
 *   <audio> per stem (a blob URL: the whole file, downloaded first)
 *      └─ MediaElementSource ─ Gain (its volume, or 0 when off; a 15 ms ramp: no click) ─┐
 *   the chords' piano: oscillators, scheduled ahead ─ Gain (its volume, or 0) ───────┼─ master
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

  /** A volume as the player takes it: a number from 0 to 1. */
  function clampVolume(volume) {
    let value = Number(volume);
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  }

  function createStemPlayer() {
    let AudioContextType = root.AudioContext || root.webkitAudioContext;
    let ctx = null;
    let master = null;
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

    /** Where the song is, in seconds, smoothly. */
    function time() {
      let lead = first();
      if (!lead) return 0;
      if (!playing) return lead.currentTime;
      let at = anchor.song + (audioNow() - anchor.ctx) * rate;
      return Math.min(at, lead.duration || at);
    }

    function duration() {
      let lead = first();
      return lead && isFinite(lead.duration) ? lead.duration : 0;
    }

    // --- the chords' piano ---------------------------------------------------------------------

    function voice(midi, velocity, when, length) {
      let frequency = 440 * Math.pow(2, (midi - 69) / 12);
      let peak = 0.11 * Math.max(0.15, velocity / 127);
      let end = when + Math.max(0.12, length);
      let out = ctx.createGain();
      out.gain.setValueAtTime(0, when);
      out.gain.linearRampToValueAtTime(peak, when + 0.006);
      out.gain.setTargetAtTime(peak * 0.32, when + 0.006, 0.4);
      out.gain.setTargetAtTime(0, end, 0.1);
      let tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = Math.min(9000, frequency * 7);
      tone.connect(out);
      out.connect(piano.gain);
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
        osc.stop(end + 0.6);
        return osc;
      });
      let entry = { out: out, oscillators: oscillators, end: end + 0.6 };
      piano.voices.push(entry);
      oscillators[0].onended = function () {
        out.disconnect();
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
          entry.oscillators.forEach(function (osc) {
            osc.stop(now + 0.1);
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
      let song = time();
      let until = (song + AHEAD_S * rate) * 1000;
      let now = audioNow();
      while (piano.next < piano.notes.length && piano.notes[piano.next].start < until) {
        let note = piano.notes[piano.next];
        let when = now + Math.max(0, note.start / 1000 - song) / rate;
        voice(note.midi, note.velocity, when, (note.end - note.start) / 1000 / rate);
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
      if (Math.abs(time() - lead.currentTime) > 0.05) reanchor();
    }

    /** The element plays at the player's speed, its pitch kept. */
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
      seekPiano(time());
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

    return {
      /**
       * The stems, as blob URLs, in order: the first is the one the others follow. Resolves once
       * every one can play.
       */
      load: function (parts) {
        if (AudioContextType) {
          ctx = new AudioContextType();
          master = ctx.createGain();
          master.connect(ctx.destination);
          piano.gain = ctx.createGain();
          piano.gain.gain.value = 0;
          piano.gain.connect(master);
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
            gain.connect(master);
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
        return Promise.all(
          tracks.map(function (track) {
            return whenReady(track.element);
          }),
        );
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
        let at = time();
        rate = clamped;
        tracks.forEach(function (track) {
          applyRate(track.element);
        });
        if (!playing) return;
        anchor = { song: at, ctx: audioNow() };
        // The notes already queued were timed for the old speed.
        hushPiano();
        seekPiano(at);
        schedulePiano();
      },

      rate: function () {
        return rate;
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
          seekPiano(time());
          schedulePiano();
        } else {
          hushPiano();
        }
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
        if (ctx) ctx.close();
        ctx = null;
      },
    };
  }

  root.ChorderoStemAudio = { createStemPlayer: createStemPlayer, fetchBlob: fetchBlob };
})(this);
