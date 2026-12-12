/*
 * The Instruments tab: songs people separated into instruments in the Chordero app, and a player
 * for one of them — each instrument switched on and off, and a piano that plays the song's chords.
 *
 *   ← Songs   Way Maker — Sinach · From Jomar · Key G · 72 bpm · 12 days left
 *   ┌──── G ──── next D/F# ──────────┐  ┌ Lyrics  [Chord spelling] ✕ ┐
 *   │  D      B     the notes to     │  │ INTRO                       │
 *   │  ▮  F#  ▮     come, each named │  │ | G |                       │
 *   │ ███ a 3D piano ··· C3 ··· C4 ██ │  │ G           D/F#            │
 *   └────────────────────────────────┘  │▌Morning light upon the hill │
 *   ┌ Now playing ─────────────── ✕ ┐  │ Em              C           │
 *   │ ● Guitar  D  │ ● Vocals  A4   │  │ Every breath a quiet song   │
 *   └────────────────────────────────┘  │                             │
 *   [⏪][▶][⏩] 1:12 / 4:35  Key A [−] +2 [+]  Speed [−] 100% [+] │ as tall as the player │
 *   ● Vocals [on] 🎹 ▤  🔊 ────●── 80%           │                             │
 *   [All instruments on] [Lyrics]                 └─────────────────────────────┘
 *
 * Each row has three buttons — **heard** (the big switch), **shown on the piano** (🎹) and **in Now
 * playing** (▤) — and a volume under them, kept while it is switched off. A song opens with every
 * instrument heard at 100% and the chords shown, so the first thing seen is the piano playing the
 * chords; the chords' own piano is not heard until it is switched on, since the band plays them.
 * Speed keeps the pitch; every song starts at 100%.
 *
 * **Transpose** moves the song by semitones, six each way as in the app's player: the sound itself
 * (the pitched instruments and the chords' piano; never the drums), and with it everything drawn
 * from it — the key, the chords in the lyrics, the strip and Now playing, the falling notes and the
 * keys lit. The chords are spelled for the key they land in, then as chosen (the app's rule). Every
 * song starts in its own key. A browser that cannot move the sound has no transpose.
 *
 * **The piano** shows the notes to come falling onto their keys, each with its name, so the next key
 * is read before it comes; every C is named (C3, C4). They fall with reduce motion on too — they are
 * the song itself — and only the glow and smooth scrolling are left out then. Its keys can be played
 * too, with a mouse or with fingers: a key sounds while it is held, lit in the accent colour, and a
 * finger slid along the keys plays each one it crosses. **A keyboard plugged in** (USB MIDI, in a
 * browser with Web MIDI) plays it as well, sustain pedal and all: "Connect a keyboard" under the
 * rows asks the browser once, and later songs connect by themselves. Its keys light the same way,
 * and the piano shows five octaves then, room for both hands. The sound is a recorded grand piano
 * (credited under the rows, as its licence asks). **Now playing**, under the piano, has a card for
 * each instrument chosen with ▤: the chord its notes make and the keys pressed.
 *
 * **On the right, as tall as the player**, the lyrics with the chords over them; a song sent without
 * words shows its chords as a chart there instead. Open from the start; Lyrics, L or its ✕ show and
 * hide it. It follows the song as the app's Chords + Lyrics does: a line tapped plays from it, and a
 * scroll by hand holds the following for a few seconds. On a narrow screen it comes under the
 * transport.
 *
 * **Chord spelling** (in that column) writes each black key's chords as this person reads them —
 * C# or Db, and so on — everywhere on the page: the lyrics, the chord strip, Now playing and the
 * falling notes. It is the app's own rule (`spelling.ts`), kept in this browser for every song.
 *
 * Who may open a song is the server's to say, as everywhere on this page: the list is the rows
 * `shared_extractions` lets this person read, and opening one asks `request_shared_download` first,
 * which counts it against the month's downloads (once a month per song) and opens its files.
 */
