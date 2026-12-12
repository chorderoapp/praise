/*
 * The Instruments tab's pure parts: reading a shared song and its notes and chords, the piano's
 * layout, what sounds when, and the small decisions the player makes. No DOM, no network, no audio
 * here, so the app's jest tests can pin every rule (`tests/unit/web/instruments.test.ts`).
 *
 * The notes and chords (the "lead") are what the Chordero app heard in the song and saved beside it
 * (`save_shared_extraction_lead`, `src/features/extraction/shared/webLead.ts`):
 *
 *   { v: 1, durationMs, key, bpm,
 *     chords:     [[startMs, endMs, "G"], …],
 *     chordPiano: [[startMs, lengthMs, midi, velocity], …],
 *     notes:      { piano: [[startMs, endMs, midi, velocity], …], … } }
 *
 * The keyboard's layout is the app's own (`src/features/extraction/lead/keyboardGeometry.ts`),
 * ported, and so is the Lead screen's "Now": what an instrument's notes are and the chord they make
 * (`noteTimeline.ts`, `chordName.ts`, `noteNames.ts`), the chord spelling (`spelling.ts`) and the
 * transpose of chords and keys (`transpose.ts`, `keys.ts`). Tests keep each port the same as the app.
 */
(function (root) {
  'use strict';

  /** The instruments in the order the page lists them: the voice first, the drums near the end. */
  let STEMS = ['vocals', 'guitar', 'bass', 'piano', 'drums', 'other'];
  /** Every instrument but the drums plays notes. */
  let PITCHED = ['vocals', 'guitar', 'bass', 'piano', 'other'];
  /** The rows: the instruments, then the chords played on a piano. */
  let PARTS = STEMS.concat(['chords']);
  let LABELS = {
    vocals: 'Vocals',
    guitar: 'Guitar',
    bass: 'Bass',
    piano: 'Piano',
    drums: 'Drums',
    other: 'Other',
    chords: 'Chords',
  };

  /** How far ahead the falling notes show: long enough to read the next few keys before they come. */
  let VISIBLE_MS = 4000;
  /** A stem this far from the first, two checks running, is put back in step. */
  let DRIFT_TOLERANCE_S = 0.035;
  let DRIFT_STRIKES = 2;

  // The app's keyboard (`keyboardGeometry.ts`): the same numbers, so a range fits the same way.
  let MIN_OCTAVES = 2;
  let MIN_WHITE_KEY = 16;
  let BLACK_KEY_RATIO = 0.62;
  let LOWEST = 21;
  let HIGHEST = 108;

  let LIMITS = {
    chords: 20000,
    notes: 200000,
    nameLength: 24,
    lyricLines: 5000,
    pieces: 300,
    pieceLength: 400,
    headingLength: 40,
  };

  /** The app's `LINE_LINGER_MS` (`lyricsFormat.ts`): a line stays lit this long after it ends. */
  let LINE_LINGER_MS = 2000;

  /** The player's speed: half to one and a half, in steps of 5%. */
  let RATE_MIN = 0.5;
  let RATE_MAX = 1.5;
  let RATE_STEP = 0.05;

  // The app's Lead "Now" (`chordName.ts`): how long a chord stays named, and how far back the notes
  // of a broken chord are gathered.
  let HOLD_MS = 1500;
  let GAP_HOLD_MS = 500;
  let RECENT_MS = 900;
  /** Spelled with sharps: the app's default (`CHROMATIC`, `src/features/chords/notes.ts`). */
  let NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

  // Chord spelling, as the app's Settings → Chord spelling (`spelling.ts`): only the five black keys
  // have two names a musician would write, and a choice for one is kept for every chord and note.
  let BLACK_KEYS = [1, 3, 6, 8, 10];
  let LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  // The app's chord reading (`parseChord.ts`): an uppercase root, its accidental, the suffix kept as
  // written, and a slash bass; "N.C." is no chord; a group of chords keeps the marks between them.
  let NO_CHORD_NAME = /^n\.?c\.?$/i;
  let CHORD_NAME = /^([A-G])([#b♯♭]?)([^/\s]*)(?:\/([A-G])([#b♯♭]?))?$/;
  let GROUP_SEPARATOR = /([\s\-–—|,]+|[()])/;
  let SEPARATOR_ONLY = /^[\s\-–—|,()]+$/;
  /** How far the transpose goes each way: the app mixer's `MAX_TRANSPOSE`. */
  let TRANSPOSE_MAX = 6;
  /** A key as the app reads one (`keys.ts`): "G", "F#m", "Bb", "E minor". */
  let KEY_NAME = /^([A-G])([#b♯♭]?)\s*([A-Za-z-]*)$/;
  let MINOR_WORDS = ['m', 'min', 'minor', '-'];
  let MAJOR_WORDS = ['', 'maj', 'major'];
  /** The keys written with flats (the app's `FLAT_KEYS`): F, Bb, Eb, Ab, Db, Gb, and Dm to Ebm. */
  let FLAT_MAJOR_KEYS = [5, 10, 3, 8, 1, 6];
  let FLAT_MINOR_KEYS = [2, 7, 0, 5, 10, 3];
  /** Chords on one line of a song's chord chart, when it has no words. */
  let CHART_CHORDS = 4;
  /** Every kind of chord named, commonest first, with its suffix and its notes above the root. */
  let CHORD_KINDS = [
    ['', [0, 4, 7]],
    ['m', [0, 3, 7]],
    ['7', [0, 4, 7, 10]],
    ['m7', [0, 3, 7, 10]],
    ['maj7', [0, 4, 7, 11]],
    ['sus4', [0, 5, 7]],
    ['sus2', [0, 2, 7]],
    ['5', [0, 7]],
    ['dim', [0, 3, 6]],
    ['aug', [0, 4, 8]],
    ['6', [0, 4, 7, 9]],
    ['m6', [0, 3, 7, 9]],
    ['add9', [0, 4, 7, 14]],
    ['9', [0, 4, 7, 10, 14]],
    ['m9', [0, 3, 7, 10, 14]],
    ['maj9', [0, 4, 7, 11, 14]],
    ['7sus4', [0, 5, 7, 10]],
    ['m7b5', [0, 3, 6, 10]],
    ['dim7', [0, 3, 6, 9]],
    ['11', [0, 7, 10, 14, 17]],
    ['13', [0, 4, 7, 10, 14, 21]],
  ];
  let CHORD_TEMPLATES = CHORD_KINDS.map(function (kind, rank) {
    let tones = [];
    kind[1].forEach(function (interval) {
      if (tones.indexOf(interval % 12) < 0) tones.push(interval % 12);
    });
    // The perfect fifth may be left out, but not from a power chord, which is nothing else.
    let optional = kind[0] === '5' || tones.indexOf(7) < 0 ? [] : [7];
    return { rank: rank, suffix: kind[0], tones: tones, optional: optional };
  });
  let UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  function isNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function isMidi(value) {
    return isNumber(value) && Math.floor(value) === value && value >= 0 && value <= 127;
  }

  function isBlackKey(midi) {
    let pitch = ((midi % 12) + 12) % 12;
    return pitch === 1 || pitch === 3 || pitch === 6 || pitch === 8 || pitch === 10;
  }

  function byStart(a, b) {
    return a.start - b.start || a.midi - b.midi;
  }

  /** One part's notes, sorted by start, with the longest note's length for looking back. */
  function noteList(notes) {
    let sorted = notes.slice().sort(byStart);
    let longest = 0;
    sorted.forEach(function (note) {
      longest = Math.max(longest, note.end - note.start);
    });
    return { notes: sorted, longest: longest };
  }

  function readNotes(raw, isLength) {
    let out = [];
    if (!Array.isArray(raw)) return out;
    for (let i = 0; i < raw.length && out.length < LIMITS.notes; i += 1) {
      let entry = raw[i];
      if (!Array.isArray(entry) || entry.length < 3) continue;
      let start = entry[0];
      let second = entry[1];
      let midi = entry[2];
      let velocity = isNumber(entry[3]) ? Math.max(0, Math.min(127, entry[3])) : 90;
      if (!isNumber(start) || !isNumber(second) || !isMidi(midi) || start < 0) continue;
      let end = isLength ? start + second : second;
      if (!(end > start)) continue;
      out.push({ start: start, end: end, midi: midi, velocity: velocity });
    }
    return out;
  }

  /**
   * The lead as the page uses it, or null for anything that is not one. Bad entries are dropped,
   * not trusted: chords in order, each part's notes sorted by start.
   */
  /**
   * The words with the chords over them (`webLead.ts`'s `lyrics`): sections, each with its heading,
   * and every line once more in one list, in time order, for finding the one being sung.
   */
  function readLyrics(raw) {
    let sections = [];
    let lines = [];
    (Array.isArray(raw) ? raw : []).forEach(function (entry) {
      if (lines.length >= LIMITS.lyricLines || !Array.isArray(entry)) return;
      let heading =
        typeof entry[0] === 'string' && entry[0].trim() !== ''
          ? entry[0].trim().slice(0, LIMITS.headingLength)
          : null;
      let section = { heading: heading, lines: [] };
      (Array.isArray(entry[1]) ? entry[1] : []).forEach(function (line) {
        if (lines.length >= LIMITS.lyricLines || !Array.isArray(line)) return;
        let start = line[0];
        let end = line[1];
        if (!isNumber(start) || !isNumber(end) || start < 0 || end < start) return;
        // Lines out of time order would lose the one being sung: one that goes back is left out.
        let before = lines[lines.length - 1];
        if (before && start < before.start) return;
        let pieces = [];
        (Array.isArray(line[3]) ? line[3] : []).forEach(function (piece) {
          if (pieces.length >= LIMITS.pieces || !Array.isArray(piece)) return;
          let text = typeof piece[0] === 'string' ? piece[0].slice(0, LIMITS.pieceLength) : '';
          let chord = typeof piece[1] === 'string' ? piece[1].trim() : '';
          if (chord.length > LIMITS.nameLength) chord = '';
          if (text === '' && chord === '') return;
          pieces.push({ text: text, chord: chord === '' ? null : chord });
        });
        if (pieces.length === 0) return;
        let item = {
          start: start,
          end: end,
          chords: line[2] === 'c',
          pieces: pieces,
          index: lines.length,
        };
        section.lines.push(item);
        lines.push(item);
      });
      if (section.lines.length > 0) sections.push(section);
    });
    return { sections: sections, lines: lines };
  }

  /** The words of a line, as one text: what a screen reader says. */
  function lineWords(line) {
    if (line.chords) {
      return line.pieces
        .map(function (piece) {
          return piece.chord || piece.text;
        })
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
    return line.pieces
      .map(function (piece) {
        return piece.text;
      })
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * The line being sung at `ms`, or -1 before the first and in a long gap between lines: the app's
   * `lineIndexAt` (`lyricsFormat.ts`), a binary search, as it runs on every frame.
   */
  function lineIndexAt(lines, ms) {
    let low = 0;
    let high = lines.length - 1;
    let found = -1;
    while (low <= high) {
      let mid = (low + high) >> 1;
      if (lines[mid].start <= ms) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    let hit = lines[found];
    if (hit === undefined || ms >= hit.end + LINE_LINGER_MS) return -1;
    return found;
  }

  function readLead(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1) return null;
    let chords = [];
    (Array.isArray(raw.chords) ? raw.chords : []).forEach(function (entry) {
      if (chords.length >= LIMITS.chords || !Array.isArray(entry)) return;
      let start = entry[0];
      let end = entry[1];
      let name = typeof entry[2] === 'string' ? entry[2].trim() : '';
      if (!isNumber(start) || !isNumber(end) || !(end > start) || start < 0) return;
      if (name === '' || name.length > LIMITS.nameLength) return;
      chords.push({ start: start, end: end, name: name });
    });
    chords.sort(function (a, b) {
      return a.start - b.start;
    });

    let parts = {};
    let notes = raw.notes !== null && typeof raw.notes === 'object' ? raw.notes : {};
    PITCHED.forEach(function (stem) {
      let list = readNotes(notes[stem], false);
      if (list.length > 0) parts[stem] = withSteps(noteList(list));
    });
    let piano = readNotes(raw.chordPiano, true);
    if (piano.length > 0) parts.chords = withSteps(noteList(piano));

    let durationMs = isNumber(raw.durationMs) && raw.durationMs > 0 ? raw.durationMs : 0;
    let key = typeof raw.key === 'string' && raw.key.trim() !== '' ? raw.key.trim() : null;
    let bpm = isNumber(raw.bpm) && raw.bpm > 0 ? Math.round(raw.bpm) : null;
    return {
      durationMs: durationMs,
      key: key,
      bpm: bpm,
      chords: chords,
      parts: parts,
      lyrics: readLyrics(raw.lyrics),
    };
  }

  /** The index of the first note that starts at or after `ms`: a binary search. */
  function firstStartingFrom(notes, ms) {
    let low = 0;
    let high = notes.length;
    while (low < high) {
      let mid = (low + high) >> 1;
      if (notes[mid].start < ms) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  /** The notes of a part that overlap [fromMs, toMs). */
  function notesBetween(list, fromMs, toMs) {
    let out = [];
    if (!list) return out;
    let notes = list.notes;
    for (let i = firstStartingFrom(notes, fromMs - list.longest); i < notes.length; i += 1) {
      let note = notes[i];
      if (note.start >= toMs) break;
      if (note.end > fromMs) out.push(note);
    }
    return out;
  }

  /** The pitches a part is sounding at `ms`, lowest first, each once. */
  function soundingAt(list, ms) {
    let seen = {};
    let out = [];
    notesBetween(list, ms, ms + 1).forEach(function (note) {
      if (note.start <= ms && !seen[note.midi]) {
        seen[note.midi] = true;
        out.push(note.midi);
      }
    });
    return out.sort(function (a, b) {
      return a - b;
    });
  }

  // --- What an instrument plays now: the app's Lead "Now" -------------------------------------------

  function pitchClassOf(midi) {
    return ((midi % 12) + 12) % 12;
  }

  /** "C4", "F#3": middle C is C4, spelled as chosen, sharps otherwise (`noteNames.ts`). */
  function noteName(midi, spelling) {
    return spellPitchClass(pitchClassOf(midi), false, spelling) + (Math.floor(midi / 12) - 1);
  }

  /** A note's name without its octave, as chosen: "F#" or "Gb" for 66. */
  function keyName(midi, spelling) {
    return spellPitchClass(pitchClassOf(midi), false, spelling);
  }

  // --- chord spelling --------------------------------------------------------------------------

  /** A spelling choice as kept: `{1: 'sharp', 10: 'flat'}`, black keys only; anything else dropped. */
  function readSpelling(raw) {
    let out = {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
    BLACK_KEYS.forEach(function (pitchClass) {
      let value = raw[pitchClass];
      if (value === 'sharp' || value === 'flat') out[pitchClass] = value;
    });
    return out;
  }

  function hasSpelling(spelling) {
    return (
      Boolean(spelling) &&
      BLACK_KEYS.some(function (pitchClass) {
        return spelling[pitchClass] !== undefined;
      })
    );
  }

  /** The five choices, for the control: each black key's two names, and which is chosen. */
  function spellingPairs(spelling) {
    return BLACK_KEYS.map(function (pitchClass) {
      return {
        pitchClass: pitchClass,
        sharp: NOTE_NAMES[pitchClass],
        flat: FLAT_NAMES[pitchClass],
        chosen: (spelling && spelling[pitchClass]) || null,
      };
    });
  }

  /** One pitch class's name: the choice for it, or flats or sharps as before. */
  function spellPitchClass(pitchClass, preferFlats, spelling) {
    let chosen = spelling ? spelling[pitchClass] : undefined;
    let flats = chosen === undefined ? preferFlats : chosen === 'flat';
    return (flats ? FLAT_NAMES : NOTE_NAMES)[pitchClass];
  }

  function accidentalOf(mark) {
    if (mark === '#' || mark === '♯') return '#';
    if (mark === 'b' || mark === '♭') return 'b';
    return '';
  }

  /** A note as written, read: its pitch class, and its usual name (E#, Fb, B#, Cb fold to naturals). */
  function readNote(letter, mark) {
    let accidental = accidentalOf(mark);
    let index =
      (LETTERS[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0) + 12) % 12;
    let written = letter + accidental;
    let name =
      written === NOTE_NAMES[index] || written === FLAT_NAMES[index]
        ? written
        : (accidental === 'b' ? FLAT_NAMES : NOTE_NAMES)[index];
    return { index: index, name: name };
  }

  function readChordName(input) {
    let name = String(input).trim();
    if (name === '' || NO_CHORD_NAME.test(name)) return null;
    let match = CHORD_NAME.exec(name);
    if (match === null) return null;
    let root = readNote(match[1], match[2]);
    let bass = match[4] ? readNote(match[4], match[5] || '') : null;
    return { root: root, suffix: match[3] || '', bass: bass };
  }

  /** A group of chords written as one (`A-B-C#m`, `(A)`): its pieces, or null when it is not one. */
  function chordGroupParts(name) {
    if (!GROUP_SEPARATOR.test(name)) return null;
    let parts = name.split(GROUP_SEPARATOR).filter(function (part) {
      return part.length > 0;
    });
    let chords = 0;
    for (let i = 0; i < parts.length; i += 1) {
      let part = parts[i];
      if (SEPARATOR_ONLY.test(part)) continue;
      if (readChordName(part) === null && !NO_CHORD_NAME.test(part.trim())) return null;
      chords += 1;
    }
    return chords > 0 ? parts : null;
  }

  /**
   * A chord as chosen (the app's `respellChord`): `Abm7` → `G#m7` when G# is chosen. The suffix is
   * kept as written; a note not chosen keeps the chord's own family (flats if it is written with any).
   * No choice, "N.C." and what is not a chord come back as they are.
   */
  function respellChord(name, spelling) {
    if (!hasSpelling(spelling)) return name;
    let parts = chordGroupParts(name);
    if (parts !== null) {
      return parts
        .map(function (part) {
          return SEPARATOR_ONLY.test(part) ? part : respellChord(part, spelling);
        })
        .join('');
    }
    let chord = readChordName(name);
    if (chord === null) return name;
    let flats = /b$/.test(chord.root.name) || (chord.bass !== null && /b$/.test(chord.bass.name));
    return (
      spellPitchClass(chord.root.index, flats, spelling) +
      chord.suffix +
      (chord.bass === null ? '' : '/' + spellPitchClass(chord.bass.index, flats, spelling))
    );
  }

  // --- Transpose: the app's `transpose.ts` and `keys.ts` -------------------------------------------

  function wrapSemitones(semitones) {
    let value = Math.round(Number(semitones));
    return Number.isFinite(value) ? ((value % 12) + 12) % 12 : 0;
  }

  /** A whole number of semitones the transpose can reach (the app's `clampTranspose`). */
  function clampTranspose(semitones) {
    let value = Number(semitones);
    if (!Number.isFinite(value)) return 0;
    return Math.max(-TRANSPOSE_MAX, Math.min(TRANSPOSE_MAX, Math.round(value)));
  }

  /** "+2", "−3", "0": signed, so the direction is never guessed (the app's `transposeLabel`). */
  function transposeLabel(semitones) {
    if (semitones > 0) return '+' + semitones;
    if (semitones < 0) return '−' + -semitones;
    return '0';
  }

  /** Said aloud: "Original key", "2 semitones up" (the app's `transposeValue`). */
  function transposeWords(semitones) {
    if (semitones === 0) return 'Original key';
    let size = Math.abs(semitones);
    return size + ' semitone' + (size === 1 ? '' : 's') + ' ' + (semitones > 0 ? 'up' : 'down');
  }

  function isFlatKey(tonic, mode) {
    return (mode === 'minor' ? FLAT_MINOR_KEYS : FLAT_MAJOR_KEYS).indexOf(tonic) >= 0;
  }

  /** A key read as the app reads it (`parseKey`): its tonic, major or minor, and its spelling. */
  function readKey(input) {
    let match = KEY_NAME.exec(String(input).trim());
    if (match === null) return null;
    let accidental = accidentalOf(match[2]);
    let tonic =
      (LETTERS[match[1]] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0) + 12) % 12;
    let word = match[3] === 'M' ? 'maj' : match[3].toLowerCase();
    let mode =
      MINOR_WORDS.indexOf(word) >= 0 ? 'minor' : MAJOR_WORDS.indexOf(word) >= 0 ? 'major' : null;
    if (mode === null) return null;
    let flats = accidental === 'b' ? true : accidental === '#' ? false : isFlatKey(tonic, mode);
    return { tonic: tonic, mode: mode, flats: flats };
  }

  /** Whether a key is written with flats (the app's `keyPrefersFlats`). */
  function keyPrefersFlats(key) {
    let parsed = readKey(key);
    return parsed ? parsed.flats : false;
  }

  /**
   * The key `semitones` away, with flats when it is a flat key (the app's `keyFromOffset`). No move
   * keeps the key's own spelling; what is not a key comes back as it is.
   */
  function keyFromOffset(key, semitones) {
    let parsed = readKey(key);
    if (parsed === null) return key;
    let shift = wrapSemitones(semitones);
    let tonic = (parsed.tonic + shift) % 12;
    let flats = shift === 0 ? parsed.flats : isFlatKey(tonic, parsed.mode);
    return (flats ? FLAT_NAMES : NOTE_NAMES)[tonic] + (parsed.mode === 'minor' ? 'm' : '');
  }

  /**
   * A chord `semitones` higher (the app's `transposeChord`): the suffix kept, a slash bass moved with
   * the root, each chord of a group moved. Flats when `preferFlats` says so; when it says nothing, as
   * the chord was written. "N.C." and what is not a chord come back as they are.
   */
  function transposeChord(name, semitones, preferFlats) {
    let parts = chordGroupParts(name);
    if (parts !== null) {
      return parts
        .map(function (part) {
          return SEPARATOR_ONLY.test(part) ? part : transposeChord(part, semitones, preferFlats);
        })
        .join('');
    }
    let chord = readChordName(name);
    if (chord === null) return name;
    let shift = wrapSemitones(semitones);
    if (shift === 0 && preferFlats === undefined) return name;
    let flats =
      preferFlats !== undefined
        ? preferFlats
        : /b$/.test(chord.root.name) || (chord.bass !== null && /b$/.test(chord.bass.name));
    let names = flats ? FLAT_NAMES : NOTE_NAMES;
    return (
      names[(chord.root.index + shift) % 12] +
      chord.suffix +
      (chord.bass === null ? '' : '/' + names[(chord.bass.index + shift) % 12])
    );
  }

  /**
   * A chord of the song as the page shows it, `semitones` from the song's `key`: moved and spelled
   * for the key it lands in, then as chosen — Chords + Lyrics' rule (`transposeChart`, then
   * `respellChart`). Unmoved, only the choice applies.
   */
  function chordIn(name, semitones, key, spelling) {
    if (semitones % 12 === 0) return respellChord(name, spelling);
    let landed = key ? keyFromOffset(key, semitones) : null;
    let flats = landed === null ? undefined : keyPrefersFlats(landed);
    return respellChord(transposeChord(name, semitones, flats), spelling);
  }

  /**
   * A chord named from an instrument's notes, `semitones` higher: what the app's Lead names from the
   * notes moved (sharps, then as chosen).
   */
  function notesChordIn(name, semitones, spelling) {
    return respellChord(
      semitones % 12 === 0 ? name : transposeChord(name, semitones, false),
      spelling,
    );
  }

  /** The song's key `semitones` away, spelled as chosen. */
  function keyIn(key, semitones, spelling) {
    return respellChord(keyFromOffset(key, semitones), spelling);
  }

  /**
   * A song with chords but no words, as a chart to follow: its chords in lines of four bars,
   * "| G | D/F# | Em | C |", each line timed like a sung one. The same shape as `readLyrics`.
   */
  function chordChart(chords) {
    let changes = [];
    (chords || []).forEach(function (chord) {
      let last = changes[changes.length - 1];
      if (last && last.name === chord.name && chord.start <= last.end + 1) last.end = chord.end;
      else changes.push({ start: chord.start, end: chord.end, name: chord.name });
    });
    let lines = [];
    for (let at = 0; at < changes.length && lines.length < LIMITS.lyricLines; at += CHART_CHORDS) {
      let chunk = changes.slice(at, at + CHART_CHORDS);
      let pieces = [{ text: '|', chord: null }];
      chunk.forEach(function (change) {
        pieces.push({ text: '', chord: change.name }, { text: '|', chord: null });
      });
      let after = changes[at + CHART_CHORDS];
      lines.push({
        start: chunk[0].start,
        end: after ? after.start : chunk[chunk.length - 1].end,
        chords: true,
        pieces: pieces,
        index: lines.length,
      });
    }
    return { sections: lines.length > 0 ? [{ heading: null, lines: lines }] : [], lines: lines };
  }

  /**
   * The notes as steps (`noteTimeline.ts`): between two neighbouring boundaries (a note starting or
   * ending) what sounds does not change. `times` are the steps' starts; step i's pitches, lowest
   * first, are `pitches[offsets[i]]` up to `pitches[offsets[i + 1]]`.
   */
  function buildSteps(notes) {
    if (notes.length === 0) return { times: [], offsets: [0], pitches: [] };
    let bounds = {};
    let times = [];
    notes.forEach(function (note) {
      [note.start, note.end].forEach(function (at) {
        if (!bounds[at]) {
          bounds[at] = true;
          times.push(at);
        }
      });
    });
    times.sort(function (a, b) {
      return a - b;
    });
    let sorted = notes.slice().sort(function (a, b) {
      return a.start - b.start;
    });
    let offsets = [0];
    let pitches = [];
    let active = [];
    let next = 0;
    times.forEach(function (at) {
      active = active.filter(function (note) {
        return note.end > at;
      });
      while (next < sorted.length && sorted[next].start <= at) {
        if (sorted[next].end > at) active.push(sorted[next]);
        next += 1;
      }
      let seen = {};
      let sounding = [];
      active.forEach(function (note) {
        if (!seen[note.midi]) {
          seen[note.midi] = true;
          sounding.push(note.midi);
        }
      });
      sounding.sort(function (a, b) {
        return a - b;
      });
      Array.prototype.push.apply(pitches, sounding);
      offsets.push(pitches.length);
    });
    return { times: times, offsets: offsets, pitches: pitches };
  }

  /** The step sounding at `ms`: -1 before the first note. */
  function stepAt(times, ms) {
    let low = 0;
    let high = times.length - 1;
    let found = -1;
    while (low <= high) {
      let mid = (low + high) >> 1;
      if (times[mid] <= ms) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found;
  }

  /** The pitches sounding in step `step`, lowest first; none for -1. */
  function pitchesOf(steps, step) {
    if (step < 0) return [];
    let from = steps.offsets[step] || 0;
    let to = steps.offsets[step + 1];
    return steps.pitches.slice(from, to === undefined ? from : to);
  }

  let chordCache = {};

  function isBetter(a, b) {
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return a[i] < b[i];
    }
    return false;
  }

  function findChord(classes, bass) {
    let key = classes.join(',') + '/' + bass;
    if (Object.prototype.hasOwnProperty.call(chordCache, key)) return chordCache[key];
    let best = null;
    classes.forEach(function (root) {
      CHORD_TEMPLATES.forEach(function (template) {
        let tones = template.tones.map(function (interval) {
          return (root + interval) % 12;
        });
        // Every note sounding must be in the chord…
        let fits = classes.every(function (pc) {
          return tones.indexOf(pc) >= 0;
        });
        if (!fits) return;
        // …and the chord may leave out only its fifth.
        let missing = template.tones.filter(function (interval) {
          return classes.indexOf((root + interval) % 12) < 0;
        });
        let allowed = missing.every(function (interval) {
          return template.optional.indexOf(interval) >= 0;
        });
        if (!allowed) return;
        let score = [root === bass ? 0 : 1, missing.length, template.tones.length, template.rank];
        if (best === null || isBetter(score, best.score)) {
          best = { score: score, root: root, suffix: template.suffix, tones: tones };
        }
      });
    });
    let found =
      best === null
        ? null
        : { root: best.root, suffix: best.suffix, bass: bass, tones: best.tones };
    chordCache[key] = found;
    return found;
  }

  /**
   * The chord these pitches make ("C", "Am7", "G/B"), or null (`chordName.ts`'s `nameChord`). With
   * `power` false three different notes are needed: a fifth heard mid-arpeggio is not a chord.
   */
  function nameChord(midis, power) {
    let allowPower = power !== false;
    if (midis.length < 2) return null;
    let classes = [];
    midis.forEach(function (midi) {
      let pc = pitchClassOf(midi);
      if (classes.indexOf(pc) < 0) classes.push(pc);
    });
    classes.sort(function (a, b) {
      return a - b;
    });
    if (classes.length < (allowPower ? 2 : 3)) return null;
    let bass = pitchClassOf(Math.min.apply(null, midis));
    let found = findChord(classes, bass);
    if (found === null) return null;
    if (classes.length === 2 && found.suffix !== '5') return null;
    let slash = found.bass === found.root ? '' : '/' + NOTE_NAMES[found.bass];
    let tones = found.tones.slice();
    if (tones.indexOf(found.bass) < 0) tones.push(found.bass);
    return { name: NOTE_NAMES[found.root] + found.suffix + slash, tones: tones };
  }

  /** The chord to show from `fromMs` to `toMs`, given the one shown before (`followChord`). */
  function followChord(previous, sounding, recent, fromMs, toMs) {
    // Gone back in time, a seek: nothing before still counts.
    let before = previous !== null && fromMs >= previous.lastMs ? previous : null;
    if (sounding.length === 0) {
      // A breath between notes keeps the chord; a rest does not.
      return before !== null && toMs - before.lastMs <= GAP_HOLD_MS ? before : null;
    }
    let named = nameChord(sounding) || nameChord(sounding.concat(recent), false);
    if (named !== null) return { chord: named, lastMs: toMs, heardMs: toMs };
    let stillIt =
      before !== null &&
      fromMs - before.heardMs <= HOLD_MS &&
      sounding.every(function (midi) {
        return before.chord.tones.indexOf(pitchClassOf(midi)) >= 0;
      });
    if (stillIt) return { chord: before.chord, lastMs: toMs, heardMs: before.heardMs };
    return null;
  }

  /**
   * The chord to show in every step of a part (`chordsOfSteps`), worked out once, in order, so a step
   * reached by a seek reads as it would have played into. `notes` are sorted by start.
   */
  function chordsOfSteps(steps, notes) {
    let names = [];
    let held = null;
    let sounding = [];
    let recent = [];
    let next = 0;
    let midiOf = function (note) {
      return note.midi;
    };
    for (let step = 0; step < steps.times.length; step += 1) {
      let fromMs = steps.times[step];
      let toMs = step + 1 < steps.times.length ? steps.times[step + 1] : fromMs;
      sounding = sounding.filter(function (note) {
        return note.end > fromMs;
      });
      recent = recent.filter(function (note) {
        return note.start > fromMs - RECENT_MS;
      });
      while (next < notes.length && notes[next].start <= fromMs) {
        let note = notes[next];
        if (note.end > fromMs) sounding.push(note);
        if (note.start > fromMs - RECENT_MS) recent.push(note);
        next += 1;
      }
      held = followChord(held, sounding.map(midiOf), recent.map(midiOf), fromMs, toMs);
      names.push(held === null ? null : held.chord.name);
    }
    return names;
  }

  /** A part with its steps and the chord named at each, for the "Now playing" panel. */
  function withSteps(list) {
    let steps = buildSteps(list.notes);
    list.steps = steps;
    list.chordNames = chordsOfSteps(steps, list.notes);
    return list;
  }

  /** What a part plays at `ms`: its pitches, lowest first, and the chord they make (or null). */
  function playingAt(list, ms) {
    if (!list || !list.steps) return { pitches: [], chord: null };
    let step = stepAt(list.steps.times, ms);
    return {
      pitches: pitchesOf(list.steps, step),
      chord: step >= 0 ? list.chordNames[step] || null : null,
    };
  }

  // --- Speed ---------------------------------------------------------------------------------------

  /** One step slower (`direction` -1) or faster (1), kept between half and one and a half. */
  function stepRate(rate, direction) {
    let current = isNumber(rate) ? rate : 1;
    let steps = Math.round(current / RATE_STEP) + (direction > 0 ? 1 : direction < 0 ? -1 : 0);
    let next = Math.round(steps * RATE_STEP * 100) / 100;
    return Math.min(RATE_MAX, Math.max(RATE_MIN, next));
  }

  /** "75%". */
  function formatRate(rate) {
    return Math.round((isNumber(rate) ? rate : 1) * 100) + '%';
  }

  /** The chord sounding at `ms` and the one after it, and how far through to the change. */
  function chordNow(chords, ms) {
    let low = 0;
    let high = chords.length - 1;
    let at = -1;
    while (low <= high) {
      let mid = (low + high) >> 1;
      if (chords[mid].start <= ms) {
        at = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    let now = at >= 0 && ms < chords[at].end ? chords[at] : null;
    let next = chords[at + 1] || null;
    let progress = 0;
    if (next !== null) {
      let from = at >= 0 ? chords[at].start : 0;
      progress =
        next.start > from ? Math.max(0, Math.min(1, (ms - from) / (next.start - from))) : 0;
    }
    return { now: now, next: next, progress: progress };
  }

  function percentile(sorted, fraction) {
    let at = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * fraction)));
    return sorted[at];
  }

  /**
   * The whole octaves, C to B, that show these pitches best on a keyboard `width` wide: the app's
   * `fitRange`. `minOctaves` and `minWhiteKey` default to the app's.
   */
  function fitRange(pitches, width, minOctaves, minWhiteKey) {
    let fewest = minOctaves || MIN_OCTAVES;
    let narrowest = minWhiteKey || MIN_WHITE_KEY;
    let maxOctaves = Math.max(fewest, Math.floor(width / (narrowest * 7)));
    if (pitches.length === 0) {
      return { low: 60 - 12 * Math.floor((fewest - 1) / 2), high: 59 + 12 * fewest };
    }
    let sorted = pitches.slice().sort(function (a, b) {
      return a - b;
    });
    let lowNote = percentile(sorted, 0.02);
    let highNote = percentile(sorted, 0.98);
    let middle = percentile(sorted, 0.5);
    let lowOctave = Math.floor(lowNote / 12);
    let highOctave = Math.floor(highNote / 12);
    while (highOctave - lowOctave + 1 < fewest) {
      if (middle - lowOctave * 12 < highOctave * 12 + 12 - middle) lowOctave -= 1;
      else highOctave += 1;
    }
    while (highOctave - lowOctave + 1 > maxOctaves) {
      let below = middle - lowOctave * 12;
      let above = highOctave * 12 + 12 - middle;
      if (below > above) lowOctave += 1;
      else highOctave -= 1;
    }
    return { low: lowOctave * 12, high: highOctave * 12 + 11 };
  }

  /** Where each key is on a keyboard `width` wide: whites first, then the blacks over them. */
  function keyboardLayout(range, width) {
    let whites = 0;
    for (let midi = range.low; midi <= range.high; midi += 1) if (!isBlackKey(midi)) whites += 1;
    let whiteWidth = whites === 0 ? 0 : width / whites;
    let blackWidth = whiteWidth * BLACK_KEY_RATIO;
    let white = [];
    let black = [];
    let index = 0;
    for (let midi = range.low; midi <= range.high; midi += 1) {
      if (isBlackKey(midi)) {
        black.push({
          midi: midi,
          black: true,
          x: index * whiteWidth - blackWidth / 2,
          width: blackWidth,
        });
      } else {
        white.push({ midi: midi, black: false, x: index * whiteWidth, width: whiteWidth });
        index += 1;
      }
    }
    let keys = white.concat(black);
    let byMidi = {};
    keys.forEach(function (key) {
      byMidi[key.midi] = key;
    });
    return { range: range, whiteWidth: whiteWidth, keys: keys, byMidi: byMidi };
  }

  /** A note outside the keys is drawn against the nearer end, so it is not lost. */
  function clampToRange(midi, range) {
    return Math.min(range.high, Math.max(range.low, midi));
  }

  /**
   * One check of the stems against the first: each one's strikes so far, and which to put back in
   * step now. A stem off by more than {@link DRIFT_TOLERANCE_S} twice running is re-seeked; one
   * check off is a reading taken mid-update, and left alone.
   */
  function driftCheck(strikes, gaps) {
    let next = [];
    let reseek = [];
    gaps.forEach(function (gap, index) {
      let count = Math.abs(gap) > DRIFT_TOLERANCE_S ? (strikes[index] || 0) + 1 : 0;
      if (count >= DRIFT_STRIKES) {
        reseek.push(index);
        count = 0;
      }
      next.push(count);
    });
    return { strikes: next, reseek: reseek };
  }

  /**
   * The rows a song has: its instruments in the page's order, then Chords when there is a piano
   * part to play them with. (Chords without one still show, in the strip above the piano.)
   */
  function partsOf(stems, lead) {
    let rows = STEMS.filter(function (stem) {
      return stems.indexOf(stem) >= 0;
    });
    if (lead && lead.parts.chords) rows.push('chords');
    return rows;
  }

  /**
   * How a song starts: every instrument heard; the chords' own piano not (the band already plays
   * them), but shown — the piano playing the chords is the first thing seen. Without chords, the
   * piano's own notes are shown, else the first instrument that has notes.
   */
  function defaultSwitches(stems, lead) {
    let heard = {};
    let shown = {};
    partsOf(stems, lead).forEach(function (part) {
      heard[part] = part !== 'chords';
      shown[part] = false;
    });
    if (!lead) return { heard: heard, shown: shown };
    if (lead.parts.chords) shown.chords = true;
    else if (lead.parts.piano && stems.indexOf('piano') >= 0) shown.piano = true;
    else {
      let first = PITCHED.filter(function (stem) {
        return stems.indexOf(stem) >= 0 && lead.parts[stem];
      })[0];
      if (first) shown[first] = true;
    }
    return { heard: heard, shown: shown };
  }

  /** "1:05", "12:30", "1:02:05". */
  function formatTime(seconds) {
    let total = isNumber(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    let h = Math.floor(total / 3600);
    let m = Math.floor((total % 3600) / 60);
    let s = total % 60;
    let mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }

  /** "12 days left", "1 day left", "Last day". */
  function daysLeft(expiresAt, now) {
    let ms = Date.parse(expiresAt) - now;
    if (!(ms > 0)) return '';
    let days = Math.floor(ms / 86400000);
    if (days < 1) return 'Last day';
    return days === 1 ? '1 day left' : days + ' days left';
  }

  /** A shared song's files, in the page's order: only paths in the song's own folder. */
  function stemFiles(row) {
    let files = [];
    (Array.isArray(row.stems) ? row.stems : []).forEach(function (entry) {
      if (!entry || STEMS.indexOf(entry.stem) < 0 || typeof entry.path !== 'string') return;
      let match = /^([0-9a-f-]{36})\/([a-z]+)\.(m4a|mp3)$/.exec(entry.path);
      if (match === null || match[1] !== row.id || match[2] !== entry.stem) return;
      if (
        files.some(function (file) {
          return file.stem === entry.stem;
        })
      )
        return;
      files.push({ stem: entry.stem, path: entry.path, bytes: entry.bytes > 0 ? entry.bytes : 0 });
    });
    return files.sort(function (a, b) {
      return STEMS.indexOf(a.stem) - STEMS.indexOf(b.stem);
    });
  }

  /** The songs the tab lists: ready, live, newest upload first. */
  function songRows(rows, now) {
    let out = [];
    (rows || []).forEach(function (row) {
      if (!row || row.status !== 'ready' || !UUID.test(row.id || '')) return;
      if (!(Date.parse(row.expires_at) > now)) return;
      let files = stemFiles(row);
      if (files.length === 0) return;
      let lead =
        row.lead && typeof row.lead === 'object' && !Array.isArray(row.lead) ? row.lead : null;
      out.push({
        id: row.id,
        title: row.title || 'Untitled',
        artist: row.artist || null,
        from: row.uploader_name || null,
        durationSec: row.duration_sec > 0 ? row.duration_sec : null,
        stems: files.map(function (file) {
          return file.stem;
        }),
        bytes: row.total_bytes > 0 ? row.total_bytes : 0,
        left: daysLeft(row.expires_at, now),
        uploadedAt: row.uploaded_at || '',
        pianoView:
          lead !== null && (lead.has_chords === true || (lead.note_stems || []).length > 0),
      });
    });
    return out.sort(function (a, b) {
      if (a.uploadedAt !== b.uploadedAt) return a.uploadedAt < b.uploadedAt ? 1 : -1;
      return a.title < b.title ? -1 : 1;
    });
  }

  /**
   * Whether this person may open shared instruments, from `my_access()`: an admin, or ticked for
   * both the Downloader and Extraction — the server's `can_use_extraction()`, which decides anyway.
   */
  function canUseInstruments(access) {
    if (!access || access.on_list !== true || access.blocked === true) return false;
    return access.admin === true || (access.downloader === true && access.extraction === true);
  }

  /** What to say when a song could not be opened. */
  function instrumentsError(error) {
    let text = String((error && error.message) || '');
    let code = error && error.code;
    if (text === 'download-limit') {
      return 'This month’s download limit has been reached. It starts again on the 1st.';
    }
    if (text === 'not-found' || code === 'P0002') return 'This song is no longer shared.';
    if (text === 'not-allowed' || code === '42501') {
      return 'Your email can no longer open shared instruments. Ask the admin.';
    }
    return 'The song could not be loaded. Check your connection and try again.';
  }

  /**
   * The page's place from its address: `#instruments`, `#instruments/<id>` (a song id that is not one
   * is the list), else the playlists.
   */
  function parseRoute(hash) {
    let match = /^#instruments(?:\/(.*))?$/.exec(String(hash || ''));
    if (match === null) return { tab: 'playlists', id: null };
    return { tab: 'instruments', id: match[1] && UUID.test(match[1]) ? match[1] : null };
  }

  /**
   * What a key does in the player: play or pause, back or ahead five seconds, slower or faster, a
   * semitone down or up, the words, a row's switch.
   */
  function shortcut(key) {
    if (key === ' ' || key === 'Spacebar' || key === 'k') return { action: 'toggle' };
    if (key === 'ArrowLeft') return { action: 'seek', by: -5 };
    if (key === 'ArrowRight') return { action: 'seek', by: 5 };
    if (key === '-' || key === '_') return { action: 'rate', by: -1 };
    if (key === '=' || key === '+') return { action: 'rate', by: 1 };
    if (key === '[' || key === '{') return { action: 'transpose', by: -1 };
    if (key === ']' || key === '}') return { action: 'transpose', by: 1 };
    if (key === 'l' || key === 'L') return { action: 'lyrics' };
    if (/^[1-7]$/.test(key)) return { action: 'switch', row: Number(key) - 1 };
    return null;
  }

  let core = {
    STEMS: STEMS,
    PITCHED: PITCHED,
    PARTS: PARTS,
    LABELS: LABELS,
    VISIBLE_MS: VISIBLE_MS,
    DRIFT_TOLERANCE_S: DRIFT_TOLERANCE_S,
    LOWEST: LOWEST,
    HIGHEST: HIGHEST,
    RATE_MIN: RATE_MIN,
    RATE_MAX: RATE_MAX,
    isBlackKey: isBlackKey,
    pitchClassOf: pitchClassOf,
    noteName: noteName,
    buildSteps: buildSteps,
    stepAt: stepAt,
    pitchesOf: pitchesOf,
    nameChord: nameChord,
    followChord: followChord,
    chordsOfSteps: chordsOfSteps,
    playingAt: playingAt,
    stepRate: stepRate,
    formatRate: formatRate,
    readLead: readLead,
    readLyrics: readLyrics,
    chordChart: chordChart,
    keyName: keyName,
    readSpelling: readSpelling,
    hasSpelling: hasSpelling,
    spellingPairs: spellingPairs,
    respellChord: respellChord,
    TRANSPOSE_MAX: TRANSPOSE_MAX,
    clampTranspose: clampTranspose,
    transposeLabel: transposeLabel,
    transposeWords: transposeWords,
    keyPrefersFlats: keyPrefersFlats,
    keyFromOffset: keyFromOffset,
    transposeChord: transposeChord,
    chordIn: chordIn,
    notesChordIn: notesChordIn,
    keyIn: keyIn,
    lineWords: lineWords,
    lineIndexAt: lineIndexAt,
    LINE_LINGER_MS: LINE_LINGER_MS,
    noteList: noteList,
    notesBetween: notesBetween,
    soundingAt: soundingAt,
    chordNow: chordNow,
    fitRange: fitRange,
    keyboardLayout: keyboardLayout,
    clampToRange: clampToRange,
    driftCheck: driftCheck,
    partsOf: partsOf,
    defaultSwitches: defaultSwitches,
    formatTime: formatTime,
    daysLeft: daysLeft,
    stemFiles: stemFiles,
    songRows: songRows,
    canUseInstruments: canUseInstruments,
    instrumentsError: instrumentsError,
    parseRoute: parseRoute,
    shortcut: shortcut,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = core;
    return;
  }
  root.ChorderoInstrumentsCore = core;
})(this);
