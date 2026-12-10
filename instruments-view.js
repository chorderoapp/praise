/*
 * The Instruments tab: songs people separated into instruments in the Chordero app, and a player
 * for one of them — each instrument switched on and off, and a piano that plays the song's chords.
 *
 *   ← Songs   Way Maker — Sinach · From Jomar · Key G · 72 bpm · 12 days left
 *   ┌──────── G ─────── next D/F# ──┐   the chord now, the next, and a bar to the change
 *   │   ▮   ▮      falling notes     │   three seconds ahead, one colour per instrument
 *   │ ███ the piano, keys lit ████ │
 *   └───────────────────────────────┘
 *   [▶] 1:12 ━━━━━●━━━━━━━ 4:35
 *   ● Vocals [on] 🎹   ● Guitar [on] 🎹   …   ● Chords [off] 🎹✓
 *
 * Each row has two switches: **heard** (the big one) and **shown on the piano** (🎹). A song opens
 * with every instrument heard and the chords shown, so the first thing seen is the piano playing
 * the chords; the chords' own piano is not heard until it is switched on, since the band plays them.
 *
 * Who may open a song is the server's to say, as everywhere on this page: the list is the rows
 * `shared_extractions` lets this person read, and opening one asks `request_shared_download` first,
 * which counts it against the month's downloads (once a month per song) and opens its files.
 */
