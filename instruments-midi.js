/*
 * A keyboard plugged into the computer (or a phone), played through the Instruments tab's piano:
 * Web MIDI, in Chrome, Edge, Opera and Firefox; not in Safari.
 *
 *   USB keyboard ─ MIDI ─ navigator.requestMIDIAccess ─ readMessage ─ createSustain ─ pressKey
 *                                                                                   └ releaseKey
 *
 * Any class-compliant USB-MIDI keyboard works (its USB "to Host" port), and one with only 5-pin
 * MIDI through a MIDI-to-USB cable. Every input plugged in is listened to, and one plugged in or
 * pulled out later is picked up as it happens.
 *
 * The browser asks once whether the page may use MIDI devices. Once it is allowed, a song opened
 * later connects by itself (`alreadyAllowed`), without asking again.
 *
 * The sustain pedal (controller 64) holds the keys let go while it is down, as a piano's does. A
 * keyboard's "all notes off" lets everything go.
 */
(function (root) {
  'use strict';

  let NOTE_OFF = 0x80;
  let NOTE_ON = 0x90;
  let CONTROL = 0xb0;
  let SUSTAIN = 64;
  let ALL_SOUND_OFF = 120;
  let ALL_NOTES_OFF = 123;

  /**
   * One MIDI message, as the piano needs it: `{type: 'on', note, velocity}`, `{type: 'off', note}`,
   * `{type: 'pedal', down}`, `{type: 'all-off'}`, or null for anything else (clock, active
   * sensing, other controllers). A note on at velocity 0 is a note off, as MIDI has it.
   */
  function readMessage(data) {
    if (!data || data.length < 3) return null;
    let kind = data[0] & 0xf0;
    if (kind === NOTE_ON && data[2] > 0) return { type: 'on', note: data[1], velocity: data[2] };
    if (kind === NOTE_ON || kind === NOTE_OFF) return { type: 'off', note: data[1] };
    if (kind === CONTROL && data[1] === SUSTAIN) return { type: 'pedal', down: data[2] >= 64 };
    if (kind === CONTROL && (data[1] === ALL_SOUND_OFF || data[1] === ALL_NOTES_OFF)) {
      return { type: 'all-off' };
    }
    return null;
  }

  /**
   * The keys held and the pedal: `sound(note, velocity)` when a key goes down, `silence(note)` when
   * it is let go — or, with the pedal down, when the pedal comes up.
   */
  function createSustain(sound, silence) {
    let held = {};
    let sustained = {};
    let pedal = false;
    return {
      down: function (note, velocity) {
        held[note] = true;
        delete sustained[note];
        sound(note, velocity);
      },
      up: function (note) {
        if (!held[note]) return;
        delete held[note];
        if (pedal) sustained[note] = true;
        else silence(note);
      },
      pedal: function (down) {
        pedal = down;
        if (down) return;
        Object.keys(sustained).forEach(function (note) {
          delete sustained[note];
          silence(Number(note));
        });
      },
      allOff: function () {
        let notes = Object.keys(held).concat(Object.keys(sustained));
        held = {};
        sustained = {};
        pedal = false;
        notes.forEach(function (note) {
          silence(Number(note));
        });
      },
      /** The notes sounding, held or kept by the pedal, lowest first. */
      sounding: function () {
        let all = {};
        Object.keys(held).forEach(function (note) {
          all[note] = true;
        });
        Object.keys(sustained).forEach(function (note) {
          all[note] = true;
        });
        return Object.keys(all)
          .map(Number)
          .sort(function (a, b) {
            return a - b;
          });
      },
    };
  }

  function nav() {
    return typeof navigator === 'undefined' ? null : navigator;
  }

  /** Whether this browser can hear a keyboard at all. */
  function supported() {
    let n = nav();
    return Boolean(n && typeof n.requestMIDIAccess === 'function');
  }

  /** Whether this browser already allows the page MIDI, so it can connect without asking. */
  function alreadyAllowed() {
    let n = nav();
    if (!supported() || !n.permissions || typeof n.permissions.query !== 'function') {
      return Promise.resolve(false);
    }
    return n.permissions.query({ name: 'midi', sysex: false }).then(
      function (status) {
        return status.state === 'granted';
      },
      function () {
        return false;
      },
    );
  }

  let access = null;

  /** The browser's MIDI, asked for once per page: the same answer for every song opened. */
  function requestAccess() {
    if (!access) {
      access = nav()
        .requestMIDIAccess({ sysex: false })
        .catch(function (error) {
          access = null;
          throw error;
        });
    }
    return access;
  }

  /** The names to show for the `inputs` connected, each once. */
  function deviceNames(inputs) {
    let names = [];
    inputs.forEach(function (input) {
      let name = String(input.name || '').trim() || 'MIDI keyboard';
      if (names.indexOf(name) < 0) names.push(name);
    });
    return names;
  }

  /**
   * Listen to every keyboard plugged in. `listener.note(midi, velocity)` and `listener.release(midi)`
   * play it; `listener.devices(names)` hears what is plugged in, now and whenever that changes;
   * `listener.sounding(notes)` hears the keys sounding after each change. Resolves to a function
   * that stops listening (and lets every key go), or rejects if the page may not use MIDI.
   */
  function listen(listener) {
    return requestAccess().then(function (midi) {
      let stopped = false;
      let attached = [];
      let sustain = createSustain(
        function (note, velocity) {
          listener.note(note, velocity);
        },
        function (note) {
          listener.release(note);
        },
      );

      function tell() {
        if (listener.sounding) listener.sounding(sustain.sounding());
      }

      function onMessage(event) {
        if (stopped) return;
        let message = readMessage(event.data);
        if (!message) return;
        if (message.type === 'on') sustain.down(message.note, message.velocity);
        else if (message.type === 'off') sustain.up(message.note);
        else if (message.type === 'pedal') sustain.pedal(message.down);
        else sustain.allOff();
        tell();
      }

      function attach() {
        attached.forEach(function (input) {
          input.removeEventListener('midimessage', onMessage);
        });
        attached = [];
        midi.inputs.forEach(function (input) {
          if (input.state !== 'connected') return;
          input.addEventListener('midimessage', onMessage);
          if (typeof input.open === 'function') {
            input.open().catch(function (error) {
              // Another program has it (on older Windows only one may): the others still play.
              console.warn('[instruments] could not open ' + input.name, error);
            });
          }
          attached.push(input);
        });
        listener.devices(deviceNames(attached));
      }

      function onState(event) {
        if (stopped) return;
        // A keyboard pulled out with keys down would leave them sounding.
        if (
          event &&
          event.port &&
          event.port.type === 'input' &&
          event.port.state !== 'connected'
        ) {
          sustain.allOff();
          tell();
        }
        attach();
      }

      midi.addEventListener('statechange', onState);
      attach();

      return function stop() {
        if (stopped) return;
        stopped = true;
        midi.removeEventListener('statechange', onState);
        attached.forEach(function (input) {
          input.removeEventListener('midimessage', onMessage);
          // Free it for other programs, now that this page is done with it.
          if (typeof input.close === 'function') input.close().catch(function () {});
        });
        attached = [];
        sustain.allOff();
        tell();
      };
    });
  }

  let midi = {
    readMessage: readMessage,
    createSustain: createSustain,
    deviceNames: deviceNames,
    supported: supported,
    alreadyAllowed: alreadyAllowed,
    listen: listen,
  };
  if (typeof module === 'object' && module.exports) {
    module.exports = midi;
    return;
  }
  root.ChorderoMidi = midi;
})(this);