(function (root) {
  'use strict';

  let core = root.ChorderoInstrumentsCore;
  let audio = root.ChorderoStemAudio;
  let pianoKit = root.ChorderoPiano;
  let midiKit = root.ChorderoMidi;
  let BUCKET = 'shared-stems';
  let LINK_SECONDS = 3600;
  let LIST_LIMIT = 200;
  let COLUMNS =
    'id, title, artist, uploader_name, duration_sec, stems, total_bytes, status, expires_at, uploaded_at';
  let LEAD_EMBED = ', lead:shared_extraction_leads(note_stems, has_chords)';
  /** After a scroll by hand, the words stop following the song this long (the app's `FOLLOW_PAUSE_MS`). */
  let FOLLOW_PAUSE_MS = 4000;
  let NO_LYRICS = { sections: [], lines: [] };

  let ICONS = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
    pause:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.5 7 7.5 12l5 5V7zm6 0-5 5 5 5V7z"/></svg>',
    ahead:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.5 7l5 5-5 5V7zm-6 0 5 5-5 5V7z"/></svg>',
    keys: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3zM7.5 5v8M12 5v8M16.5 5v8M5.25 13v6M9.75 13v6M14.25 13v6M18.75 13v6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
    panel:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3zM14.5 5v14M16.75 8.5h2.5M16.75 12h2.5M16.75 15.5h2.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
    volume:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };

  /** Chord spelling is kept in this browser, for every song. */
  let SPELLING_KEY = 'chordero.praise.spelling';

  function loadSpelling() {
    try {
      return core.readSpelling(JSON.parse(root.localStorage.getItem(SPELLING_KEY) || '{}'));
    } catch (_error) {
      return {};
    }
  }

  function saveSpelling(spelling) {
    try {
      root.localStorage.setItem(SPELLING_KEY, JSON.stringify(spelling));
    } catch (_error) {
      // A browser that keeps nothing still uses the choice until the page closes.
    }
  }

  /** Whether a keyboard was last connected here: then the next song connects it by itself. */
  let KEYBOARD_KEY = 'chordero.praise.keyboard';

  function keyboardWanted() {
    try {
      return root.localStorage.getItem(KEYBOARD_KEY) === 'on';
    } catch (_error) {
      return false;
    }
  }

  function saveKeyboardWanted(on) {
    try {
      root.localStorage.setItem(KEYBOARD_KEY, on ? 'on' : 'off');
    } catch (_error) {
      // Kept for this song only.
    }
  }

  function icon(name) {
    let span = document.createElement('span');
    span.className = 'icon';
    span.innerHTML = ICONS[name];
    return span;
  }

  function reducedMotion() {
    return Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /** The page's colours, as the canvas needs them: read from the stylesheet, light or dark. */
  function palette() {
    let style = getComputedStyle(document.documentElement);
    let read = function (name, fallback) {
      return style.getPropertyValue(name).trim() || fallback;
    };
    let colours = {};
    let notes = {};
    core.PARTS.forEach(function (part) {
      colours[part] = read('--part-' + part, '#c26a12');
      // Bright enough to read on the dark roll, in either theme.
      notes[part] = read('--note-' + part, colours[part]);
    });
    return {
      parts: colours,
      notes: notes,
      roll: read('--roll-bg', '#1f1c17'),
      line: read('--roll-line', '#3a342c'),
      body: read('--piano-body', '#17120e'),
      felt: read('--felt', '#6b1d22'),
      // A key pressed by hand, on the page or on a keyboard plugged in.
      touch: read('--accent', '#c26a12'),
    };
  }

  // --- the list --------------------------------------------------------------------------------

  function listRows(client) {
    function query(columns) {
      return client
        .from('shared_extractions')
        .select(columns)
        .eq('status', 'ready')
        .order('uploaded_at', { ascending: false })
        .limit(LIST_LIMIT);
    }
    return query(COLUMNS + LEAD_EMBED).then(function (answer) {
      // Before the notes-and-chords migration there is nothing to join: list without it.
      return answer.error ? query(COLUMNS) : answer;
    });
  }

  function showList(container, tools) {
    let el = tools.el;
    let alive = true;
    let intro = el('div', { class: 'card intro' }, [
      el('h2', { text: 'Instruments' }),
      el('p', {
        class: 'facts',
        text: 'Songs separated into instruments in the Chordero app. Open one to play it with each instrument on or off, and a piano playing its chords.',
      }),
    ]);
    container.replaceChildren(intro, el('p', { class: 'note', text: 'Loading the songs…' }));
    listRows(tools.client).then(function (answer) {
      if (!alive) return;
      if (answer.error) {
        container.replaceChildren(
          intro,
          el('p', {
            class: 'note',
            text: 'The songs could not be loaded. Reload the page to try again.',
          }),
        );
        return;
      }
      let songs = core.songRows(answer.data, Date.now());
      if (songs.length === 0) {
        container.replaceChildren(
          intro,
          el('p', {
            class: 'note',
            text: 'Nothing is shared right now. When someone uploads a song’s instruments in the Chordero app, it appears here.',
          }),
        );
        return;
      }
      container.replaceChildren(intro, el('ul', { class: 'songs' }, songs.map(songCard)));
    });

    function songCard(song) {
      let facts = [
        song.artist,
        song.from ? 'From ' + song.from : null,
        song.durationSec ? core.formatTime(song.durationSec) : null,
        song.left,
      ]
        .filter(Boolean)
        .join(' · ');
      let chips = song.stems.map(function (stem) {
        return el('span', { class: 'chip', 'data-part': stem, text: core.LABELS[stem] });
      });
      if (song.pianoView) chips.push(el('span', { class: 'chip badge', text: 'Piano view' }));
      return el('li', {}, [
        el('a', { class: 'card song', href: '#instruments/' + song.id }, [
          el('span', { class: 'song-title', text: song.title }),
          el('span', { class: 'facts', text: facts }),
          el('span', { class: 'chips' }, chips),
        ]),
      ]);
    }

    return function () {
      alive = false;
    };
  }

  // --- one song ---------------------------------------------------------------------------------

  function showSong(container, tools, id) {
    let el = tools.el;
    let client = tools.client;
    let alive = true;
    let fetching = typeof AbortController === 'function' ? new AbortController() : null;
    let urls = [];
    let player = null;
    let teardown = [];

    let back = el('a', { class: 'back', href: '#instruments', text: '← Songs' });
    let title = el('h2', { class: 'song-name', text: 'Loading…' });
    let facts = el('p', { class: 'facts' });
    let body = el('div', { class: 'player-body' }, [
      el('p', { class: 'note', text: 'Opening the song…' }),
    ]);
    container.replaceChildren(back, el('div', { class: 'song-head' }, [title, facts]), body);

    function fail(text) {
      if (!alive) return;
      body.replaceChildren(
        el('p', { class: 'message', role: 'status', text: text }),
        el('a', { class: 'quiet button', href: '#instruments', text: 'Back to the songs' }),
      );
    }

    client
      .from('shared_extractions')
      .select(COLUMNS)
      .eq('id', id)
      .maybeSingle()
      .then(function (answer) {
        if (!alive) return null;
        if (answer.error || !answer.data) {
          fail('This song is no longer shared.');
          return null;
        }
        let row = answer.data;
        let files = core.stemFiles(row);
        title.textContent = row.title || 'Untitled';
        facts.textContent = [row.artist, row.uploader_name ? 'From ' + row.uploader_name : null]
          .filter(Boolean)
          .join(' · ');
        if (files.length === 0) {
          fail('This song has no instruments to play.');
          return null;
        }
        return client.rpc('request_shared_download', { p_id: id }).then(function (ticket) {
          if (ticket.error) throw ticket.error;
          return Promise.all([
            client.storage.from(BUCKET).createSignedUrls(
              files.map(function (file) {
                return file.path;
              }),
              LINK_SECONDS,
            ),
            client
              .from('shared_extraction_leads')
              .select('lead')
              .eq('shared_id', id)
              .maybeSingle()
              .then(
                function (lead) {
                  return lead.error || !lead.data ? null : core.readLead(lead.data.lead);
                },
                function () {
                  return null;
                },
              ),
          ]).then(function (both) {
            if (both[0].error) throw both[0].error;
            let links = {};
            (both[0].data || []).forEach(function (entry) {
              if (entry && entry.signedUrl) links[entry.path] = entry.signedUrl;
            });
            return download(row, files, links, both[1]);
          });
        });
      })
      .catch(function (error) {
        if (!alive) return;
        console.warn('[instruments] the song could not be opened', error);
        fail(core.instrumentsError(error));
      });

    /** Every stem, whole, with a bar each: then the player. */
    function download(row, files, links, lead) {
      if (!alive) return;
      let bars = {};
      body.replaceChildren(
        el('p', { class: 'note', text: 'Downloading the instruments…' }),
        el(
          'ul',
          { class: 'loading' },
          files.map(function (file) {
            let bar = el('progress', { max: '100', value: '0' });
            let size = el('span', { class: 'facts' });
            bars[file.stem] = { bar: bar, size: size };
            return el('li', { 'data-part': file.stem }, [
              el('span', { class: 'dot' }),
              el('span', { text: core.LABELS[file.stem] }),
              bar,
              size,
            ]);
          }),
        ),
      );
      return Promise.all(
        files.map(function (file) {
          let url = links[file.path];
          if (!url) return Promise.reject(new Error('no-link'));
          return audio
            .fetchBlob(
              url,
              function (received, total) {
                let whole = total || file.bytes || received;
                bars[file.stem].bar.value = whole > 0 ? Math.round((received / whole) * 100) : 0;
                bars[file.stem].size.textContent =
                  (received / 1048576).toFixed(1) + ' / ' + (whole / 1048576).toFixed(1) + ' MB';
              },
              fetching ? fetching.signal : undefined,
            )
            .then(function (blob) {
              let objectUrl = URL.createObjectURL(blob);
              urls.push(objectUrl);
              return { name: file.stem, url: objectUrl };
            });
        }),
      ).then(function (parts) {
        if (!alive) return;
        player = audio.createStemPlayer();
        return player.load(parts).then(function () {
          if (alive) build(row, parts, lead);
        });
      });
    }

    function build(row, loaded, lead) {
      let stems = loaded.map(function (part) {
        return part.name;
      });
      let rows = core.partsOf(stems, lead);
      let switches = core.defaultSwitches(stems, lead);
      switches.panel = {};
      rows.forEach(function (part) {
        switches.panel[part] = false;
      });
      // The words with the chords over them; a song sent without words shows its chords as a chart.
      let words = Boolean(lead && lead.lyrics.lines.length > 0);
      let lyrics = words ? lead.lyrics : lead ? core.chordChart(lead.chords) : NO_LYRICS;
      let hasLyrics = lyrics.lines.length > 0;
      let paneTitle = words ? 'Lyrics' : 'Chords';
      // Open from the start: the words and chords are what the team reads.
      switches.lyrics = hasLyrics;
      let spelling = loadSpelling();
      // Semitones from the song's own key; every song opens in it, as in the app.
      let transpose = 0;
      let canTranspose = player.canTranspose();
      let songKey = lead && lead.key ? lead.key : null;
      let colours = palette();
      let motion = !reducedMotion();

      let baseFacts = facts.textContent;
      let left = core.daysLeft(row.expires_at, Date.now());
      function paintFacts() {
        let extra = [];
        if (songKey) {
          extra.push(
            'Key ' +
              core.keyIn(songKey, transpose, spelling) +
              (transpose === 0
                ? ''
                : ' (' +
                  core.transposeLabel(transpose) +
                  ' from ' +
                  core.keyIn(songKey, 0, spelling) +
                  ')'),
          );
        }
        if (lead && lead.bpm) extra.push(lead.bpm + ' bpm');
        if (left) extra.push(left);
        facts.textContent = [baseFacts].concat(extra).filter(Boolean).join(' · ');
      }
      paintFacts();

      /** One of the song's chords as shown: in the key chosen, spelled as chosen. */
      function songChord(name) {
        return core.chordIn(name, transpose, songKey, spelling);
      }

      if (lead && lead.parts.chords) player.setPianoNotes(lead.parts.chords.notes);
      rows.forEach(function (part) {
        if (part === 'chords') player.setPianoHeard(switches.heard.chords);
        else player.setHeard(part, switches.heard[part]);
      });

      // The chord strip.
      let chordNow = el('span', { class: 'chord-now', text: '' });
      let chordNext = el('span', { class: 'chord-next', text: '' });
      let chordFill = el('span', { class: 'chord-fill' });
      let strip =
        lead && lead.chords.length > 0
          ? el('div', { class: 'chord-strip' }, [
              chordNow,
              el('span', { class: 'chord-after' }, [
                chordNext,
                el('span', { class: 'chord-bar' }, [chordFill]),
              ]),
            ])
          : null;

      // The piano.
      let canvas = el('canvas', { class: 'piano', role: 'img' });
      let empty = el('p', { class: 'stage-empty' });
      let stage = el('div', { class: 'stage' }, [canvas, empty]);
      let pen = canvas.getContext('2d');
      let keyboard = pianoKit.createKeyboard();

      // Now playing: what each chosen instrument is pressing now, under the piano.
      let cardList = el('div', { class: 'now-cards' });
      let closePanel = el('button', {
        type: 'button',
        class: 'quiet round now-close',
        'aria-label': 'Close Now playing',
        text: '✕',
      });
      let panel = el(
        'aside',
        { class: 'now-pane', 'aria-label': 'What each instrument is playing' },
        [
          el('div', { class: 'now-box' }, [
            el('div', { class: 'now-head' }, [el('h3', { text: 'Now playing' }), closePanel]),
            cardList,
          ]),
        ],
      );
      panel.hidden = true;
      let cards = [];

      // The words, with the chords over them (as spelled): one button a line, to play from it.
      let lyricList = el('ol', { class: 'lyric-lines' });
      let lyricViews = [];
      let follow = { line: -2, pausedUntil: 0 };
      function buildLyricList() {
        let items = [];
        lyricViews = [];
        follow.line = -2;
        lyrics.sections.forEach(function (section) {
          if (section.heading) {
            items.push(el('li', { class: 'lyric-heading', text: section.heading }));
          }
          section.lines.forEach(function (line) {
            items.push(el('li', {}, [lyricButton(line)]));
          });
        });
        lyricList.replaceChildren.apply(lyricList, items);
      }
      function lyricButton(line) {
        let spelled = {
          pieces: line.pieces.map(function (piece) {
            return {
              text: piece.text,
              chord: piece.chord ? core.chordIn(piece.chord, transpose, songKey, spelling) : null,
            };
          }),
          chords: line.chords,
        };
        let button = el('button', {
          type: 'button',
          class: line.chords ? 'lyric-line chords' : 'lyric-line',
          'aria-label':
            'Play from ' + core.formatTime(line.start / 1000) + ': ' + core.lineWords(spelled),
        });
        spelled.pieces.forEach(function (piece) {
          if (line.chords) {
            button.appendChild(
              el('span', {
                class: piece.chord ? 'bar-chord' : 'bar',
                text: piece.chord || piece.text.trim(),
              }),
            );
          } else if (piece.chord) {
            // The chord over the word it changes on; an empty word still keeps the line.
            button.appendChild(
              el('span', { class: 'piece' }, [
                el('span', { class: 'piece-chord', text: piece.chord }),
                el('span', { class: 'piece-text', text: piece.text || '\u200b' }),
              ]),
            );
          } else {
            button.appendChild(document.createTextNode(piece.text));
          }
        });
        button.addEventListener('click', function () {
          follow.pausedUntil = 0;
          player.seek(line.start / 1000).then(function () {
            paintPlay();
            kick();
          });
        });
        lyricViews.push(button);
        return button;
      }

      // Chord spelling: each black key's chords written the way this person reads them.
      let spellingButton = el('button', {
        type: 'button',
        class: 'quiet spelling-toggle',
        'aria-expanded': 'false',
      });
      let spellingBox = el('div', {
        class: 'spelling',
        role: 'group',
        'aria-label': 'Chord spelling',
      });
      spellingBox.hidden = true;
      spellingButton.addEventListener('click', function () {
        spellingBox.hidden = !spellingBox.hidden;
        spellingButton.setAttribute('aria-expanded', spellingBox.hidden ? 'false' : 'true');
      });
      function paintSpelling() {
        let pairs = core.spellingPairs(spelling);
        let chosen = pairs.filter(function (pair) {
          return pair.chosen !== null;
        }).length;
        spellingButton.textContent =
          chosen > 0 ? 'Chord spelling · ' + chosen + ' set' : 'Chord spelling';
        let rowsOfPairs = pairs.map(function (pair) {
          return el(
            'div',
            { class: 'spell-pair' },
            ['sharp', 'flat'].map(function (side) {
              return el('button', {
                type: 'button',
                class: 'quiet spell',
                text: pair[side],
                'aria-pressed': pair.chosen === side ? 'true' : 'false',
                onclick: function () {
                  chooseSpelling(pair.pitchClass, side);
                },
              });
            }),
          );
        });
        let reset =
          chosen > 0
            ? el('button', {
                type: 'button',
                class: 'quiet spell-reset',
                text: 'As sent',
                onclick: function () {
                  spelling = {};
                  spellingChanged();
                },
              })
            : null;
        spellingBox.replaceChildren.apply(
          spellingBox,
          [
            el('p', {
              class: 'spelling-note',
              text: 'How chords on the black keys are written, here and on the piano. Not chosen: as sent from the app.',
            }),
            el('div', { class: 'spell-pairs' }, rowsOfPairs),
            reset,
          ].filter(Boolean),
        );
      }
      function chooseSpelling(pitchClass, side) {
        let next = Object.assign({}, spelling);
        if (next[pitchClass] === side) delete next[pitchClass];
        else next[pitchClass] = side;
        spelling = core.readSpelling(next);
        spellingChanged();
      }
      function spellingChanged() {
        saveSpelling(spelling);
        paintSpelling();
        buildLyricList();
        paintFacts();
        paintTranspose();
        lastChord = null;
        cards.forEach(function (view) {
          view.last = null;
        });
        kick();
      }

      let closeLyrics = el('button', {
        type: 'button',
        class: 'quiet round now-close',
        'aria-label': 'Close the ' + paneTitle.toLowerCase(),
        text: '✕',
      });
      let lyricsPane = el('aside', { class: 'side-pane lyrics-pane', 'aria-label': paneTitle }, [
        el('div', { class: 'side-box' }, [
          el('div', { class: 'now-head' }, [
            el('h3', { text: paneTitle }),
            el('div', { class: 'head-tools' }, [spellingButton, closeLyrics]),
          ]),
          spellingBox,
          lyricList,
        ]),
      ]);
      lyricsPane.hidden = true;
      buildLyricList();
      paintSpelling();
      ['wheel', 'touchmove'].forEach(function (type) {
        lyricList.addEventListener(
          type,
          function () {
            follow.pausedUntil = Date.now() + FOLLOW_PAUSE_MS;
          },
          { passive: true },
        );
      });

      // The transport.
      let playButton = el('button', { type: 'button', class: 'play', 'aria-label': 'Play' });
      playButton.appendChild(icon('play'));
      let backButton = el('button', {
        type: 'button',
        class: 'quiet round',
        'aria-label': 'Back 10 seconds',
      });
      backButton.appendChild(icon('back'));
      let aheadButton = el('button', {
        type: 'button',
        class: 'quiet round',
        'aria-label': 'Ahead 10 seconds',
      });
      aheadButton.appendChild(icon('ahead'));
      let clock = el('span', {
        class: 'clock',
        text: '0:00 / ' + core.formatTime(player.duration()),
      });
      let seekBar = el('input', {
        type: 'range',
        class: 'seek',
        min: '0',
        max: String(Math.max(1, player.duration())),
        step: '0.1',
        value: '0',
        'aria-label': 'Where in the song',
      });
      let dragging = false;
      let slower = el('button', {
        type: 'button',
        class: 'quiet round',
        'aria-label': 'Slower',
        text: '−',
      });
      let faster = el('button', {
        type: 'button',
        class: 'quiet round',
        'aria-label': 'Faster',
        text: '+',
      });
      let speedValue = el('button', {
        type: 'button',
        class: 'quiet speed-value',
        title: 'Back to normal speed',
      });
      let speed = el('div', { class: 'speed', role: 'group', 'aria-label': 'Speed' }, [
        el('span', { class: 'speed-label', text: 'Speed' }),
        slower,
        speedValue,
        faster,
      ]);
      let lower = el('button', {
        type: 'button',
        class: 'quiet round',
        'aria-label': 'Transpose down a semitone',
        text: '−',
      });
      let higher = el('button', {
        type: 'button',
        class: 'quiet round',
        'aria-label': 'Transpose up a semitone',
        text: '+',
      });
      let transposeValue = el('button', {
        type: 'button',
        class: 'quiet speed-value',
        title: 'Back to the original key',
      });
      let keyLabel = el('span', { class: 'speed-label' });
      let transposer = canTranspose
        ? el('div', { class: 'speed transpose', role: 'group', 'aria-label': 'Transpose' }, [
            keyLabel,
            lower,
            transposeValue,
            higher,
          ])
        : null;

      // The rows.
      let rowViews = rows.map(function (part, index) {
        let hasNotes = Boolean(lead && lead.parts[part]);
        let heard = el('button', {
          type: 'button',
          class: 'switch',
          role: 'switch',
          'aria-label': 'Hear the ' + core.LABELS[part].toLowerCase(),
        });
        let shown = el('button', {
          type: 'button',
          class: 'show quiet round',
          'aria-label': 'Show the ' + core.LABELS[part].toLowerCase() + ' on the piano',
        });
        shown.appendChild(icon('keys'));
        let side = el('button', {
          type: 'button',
          class: 'side quiet round',
          'aria-label': 'Show the ' + core.LABELS[part].toLowerCase() + ' in the side panel',
        });
        side.appendChild(icon('panel'));
        let hint = el('span', { class: 'part-hint' });
        if (part === 'drums') {
          // No notes to show, but the buttons keep their place so the switches line up.
          shown.style.visibility = 'hidden';
          side.style.visibility = 'hidden';
        } else if (!hasNotes) {
          shown.disabled = true;
          side.disabled = true;
          hint.textContent = 'Not prepared';
          shown.setAttribute('title', 'This instrument’s notes were not sent from the app.');
        }
        if (part === 'chords') {
          hint.textContent = 'Played on a piano';
          if (!player.canPlayPiano()) heard.disabled = true;
        }
        heard.addEventListener('click', function () {
          switches.heard[part] = !switches.heard[part];
          if (part === 'chords') player.setPianoHeard(switches.heard.chords);
          else player.setHeard(part, switches.heard[part]);
          paintRows();
        });
        shown.addEventListener('click', function () {
          switches.shown[part] = !switches.shown[part];
          relayout();
          paintRows();
        });
        side.addEventListener('click', function () {
          switches.panel[part] = !switches.panel[part];
          paintCards();
          paintRows();
        });
        // Its volume, kept while it is switched off and back on; every song starts at 100%.
        let volume = el('input', {
          type: 'range',
          class: 'volume',
          min: '0',
          max: '100',
          step: '1',
          value: '100',
          'aria-label': core.LABELS[part] + ' volume',
        });
        let volumeValue = el('span', { class: 'volume-value', text: '100%' });
        if (part === 'chords' && !player.canPlayPiano()) volume.disabled = true;
        volume.addEventListener('input', function () {
          let level = Number(volume.value) / 100;
          volumeValue.textContent = volume.value + '%';
          volume.setAttribute('aria-valuetext', volume.value + ' percent');
          if (part === 'chords') player.setPianoVolume(level);
          else player.setVolume(part, level);
        });
        let volumeIcon = icon('volume');
        volumeIcon.classList.add('volume-icon');
        let item = el('li', { class: 'part', 'data-part': part }, [
          el('span', { class: 'dot' }),
          el('span', { class: 'part-name' }, [el('span', { text: core.LABELS[part] }), hint]),
          el('kbd', { text: String(index + 1), 'aria-hidden': 'true' }),
          heard,
          shown,
          side,
          el('div', { class: 'part-volume' }, [volumeIcon, volume, volumeValue]),
        ]);
        return { part: part, item: item, heard: heard, shown: shown, side: side };
      });

      function paintRows() {
        rowViews.forEach(function (view) {
          let on = Boolean(switches.heard[view.part]);
          view.heard.setAttribute('aria-checked', on ? 'true' : 'false');
          view.heard.textContent = on ? 'On' : 'Off';
          view.item.classList.toggle('muted', !on);
          view.shown.setAttribute('aria-pressed', switches.shown[view.part] ? 'true' : 'false');
          view.side.setAttribute('aria-pressed', switches.panel[view.part] ? 'true' : 'false');
        });
        // A card of an instrument switched off stays, dimmed: its notes still read, unheard.
        cards.forEach(function (view) {
          view.card.classList.toggle('muted', !switches.heard[view.part]);
        });
        kick();
      }

      /** The side panel's cards, one per instrument chosen for it, in the rows' order. */
      function paintCards() {
        cards = rows
          .filter(function (part) {
            return switches.panel[part] && lead && lead.parts[part];
          })
          .map(function (part) {
            let view = {
              part: part,
              chord: el('span', { class: 'now-chord' }),
              next: el('span', { class: 'now-next' }),
              notes: el('p', { class: 'now-notes' }),
              keys: el('canvas', { class: 'mini-keys', 'aria-hidden': 'true' }),
              last: null,
            };
            view.card = el('section', { class: 'now-card', 'data-part': part }, [
              el('div', { class: 'now-top' }, [
                el('h4', {}, [
                  el('span', { class: 'dot' }),
                  el('span', { text: core.LABELS[part] }),
                  view.next,
                ]),
                view.chord,
              ]),
              view.notes,
              view.keys,
            ]);
            return view;
          });
        cardList.replaceChildren.apply(
          cardList,
          cards.map(function (view) {
            return view.card;
          }),
        );
        let open = cards.length > 0;
        panel.hidden = !open;
        // The page is taller or shorter now.
        relayout();
      }

      /** The words' column: open or closed, and the page as wide as it needs to be for it. */
      function paintLyricsPane() {
        let open = hasLyrics && switches.lyrics;
        lyricsPane.hidden = !open;
        body.classList.toggle('with-lyrics', open);
        document.body.classList.toggle('lyrics-open', open);
        if (lyricsButton) lyricsButton.setAttribute('aria-pressed', open ? 'true' : 'false');
        // Lit again, and brought into view, once the words are back.
        clearLine();
        // The piano is narrower or wider now.
        relayout();
      }

      closePanel.addEventListener('click', function () {
        rows.forEach(function (part) {
          switches.panel[part] = false;
        });
        paintCards();
        paintRows();
      });

      function toggleLyrics() {
        if (!hasLyrics) return;
        switches.lyrics = !switches.lyrics;
        paintLyricsPane();
      }
      closeLyrics.addEventListener('click', toggleLyrics);

      let lyricsButton = hasLyrics
        ? el('button', {
            type: 'button',
            class: 'quiet lyrics-toggle',
            text: paneTitle,
            'aria-pressed': 'false',
            title: 'Show or hide the ' + paneTitle.toLowerCase(),
            onclick: toggleLyrics,
          })
        : null;

      let allOn = el('button', {
        type: 'button',
        class: 'quiet',
        text: 'All instruments on',
        onclick: function () {
          rows.forEach(function (part) {
            if (part === 'chords') return;
            switches.heard[part] = true;
            player.setHeard(part, true);
          });
          paintRows();
        },
      });

      // A keyboard plugged in plays the piano (Web MIDI): the button connects it, shows what is
      // plugged in, and lets it go. Where the browser has no MIDI (Safari) there is no button.
      let plugged = { status: 'off', devices: [], stop: null };
      /** The keys a plugged-in keyboard has sounding, held or kept by the pedal: pitch → true. */
      let played = {};
      let keyboardName = el('span', { class: 'keyboard-name' });
      let keyboardButton =
        midiKit && midiKit.supported() && player.canPlayPiano()
          ? el(
              'button',
              {
                type: 'button',
                class: 'quiet keyboard-toggle',
                'aria-pressed': 'false',
                onclick: function () {
                  if (plugged.status === 'on') disconnectKeyboard();
                  else if (plugged.status !== 'asking') connectKeyboard();
                },
              },
              [el('span', { class: 'dot', 'aria-hidden': 'true' }), keyboardName],
            )
          : null;

      function paintKeyboard() {
        if (!keyboardButton) return;
        let on = plugged.status === 'on';
        let live = on && plugged.devices.length > 0;
        let text = 'Connect a keyboard';
        let title = 'Play the piano from a MIDI keyboard plugged into this computer or phone';
        if (plugged.status === 'asking') text = 'Connecting…';
        else if (live) {
          text = 'Keyboard: ' + plugged.devices.join(', ');
          title = 'Playing the piano from ' + plugged.devices.join(' and ') + '. Tap to let it go.';
        } else if (on) {
          text = 'Plug in a keyboard';
          title = 'Listening for a keyboard: plug one in by USB. Tap to stop listening.';
        } else if (plugged.status === 'refused') {
          text = 'Keyboard not allowed';
          title =
            'This browser was not allowed to use MIDI devices. Allow MIDI for this site in the ' +
            'browser’s site settings, then tap again.';
        }
        keyboardName.textContent = text;
        keyboardButton.title = title;
        keyboardButton.disabled = plugged.status === 'asking';
        keyboardButton.setAttribute('aria-pressed', on ? 'true' : 'false');
        keyboardButton.classList.toggle('live', live);
      }

      function connectKeyboard() {
        plugged.status = 'asking';
        paintKeyboard();
        midiKit
          .listen({
            note: function (midi, velocity) {
              player.pressKey(midi, velocity);
            },
            release: function (midi) {
              player.releaseKey(midi);
            },
            sounding: function (notes) {
              played = {};
              notes.forEach(function (midi) {
                played[midi] = true;
              });
              kick();
            },
            devices: function (names) {
              plugged.devices = names;
              paintKeyboard();
            },
          })
          .then(
            function (stop) {
              if (!alive) {
                stop();
                return;
              }
              plugged.stop = stop;
              plugged.status = 'on';
              saveKeyboardWanted(true);
              // The recorded piano, ready before the first key.
              player.preparePiano();
              paintKeyboard();
              // More of the keyboard on screen, for the hands.
              relayout();
            },
            function (error) {
              console.warn('[instruments] no keyboard', error);
              if (!alive) return;
              plugged.status = 'refused';
              paintKeyboard();
            },
          );
      }

      function disconnectKeyboard() {
        if (plugged.stop) plugged.stop();
        plugged = { status: 'off', devices: [], stop: null };
        played = {};
        saveKeyboardWanted(false);
        paintKeyboard();
        relayout();
      }

      let pianoCredit = player.canPlayPiano()
        ? el('p', { class: 'facts piano-credit' }, [
            el('span', {
              text: 'Piano sound: Salamander Grand Piano by Alexander Holm, ',
            }),
            el('a', {
              href: 'https://creativecommons.org/licenses/by/3.0/',
              target: '_blank',
              rel: 'noopener',
              text: 'CC BY 3.0',
            }),
          ])
        : null;

      let main = el(
        'div',
        { class: 'player-main' },
        [
          strip,
          stage,
          panel,
          el('div', { class: 'transport' }, [
            backButton,
            playButton,
            aheadButton,
            clock,
            el('div', { class: 'transport-tools' }, [transposer, speed].filter(Boolean)),
            seekBar,
          ]),
          el(
            'ul',
            { class: 'parts' },
            rowViews.map(function (view) {
              return view.item;
            }),
          ),
          el('div', { class: 'player-foot' }, [
            el('div', { class: 'foot-buttons' }, [allOn, lyricsButton, keyboardButton]),
            el('p', {
              class: 'facts keys-hint',
              text:
                'Click the piano’s keys to play them · ' +
                'Space plays or pauses · ← → move 5 seconds · − + change the speed · ' +
                (canTranspose ? '[ ] transpose · ' : '') +
                '1–' +
                rows.length +
                ' switch the rows' +
                (hasLyrics ? ' · L shows the ' + paneTitle.toLowerCase() : ''),
            }),
            pianoCredit,
          ]),
        ].filter(Boolean),
      );
      body.replaceChildren(main, lyricsPane);

      // --- drawing --------------------------------------------------------------------------

      let size = { width: 0, roll: 0, keys: 0 };
      let layout = null;
      let frame = null;
      let lastChord = null;
      let lastSecond = -1;
      /** The keys held down on the page's piano: a pointer's id → the key's pitch. */
      let hands = {};

      function shownParts() {
        return rows.filter(function (part) {
          return switches.shown[part] && lead && lead.parts[part];
        });
      }

      function relayout() {
        let width = stage.clientWidth;
        if (width <= 0) return;
        let ratio = root.devicePixelRatio || 1;
        let pitches = [];
        shownParts().forEach(function (part) {
          lead.parts[part].notes.forEach(function (note) {
            pitches.push(note.midi + transpose);
          });
        });
        // With a keyboard plugged in, five octaves where the width allows: room for both hands.
        let octaves =
          plugged.status === 'on' ? Math.max(3, Math.min(5, Math.floor(width / 98))) : 3;
        layout = core.keyboardLayout(core.fitRange(pitches, width, octaves, 14), width);
        size.width = width;
        // The notes to come are what the piano is for, so they fall even with reduce motion on:
        // they are the song's content, as a video's picture is. Only the glow and smooth scrolling go.
        size.roll = Math.round(Math.max(180, Math.min(420, width * 0.45)));
        // Keys about as long as a real piano's for their width, within what a screen can spare.
        size.keys = Math.round(Math.max(84, Math.min(170, layout.whiteWidth * 3.4)));
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round((size.roll + size.keys) * ratio);
        canvas.style.height = size.roll + size.keys + 'px';
        pen.setTransform(ratio, 0, 0, ratio, 0, 0);
        clearLine();
        cards.forEach(function (view) {
          view.last = null;
        });
        let names = shownParts().map(function (part) {
          return core.LABELS[part];
        });
        empty.textContent =
          names.length > 0
            ? ''
            : lead
              ? 'Tap the keys button on a row to see it on the piano.'
              : 'This song’s notes were not sent from the app, so the piano has nothing to show.';
        canvas.setAttribute(
          'aria-label',
          (names.length > 0 ? 'A piano playing the ' + names.join(', ').toLowerCase() : 'A piano') +
            '. Its keys can be played with a mouse or a finger.',
        );
        kick();
      }

      function drawFalling(falling) {
        pianoKit.drawFallingNote(
          pen,
          falling[0],
          falling[1],
          falling[2],
          falling[3],
          falling[4],
          falling[5],
          size.roll,
        );
      }

      function draw() {
        let ms = player.time() * 1000;
        paintStrip(ms);
        paintClock(ms / 1000);
        paintPanel(ms);
        paintLyrics(ms);
        if (!layout) return;
        let width = size.width;
        let rollHeight = size.roll;
        let keysHeight = size.keys;
        pen.clearRect(0, 0, width, rollHeight + keysHeight);
        let parts = shownParts();

        if (rollHeight > 0) {
          pen.fillStyle = colours.roll;
          pen.fillRect(0, 0, width, rollHeight);
          pen.fillStyle = colours.line;
          layout.keys.forEach(function (key) {
            if (!key.black && key.midi % 12 === 0) pen.fillRect(key.x, 0, 1, rollHeight);
          });
          // Each note falls onto its key with its name on it: the next key is read before it comes.
          // The white keys' notes first, so the narrower black keys' sit over them.
          let blacks = [];
          let names = [];
          for (let pitchClass = 0; pitchClass < 12; pitchClass += 1) {
            names.push(core.keyName(pitchClass, spelling));
          }
          parts.forEach(function (part) {
            let colour = colours.notes[part];
            core.notesBetween(lead.parts[part], ms, ms + core.VISIBLE_MS).forEach(function (note) {
              let midi = note.midi + transpose;
              let key = layout.byMidi[core.clampToRange(midi, layout.range)];
              if (!key) return;
              let bottom = rollHeight - ((note.start - ms) / core.VISIBLE_MS) * rollHeight;
              let top = rollHeight - ((note.end - ms) / core.VISIBLE_MS) * rollHeight;
              bottom = Math.min(rollHeight, bottom);
              top = Math.max(0, top);
              if (bottom - top < 1) return;
              let falling = [
                key,
                top,
                bottom,
                colour,
                note.velocity,
                names[core.pitchClassOf(midi)],
              ];
              if (key.black) blacks.push(falling);
              else drawFalling(falling);
            });
          });
          blacks.forEach(drawFalling);
        }

        // Keys: one pressed by hand shows first, then the first instrument shown lights a key in
        // its colour.
        let lit = {};
        Object.keys(hands).forEach(function (id) {
          if (layout.byMidi[hands[id]]) lit[hands[id]] = colours.touch;
        });
        // A plugged-in keyboard's key off the keys shown still sounds; it is just not drawn.
        Object.keys(played).forEach(function (midi) {
          if (layout.byMidi[midi]) lit[midi] = colours.touch;
        });
        parts.forEach(function (part) {
          core.soundingAt(lead.parts[part], ms).forEach(function (midi) {
            let at = core.clampToRange(midi + transpose, layout.range);
            if (!lit[at]) lit[at] = colours.notes[part];
          });
        });
        keyboard.draw(
          pen,
          layout,
          { top: rollHeight, width: width, height: keysHeight, ratio: root.devicePixelRatio || 1 },
          lit,
          colours,
          motion,
        );
      }

      /** Each card: the chord its instrument's notes make now, the notes, and the keys pressed. */
      function paintPanel(ms) {
        cards.forEach(function (view) {
          let now = core.playingAt(lead.parts[view.part], ms);
          let pitches = now.pitches.map(function (midi) {
            return midi + transpose;
          });
          let chord = now.chord === null ? null : core.notesChordIn(now.chord, transpose, spelling);
          let next = '';
          if (view.part === 'chords' && lead.chords.length > 0) {
            let timeline = core.chordNow(lead.chords, ms);
            chord = timeline.now ? songChord(timeline.now.name) : null;
            next = timeline.next ? 'next ' + songChord(timeline.next.name) : '';
          }
          // One note alone (a voice, a bass line) is shown as the note.
          if (chord === null && pitches.length === 1) {
            chord = core.noteName(pitches[0], spelling);
          }
          let key = (chord || '') + '|' + next + '|' + pitches.join(',');
          if (key === view.last) return;
          view.last = key;
          view.chord.textContent = chord || '–';
          view.next.textContent = next;
          // One note is already the big name; none is said once.
          view.notes.textContent =
            pitches.length === 0
              ? 'Not playing'
              : pitches.length === 1
                ? ''
                : pitches
                    .map(function (midi) {
                      return core.noteName(midi, spelling);
                    })
                    .join(' · ');
          pianoKit.drawMini(view.keys, pitches, colours.parts[view.part], colours, core);
        });
      }

      /** The line being sung, lit, and kept a third of the way down while the song is followed. */
      function paintLyrics(ms) {
        if (!hasLyrics || !switches.lyrics) return;
        let index = core.lineIndexAt(lyrics.lines, ms);
        if (index === follow.line) return;
        let before = lyricViews[follow.line];
        if (before) {
          before.classList.remove('now');
          before.removeAttribute('aria-current');
        }
        follow.line = index;
        let view = lyricViews[index];
        if (!view) return;
        view.classList.add('now');
        view.setAttribute('aria-current', 'true');
        if (Date.now() < follow.pausedUntil) return;
        // The list scrolls inside its box, never the page.
        let top = Math.max(0, view.offsetTop - lyricList.clientHeight / 3);
        if (lyricList.scrollTo) {
          lyricList.scrollTo({ top: top, behavior: motion ? 'smooth' : 'auto' });
        } else {
          lyricList.scrollTop = top;
        }
      }

      /** Forget the line lit, so the next frame lights it again and brings it into view. */
      function clearLine() {
        let before = lyricViews[follow.line];
        if (before) {
          before.classList.remove('now');
          before.removeAttribute('aria-current');
        }
        follow.line = -2;
      }

      function paintStrip(ms) {
        if (!strip) return;
        let chord = core.chordNow(lead.chords, ms);
        let name = chord.now ? songChord(chord.now.name) : '–';
        let next = chord.next ? songChord(chord.next.name) : '';
        if (name !== lastChord) {
          chordNow.textContent = name;
          lastChord = name;
        }
        let nextText = next ? 'next ' + next : '';
        if (chordNext.textContent !== nextText) chordNext.textContent = nextText;
        chordFill.style.width = Math.round(chord.progress * 100) + '%';
      }

      function paintClock(seconds) {
        let whole = Math.floor(seconds);
        if (whole !== lastSecond) {
          lastSecond = whole;
          clock.textContent = core.formatTime(seconds) + ' / ' + core.formatTime(player.duration());
        }
        if (!dragging) seekBar.value = String(seconds);
      }

      function tick() {
        frame = null;
        draw();
        if (player && player.isPlaying()) frame = requestAnimationFrame(tick);
      }

      function kick() {
        if (frame === null) frame = requestAnimationFrame(tick);
      }

      // --- playing --------------------------------------------------------------------------

      let wakeLock = null;
      function holdScreen(on) {
        if (on && !wakeLock && navigator.wakeLock) {
          navigator.wakeLock.request('screen').then(
            function (lock) {
              wakeLock = lock;
            },
            function () {},
          );
        } else if (!on && wakeLock) {
          wakeLock.release().catch(function () {});
          wakeLock = null;
        }
      }

      function paintPlay() {
        let on = player.isPlaying();
        playButton.replaceChildren(icon(on ? 'pause' : 'play'));
        playButton.setAttribute('aria-label', on ? 'Pause' : 'Play');
      }

      function toggle() {
        if (player.isPlaying()) player.pause();
        else player.play();
        holdScreen(player.isPlaying());
        // A play after a seek waits for the stems; paint once it has begun.
        setTimeout(function () {
          paintPlay();
          kick();
        }, 60);
        paintPlay();
        kick();
      }

      function seekBy(seconds) {
        player.seek(player.time() + seconds).then(function () {
          paintPlay();
          kick();
        });
        kick();
      }

      function paintSpeed() {
        let rate = player.rate();
        speedValue.textContent = core.formatRate(rate);
        speedValue.setAttribute(
          'aria-label',
          'Speed, ' + Math.round(rate * 100) + ' percent. Tap for normal speed.',
        );
        slower.disabled = rate <= core.RATE_MIN;
        faster.disabled = rate >= core.RATE_MAX;
      }

      function setRate(rate) {
        player.setRate(rate);
        paintSpeed();
        kick();
      }

      function paintTranspose() {
        if (!transposer) return;
        keyLabel.textContent = songKey
          ? 'Key ' + core.keyIn(songKey, transpose, spelling)
          : 'Transpose';
        transposeValue.textContent = core.transposeLabel(transpose);
        transposeValue.setAttribute(
          'aria-label',
          transpose === 0
            ? 'Transpose: original key'
            : 'Transpose: ' + core.transposeWords(transpose) + '. Tap for the original key.',
        );
        transposeValue.classList.toggle('moved', transpose !== 0);
        lower.disabled = transpose <= -core.TRANSPOSE_MAX;
        higher.disabled = transpose >= core.TRANSPOSE_MAX;
      }

      /** The song `semitones` from its own key: the sound, and everything drawn from it. */
      function setTranspose(semitones) {
        if (!canTranspose) return;
        let value = core.clampTranspose(semitones);
        if (value === transpose) return;
        transpose = value;
        player.setTranspose(value);
        paintTranspose();
        paintFacts();
        buildLyricList();
        lastChord = null;
        // The notes fall onto other keys now, maybe past the keyboard's ends: laid out again.
        relayout();
      }

      lower.addEventListener('click', function () {
        setTranspose(transpose - 1);
      });
      higher.addEventListener('click', function () {
        setTranspose(transpose + 1);
      });
      transposeValue.addEventListener('click', function () {
        setTranspose(0);
      });

      slower.addEventListener('click', function () {
        setRate(core.stepRate(player.rate(), -1));
      });
      faster.addEventListener('click', function () {
        setRate(core.stepRate(player.rate(), 1));
      });
      speedValue.addEventListener('click', function () {
        setRate(1);
      });

      playButton.addEventListener('click', toggle);
      backButton.addEventListener('click', function () {
        seekBy(-10);
      });
      aheadButton.addEventListener('click', function () {
        seekBy(10);
      });
      seekBar.addEventListener('input', function () {
        dragging = true;
        clock.textContent =
          core.formatTime(Number(seekBar.value)) + ' / ' + core.formatTime(player.duration());
      });
      seekBar.addEventListener('change', function () {
        dragging = false;
        player.seek(Number(seekBar.value)).then(function () {
          paintPlay();
          kick();
        });
      });
      player.onEnded(function () {
        holdScreen(false);
        paintPlay();
        kick();
      });

      function onKey(event) {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
        let tag = event.target && event.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        let action = core.shortcut(event.key);
        if (action === null) return;
        // A focused button's own Space presses it.
        if (action.action === 'toggle' && tag === 'BUTTON') return;
        event.preventDefault();
        if (action.action === 'toggle') toggle();
        else if (action.action === 'seek') seekBy(action.by);
        else if (action.action === 'rate') setRate(core.stepRate(player.rate(), action.by));
        else if (action.action === 'transpose') setTranspose(transpose + action.by);
        else if (action.action === 'lyrics') toggleLyrics();
        else if (rowViews[action.row] && !rowViews[action.row].heard.disabled)
          rowViews[action.row].heard.click();
      }
      document.addEventListener('keydown', onKey);
      teardown.push(function () {
        document.removeEventListener('keydown', onKey);
      });

      // --- the piano, played by hand ---------------------------------------------------------
      // A key clicked or touched sounds until it is let go, and a finger slid along the keys plays
      // each one it crosses, as on a real piano. Every finger is its own pointer.

      /** The key under a pointer event, or null. */
      function keyUnder(event) {
        if (!layout) return null;
        let box = canvas.getBoundingClientRect();
        return pianoKit.keyAt(
          layout,
          size.keys,
          event.clientX - box.left,
          event.clientY - box.top - size.roll,
        );
      }

      function anyHandOn(midi) {
        return Object.keys(hands).some(function (id) {
          return hands[id] === midi;
        });
      }

      function press(id, midi) {
        hands[id] = midi;
        player.pressKey(midi, 100);
        kick();
      }

      function lift(id) {
        if (!(id in hands)) return;
        let midi = hands[id];
        delete hands[id];
        // Two fingers on one key: it sounds until the last lets go.
        if (!anyHandOn(midi)) player.releaseKey(midi);
        kick();
      }

      function onPointerDown(event) {
        if (event.button !== 0) return;
        let midi = keyUnder(event);
        if (midi === null) return;
        event.preventDefault();
        if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
        press(event.pointerId, midi);
      }

      function onPointerMove(event) {
        let midi = keyUnder(event);
        canvas.classList.toggle('over-key', midi !== null);
        if (!(event.pointerId in hands)) return;
        if (midi === hands[event.pointerId]) return;
        lift(event.pointerId);
        if (midi !== null) press(event.pointerId, midi);
      }

      function onPointerUp(event) {
        lift(event.pointerId);
      }

      function onPointerLeave() {
        canvas.classList.remove('over-key');
      }

      function onContextMenu(event) {
        // A long press on a key plays it, not the browser's menu.
        if (keyUnder(event) !== null) event.preventDefault();
      }

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('lostpointercapture', onPointerUp);
      canvas.addEventListener('pointerleave', onPointerLeave);
      canvas.addEventListener('contextmenu', onContextMenu);
      teardown.push(function () {
        Object.keys(hands).forEach(function (id) {
          player.releaseKey(hands[id]);
        });
        hands = {};
        // Free the keyboard for other programs; the next song takes it again.
        if (plugged.stop) plugged.stop();
      });

      // A keyboard connected for an earlier song connects again by itself, where the browser
      // already allows it: nothing is asked.
      if (keyboardButton && keyboardWanted()) {
        midiKit.alreadyAllowed().then(function (allowed) {
          if (allowed && alive && plugged.status === 'off') connectKeyboard();
        });
      }

      let resized = null;
      function onResize() {
        if (resized !== null) cancelAnimationFrame(resized);
        resized = requestAnimationFrame(function () {
          resized = null;
          relayout();
        });
      }
      root.addEventListener('resize', onResize);
      let scheme = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
      function onScheme() {
        colours = palette();
        cards.forEach(function (view) {
          view.last = null;
        });
        kick();
      }
      if (scheme && scheme.addEventListener) scheme.addEventListener('change', onScheme);
      teardown.push(function () {
        document.body.classList.remove('lyrics-open');
        root.removeEventListener('resize', onResize);
        if (scheme && scheme.removeEventListener) scheme.removeEventListener('change', onScheme);
        if (frame !== null) cancelAnimationFrame(frame);
        holdScreen(false);
      });

      paintRows();
      paintPlay();
      paintSpeed();
      paintTranspose();
      paintKeyboard();
      // Lays the piano out too, beside the words when they are open.
      paintLyricsPane();
    }

    return function () {
      alive = false;
      if (fetching) fetching.abort();
      teardown.forEach(function (undo) {
        undo();
      });
      if (player) player.destroy();
      urls.forEach(function (url) {
        URL.revokeObjectURL(url);
      });
    };
  }

  /**
   * Draw the tab into `container`: the list, or one song. `tools` are the page's: `client`, `el`.
   * Returns what to call when leaving it.
   */
  function show(container, tools, songId) {
    return songId ? showSong(container, tools, songId) : showList(container, tools);
  }

  root.ChorderoInstruments = { show: show };
})(this);
