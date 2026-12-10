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
 * ported, and a test keeps the two the same.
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

  /** How far ahead the falling notes show. */
  let VISIBLE_MS = 3000;
  /** A stem this far from the first, two checks running, is put back in step. */
  let DRIFT_TOLERANCE_S = 0.035;
  let DRIFT_STRIKES = 2;

  // The app's keyboard (`keyboardGeometry.ts`): the same numbers, so a range fits the same way.
  let MIN_OCTAVES = 2;
  let MIN_WHITE_KEY = 16;
  let BLACK_KEY_RATIO = 0.62;
  let LOWEST = 21;
  let HIGHEST = 108;

  let LIMITS = { chords: 20000, notes: 200000, nameLength: 24 };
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
      if (list.length > 0) parts[stem] = noteList(list);
    });
    let piano = readNotes(raw.chordPiano, true);
    if (piano.length > 0) parts.chords = noteList(piano);

    let durationMs = isNumber(raw.durationMs) && raw.durationMs > 0 ? raw.durationMs : 0;
    let key = typeof raw.key === 'string' && raw.key.trim() !== '' ? raw.key.trim() : null;
    let bpm = isNumber(raw.bpm) && raw.bpm > 0 ? Math.round(raw.bpm) : null;
    return { durationMs: durationMs, key: key, bpm: bpm, chords: chords, parts: parts };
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

  /** What a key does in the player: play or pause, back or ahead five seconds, a row's switch. */
  function shortcut(key) {
    if (key === ' ' || key === 'Spacebar' || key === 'k') return { action: 'toggle' };
    if (key === 'ArrowLeft') return { action: 'seek', by: -5 };
    if (key === 'ArrowRight') return { action: 'seek', by: 5 };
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
    isBlackKey: isBlackKey,
    readLead: readLead,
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