(function (root) {
  'use strict';

  let core = root.ChorderoInstrumentsCore;
  let audio = root.ChorderoStemAudio;
  let BUCKET = 'shared-stems';
  let LINK_SECONDS = 3600;
  let LIST_LIMIT = 200;
  let COLUMNS =
    'id, title, artist, uploader_name, duration_sec, stems, total_bytes, status, expires_at, uploaded_at';
  let LEAD_EMBED = ', lead:shared_extraction_leads(note_stems, has_chords)';

  let ICONS = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
    pause:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.5 7 7.5 12l5 5V7zm6 0-5 5 5 5V7z"/></svg>',
    ahead:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.5 7l5 5-5 5V7zm-6 0 5 5-5 5V7z"/></svg>',
    keys: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3zM7.5 5v8M12 5v8M16.5 5v8M5.25 13v6M9.75 13v6M14.25 13v6M18.75 13v6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  };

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
    core.PARTS.forEach(function (part) {
      colours[part] = read('--part-' + part, '#c26a12');
    });
    return {
      parts: colours,
      roll: read('--roll-bg', '#1f1c17'),
      line: read('--roll-line', '#3a342c'),
      white: read('--key-white', '#fffaf2'),
      black: read('--key-black', '#2b2620'),
      edge: read('--key-edge', '#b9ab98'),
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
      let colours = palette();
      let motion = !reducedMotion();

      let extra = [];
      if (lead && lead.key) extra.push('Key ' + lead.key);
      if (lead && lead.bpm) extra.push(lead.bpm + ' bpm');
      let left = core.daysLeft(row.expires_at, Date.now());
      if (left) extra.push(left);
      if (extra.length > 0) {
        facts.textContent = [facts.textContent].concat(extra).filter(Boolean).join(' · ');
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
        let hint = el('span', { class: 'part-hint' });
        if (part === 'drums') {
          // No notes to show, but the button keeps its place so the switches line up.
          shown.style.visibility = 'hidden';
        } else if (!hasNotes) {
          shown.disabled = true;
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
        let item = el('li', { class: 'part', 'data-part': part }, [
          el('span', { class: 'dot' }),
          el('span', { class: 'part-name' }, [el('span', { text: core.LABELS[part] }), hint]),
          el('kbd', { text: String(index + 1), 'aria-hidden': 'true' }),
          heard,
          shown,
        ]);
        return { part: part, item: item, heard: heard, shown: shown };
      });

      function paintRows() {
        rowViews.forEach(function (view) {
          let on = Boolean(switches.heard[view.part]);
          view.heard.setAttribute('aria-checked', on ? 'true' : 'false');
          view.heard.textContent = on ? 'On' : 'Off';
          view.item.classList.toggle('muted', !on);
          view.shown.setAttribute('aria-pressed', switches.shown[view.part] ? 'true' : 'false');
        });
        kick();
      }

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

      body.replaceChildren.apply(
        body,
        [
          strip,
          stage,
          el('div', { class: 'transport' }, [backButton, playButton, aheadButton, clock, seekBar]),
          el(
            'ul',
            { class: 'parts' },
            rowViews.map(function (view) {
              return view.item;
            }),
          ),
          el('div', { class: 'player-foot' }, [
            allOn,
            el('p', {
              class: 'facts keys-hint',
              text:
                'Space plays or pauses · ← → move 5 seconds · 1–' +
                rows.length +
                ' switch the rows',
            }),
          ]),
        ].filter(Boolean),
      );

      // --- drawing --------------------------------------------------------------------------

      let size = { width: 0, roll: 0, keys: 0 };
      let layout = null;
      let frame = null;
      let lastChord = null;
      let lastSecond = -1;

      function shownParts() {
        return rows.filter(function (part) {
          return switches.shown[part] && lead && lead.parts[part];
        });
      }

      function relayout() {
        let width = stage.clientWidth;
        if (width <= 0) return;
        let ratio = root.devicePixelRatio || 1;
        size.width = width;
        size.roll = motion ? Math.round(Math.max(120, Math.min(260, width * 0.32))) : 0;
        size.keys = Math.round(Math.max(64, Math.min(110, width * 0.12)));
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round((size.roll + size.keys) * ratio);
        canvas.style.height = size.roll + size.keys + 'px';
        pen.setTransform(ratio, 0, 0, ratio, 0, 0);
        let pitches = [];
        shownParts().forEach(function (part) {
          lead.parts[part].notes.forEach(function (note) {
            pitches.push(note.midi);
          });
        });
        layout = core.keyboardLayout(core.fitRange(pitches, width, 3, 14), width);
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
          names.length > 0 ? 'A piano playing the ' + names.join(', ').toLowerCase() : 'A piano',
        );
        kick();
      }

      function draw() {
        let ms = player.time() * 1000;
        paintStrip(ms);
        paintClock(ms / 1000);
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
          parts.forEach(function (part) {
            pen.fillStyle = colours.parts[part];
            core.notesBetween(lead.parts[part], ms, ms + core.VISIBLE_MS).forEach(function (note) {
              let key = layout.byMidi[core.clampToRange(note.midi, layout.range)];
              if (!key) return;
              let bottom = rollHeight - ((note.start - ms) / core.VISIBLE_MS) * rollHeight;
              let top = rollHeight - ((note.end - ms) / core.VISIBLE_MS) * rollHeight;
              bottom = Math.min(rollHeight, bottom);
              top = Math.max(0, top);
              if (bottom - top < 1) return;
              let inset = key.black ? 1 : 2;
              pen.globalAlpha = 0.55 + 0.45 * (note.velocity / 127);
              pen.fillRect(key.x + inset, top, Math.max(1, key.width - inset * 2), bottom - top);
            });
          });
          pen.globalAlpha = 1;
        }

        // Keys: the first instrument shown lights a key in its colour.
        let lit = {};
        parts.forEach(function (part) {
          core.soundingAt(lead.parts[part], ms).forEach(function (midi) {
            let at = core.clampToRange(midi, layout.range);
            if (!lit[at]) lit[at] = colours.parts[part];
          });
        });
        let top = rollHeight;
        layout.keys.forEach(function (key) {
          if (key.black) return;
          pen.fillStyle = lit[key.midi] || colours.white;
          pen.fillRect(key.x, top, key.width, keysHeight);
          pen.fillStyle = colours.edge;
          pen.fillRect(key.x, top, 1, keysHeight);
        });
        layout.keys.forEach(function (key) {
          if (!key.black) return;
          pen.fillStyle = lit[key.midi] || colours.black;
          pen.fillRect(key.x, top, key.width, keysHeight * 0.62);
        });
        pen.fillStyle = colours.edge;
        pen.fillRect(0, top, width, 2);
      }

      function paintStrip(ms) {
        if (!strip) return;
        let chord = core.chordNow(lead.chords, ms);
        let name = chord.now ? chord.now.name : '–';
        let next = chord.next ? chord.next.name : '';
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
        else if (rowViews[action.row] && !rowViews[action.row].heard.disabled)
          rowViews[action.row].heard.click();
      }
      document.addEventListener('keydown', onKey);
      teardown.push(function () {
        document.removeEventListener('keydown', onKey);
      });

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
        kick();
      }
      if (scheme && scheme.addEventListener) scheme.addEventListener('change', onScheme);
      teardown.push(function () {
        root.removeEventListener('resize', onResize);
        if (scheme && scheme.removeEventListener) scheme.removeEventListener('change', onScheme);
        if (frame !== null) cancelAnimationFrame(frame);
        holdScreen(false);
      });

      paintRows();
      paintPlay();
      relayout();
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
