/*
 * Praise & Worship on the web: the recordings an admin shared in the Chordero app, for people
 * without the Android app — sign in with an emailed code, then download on this computer or by QR
 * on a phone.
 *
 * Everything that decides who may see what is the server's, the same rules the app's shared
 * playlists follow: only an email on Chordero's People list can be given a code at all (the sign-up
 * hook), only someone on it can read the shares (row-level security), and every download is
 * counted against the month's limit before a link is made (`request_shared_playlist_download`).
 * This page only asks, and says what came back in plain words.
 *
 * It never signs anyone else out: a teammate's phone stays signed in while they use this page.
 *
 * Two tabs once signed in: **Playlists**, the shared recordings, for everyone on the list; and
 * **Instruments**, songs separated into instruments in the app (`instruments-view.js`), for those who
 * may use shared instruments (an admin, or ticked for the Downloader and Extraction). The tab is in
 * the address (`#instruments`, `#instruments/<song>`), so Back and a shared link work.
 *
 * The pure helpers at the top are exported for the app's jest tests (`tests/unit/web/praise.test.ts`).
 */
(function (root) {
  'use strict';

  let BUCKET = 'shared-playlists';
  let LINK_SECONDS = 3600;
  let COLUMNS =
    'id, name, service_date, sharer_name, expires_at, updated_at, ' +
    'tracks:shared_playlist_tracks(id, title, duration_sec, position, path, bytes, mime, status, uploaded_at)';
  let MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  // --- pure helpers -------------------------------------------------------------------------

  /** "October 25, 2026" from `2026-10-25`; null for anything else. */
  function longDate(day) {
    let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (match === null) return null;
    return MONTHS[Number(match[2]) - 1] + ' ' + Number(match[3]) + ', ' + match[1];
  }

  /** "Oct 18". */
  function shortDate(stamp) {
    let date = new Date(stamp);
    return MONTHS[date.getMonth()].slice(0, 3) + ' ' + date.getDate();
  }

  /** "28.3 MB". */
  function formatBytes(bytes) {
    if (!(bytes > 0)) return '';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /** "30:56", or "1:02:05". */
  function formatDuration(seconds) {
    if (!(seconds > 0)) return '';
    let total = Math.round(seconds);
    let h = Math.floor(total / 3600);
    let m = Math.floor((total % 3600) / 60);
    let s = total % 60;
    let mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }

  /** A recording's file name: its title, made safe, with the right ending. */
  function fileName(track) {
    let stem = String(track.title || 'Recording')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return (stem || 'Recording') + (track.mime === 'audio/mp4' ? '.m4a' : '.mp3');
  }

  /**
   * The shares as the page lists them: live ones only, each with its ready recordings in order,
   * newest Sunday first.
   */
  function liveDates(rows, now) {
    let out = [];
    (rows || []).forEach(function (row) {
      if (!(Date.parse(row.expires_at) > now)) return;
      let tracks = (row.tracks || [])
        .filter(function (track) {
          return track.status === 'ready';
        })
        .sort(function (a, b) {
          return a.position - b.position;
        });
      if (tracks.length === 0) return;
      out.push({
        id: row.id,
        label: longDate(row.service_date) || row.name,
        day: row.service_date || '',
        until: 'until ' + shortDate(row.expires_at),
        from: row.sharer_name || null,
        tracks: tracks,
      });
    });
    return out.sort(function (a, b) {
      if (a.day !== b.day) return a.day < b.day ? 1 : -1;
      return a.label < b.label ? -1 : 1;
    });
  }

  /** What to say when asking for a code failed. */
  function codeRequestError(error) {
    let text = String((error && error.message) || '').toLowerCase();
    let status = error && error.status;
    if (text.indexOf('not-on-list') >= 0 || status === 403 || status === 422) {
      return 'This email isn’t on Chordero’s list. Ask the admin to add it, then try again.';
    }
    if (status === 429 || text.indexOf('rate') >= 0) {
      return 'Too many codes were asked for. Wait a minute, then try again.';
    }
    return 'The code could not be sent. Check the email address and your connection, then try again.';
  }

  /** What to say when a download could not be started. */
  function downloadError(error) {
    let text = String((error && error.message) || '');
    let code = error && error.code;
    if (text === 'download-limit') {
      return 'This month’s download limit has been reached. It starts again on the 1st.';
    }
    if (text === 'not-found' || code === 'P0002') {
      return 'This recording is no longer shared.';
    }
    if (text === 'not-allowed' || code === '42501') {
      return 'Your email is no longer on Chordero’s list. Ask the admin.';
    }
    return 'The download could not be started. Check your connection and try again.';
  }

  /**
   * Why a signed-in email sees nothing, from `my_access()`: not on the list, blocked, or a session
   * the app ended elsewhere. Null when it may see the folder. The server's rules already show such
   * an email nothing; this says why, instead of "nothing is shared".
   */
  function accessProblem(access) {
    if (!access || access.session_active === false) return 'signed-out';
    if (access.on_list !== true) return 'not-on-list';
    if (access.blocked === true) return 'blocked';
    return null;
  }

  let helpers = {
    longDate: longDate,
    shortDate: shortDate,
    formatBytes: formatBytes,
    formatDuration: formatDuration,
    fileName: fileName,
    liveDates: liveDates,
    codeRequestError: codeRequestError,
    downloadError: downloadError,
    accessProblem: accessProblem,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = helpers;
    return;
  }

  // --- the page -----------------------------------------------------------------------------

  let config = root.CHORDERO_CONFIG || {};
  let page = document.getElementById('app');

  if (!config.supabaseUrl || !config.supabaseKey || !root.supabase) {
    page.innerHTML = '<p class="note">This page is not set up yet.</p>';
    return;
  }

  let client = root.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'chordero-praise',
    },
  });

  let instruments = root.ChorderoInstruments || null;
  let instrumentsCore = root.ChorderoInstrumentsCore || null;
  let state = { email: '', signedOutNotice: false, user: null, access: null, leave: null };

  function el(tag, attrs, children) {
    let node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'text') node.textContent = attrs[key];
      else if (key === 'onclick') node.addEventListener('click', attrs[key]);
      else if (key === 'onsubmit') node.addEventListener('submit', attrs[key]);
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function show(children) {
    page.replaceChildren.apply(page, children);
  }

  function busy(button, on, label) {
    button.disabled = on;
    button.textContent = label;
  }

  // Sign in, step 1: the email.
  function showEmail(notice) {
    let input = el('input', {
      type: 'email',
      id: 'email',
      autocomplete: 'email',
      required: 'required',
      placeholder: 'you@example.com',
      value: state.email,
    });
    let message = el('p', { class: 'message', role: 'status', text: notice || '' });
    let button = el('button', { type: 'submit', class: 'primary', text: 'Send me a code' });
    let form = el(
      'form',
      {
        class: 'card',
        onsubmit: function (event) {
          event.preventDefault();
          let email = input.value.trim().toLowerCase();
          if (email === '') return;
          state.email = email;
          busy(button, true, 'Sending…');
          message.textContent = '';
          client.auth
            .signInWithOtp({ email: email, options: { shouldCreateUser: true } })
            .then(function (result) {
              if (result.error) {
                busy(button, false, 'Send me a code');
                message.textContent = codeRequestError(result.error);
                return;
              }
              showCode();
            });
        },
      },
      [
        el('h2', { text: 'Sign in' }),
        el('p', {
          text: 'Enter your email. Chordero sends you a code to sign in with — no password.',
        }),
        el('label', { for: 'email', text: 'Email' }),
        input,
        button,
        message,
      ],
    );
    show([form]);
    input.focus();
  }

  // Sign in, step 2: the code.
  function showCode() {
    let input = el('input', {
      type: 'text',
      id: 'code',
      inputmode: 'numeric',
      autocomplete: 'one-time-code',
      required: 'required',
      maxlength: '10',
      placeholder: '12345678',
    });
    let message = el('p', { class: 'message', role: 'status' });
    let button = el('button', { type: 'submit', class: 'primary', text: 'Sign in' });
    let form = el(
      'form',
      {
        class: 'card',
        onsubmit: function (event) {
          event.preventDefault();
          let code = input.value.replace(/\D/g, '');
          if (code.length < 6) {
            message.textContent = 'Enter the whole code from the email.';
            return;
          }
          busy(button, true, 'Checking…');
          client.auth
            .verifyOtp({ email: state.email, token: code, type: 'email' })
            .then(function (result) {
              if (result.error) {
                busy(button, false, 'Sign in');
                message.textContent = 'That code is not right, or it has expired. Try again.';
                return;
              }
              showSignedIn();
            });
        },
      },
      [
        el('h2', { text: 'Check your email' }),
        el('p', { text: 'A code was sent to ' + state.email + '. Enter it here.' }),
        el('label', { for: 'code', text: 'Code' }),
        input,
        button,
        message,
        el('button', {
          type: 'button',
          class: 'quiet',
          text: 'Use another email',
          onclick: function () {
            showEmail();
          },
        }),
      ],
    );
    show([form]);
    input.focus();
  }

  // A link to one recording, counted against the month's limit first.
  function linkFor(track) {
    return client
      .rpc('request_shared_playlist_download', { p_track_id: track.id })
      .then(function (result) {
        if (result.error) throw result.error;
        let path = (result.data && result.data.path) || track.path;
        return client.storage
          .from(BUCKET)
          .createSignedUrl(path, LINK_SECONDS, { download: fileName(track) });
      })
      .then(function (result) {
        if (result.error) throw result.error;
        return result.data.signedUrl;
      });
  }

  function download(track, button, note) {
    busy(button, true, 'Preparing…');
    note.textContent = '';
    linkFor(track).then(
      function (url) {
        busy(button, false, 'Download');
        let anchor = el('a', { href: url, download: fileName(track) });
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        note.textContent = 'Downloading ' + fileName(track) + '.';
      },
      function (error) {
        busy(button, false, 'Download');
        note.textContent = downloadError(error);
      },
    );
  }

  function showQr(track, button, note) {
    busy(button, true, 'Preparing…');
    note.textContent = '';
    linkFor(track).then(
      function (url) {
        busy(button, false, 'QR for phone');
        let qr = root.qrcode(0, 'L');
        qr.addData(url);
        qr.make();
        let art = el('div', { class: 'qr' });
        art.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        const dialog = el('dialog', { class: 'qr-dialog' }, [
          el('h3', { text: track.title }),
          art,
          el('p', {
            text: 'Scan this with your phone’s camera to download it there. The code works for one hour.',
          }),
          el('button', {
            type: 'button',
            class: 'primary',
            text: 'Done',
            onclick: function () {
              dialog.close();
              dialog.remove();
            },
          }),
        ]);
        document.body.appendChild(dialog);
        dialog.showModal();
      },
      function (error) {
        busy(button, false, 'QR for phone');
        note.textContent = downloadError(error);
      },
    );
  }

  function trackRow(track) {
    let note = el('p', { class: 'message', role: 'status' });
    let facts = [formatDuration(track.duration_sec), formatBytes(track.bytes)]
      .filter(Boolean)
      .join(' · ');
    let get = el('button', { type: 'button', class: 'primary', text: 'Download' });
    let qr = el('button', { type: 'button', class: 'quiet', text: 'QR for phone' });
    get.addEventListener('click', function () {
      download(track, get, note);
    });
    qr.addEventListener('click', function () {
      showQr(track, qr, note);
    });
    return el('li', { class: 'track' }, [
      el('div', { class: 'track-text' }, [
        el('strong', { text: track.title }),
        el('span', { class: 'facts', text: facts }),
      ]),
      el('div', { class: 'actions' }, [get, qr]),
      note,
    ]);
  }

  function dateCard(date, open) {
    let details = el('details', { class: 'card date' }, [
      el('summary', {}, [
        el('span', { class: 'date-label', text: date.label }),
        el('span', {
          class: 'facts',
          text:
            (date.tracks.length === 1 ? '1 recording' : date.tracks.length + ' recordings') +
            ' · ' +
            date.until,
        }),
      ]),
      el('ul', { class: 'tracks' }, date.tracks.map(trackRow)),
    ]);
    if (open) details.setAttribute('open', 'open');
    return details;
  }

  /** Who is signed in, and Sign out: above both tabs. */
  function whoHeader() {
    return el('div', { class: 'who' }, [
      el('span', { text: 'Signed in as ' + ((state.user && state.user.email) || '') }),
      el('button', {
        type: 'button',
        class: 'quiet',
        text: 'Sign out',
        onclick: function () {
          // This browser only: a teammate's phone stays signed in.
          leaveTab();
          state.user = null;
          client.auth.signOut({ scope: 'local' }).then(function () {
            showEmail();
          });
        },
      }),
    ]);
  }

  function tabBar(current) {
    function tab(id, label, hash) {
      let active = id === current;
      return el('a', {
        class: 'tab' + (active ? ' active' : ''),
        href: hash,
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        text: label,
      });
    }
    return el('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'What to show' }, [
      tab('playlists', 'Playlists', '#playlists'),
      tab('instruments', 'Instruments', '#instruments'),
    ]);
  }

  function mayUseInstruments() {
    return (
      instruments !== null &&
      instrumentsCore !== null &&
      instrumentsCore.canUseInstruments(state.access)
    );
  }

  /** Leaves the open tab: stops its player and gives the page its usual width back. */
  function leaveTab() {
    if (state.leave) state.leave();
    state.leave = null;
    document.body.classList.remove('wide');
  }

  /** The signed-in page for the address: the header, the tabs (when there are two), the tab. */
  function render() {
    leaveTab();
    let route = instrumentsCore
      ? instrumentsCore.parseRoute(location.hash)
      : { tab: 'playlists', id: null };
    let allowed = mayUseInstruments();
    if (route.tab === 'instruments' && !allowed) route = { tab: 'playlists', id: null };
    let body = el('div', { class: 'tab-body' });
    // The player needs room for the piano: the header, the page and the footer widen together.
    document.body.classList.toggle('wide', route.tab === 'instruments' && route.id !== null);
    show([whoHeader(), allowed ? tabBar(route.tab) : null, body].filter(Boolean));
    if (route.tab === 'instruments') {
      state.leave = instruments.show(body, { client: client, el: el }, route.id);
    } else {
      showPlaylists(body);
    }
  }

  /** Sign-in done, or a session kept: check this email may be here, then draw the page. */
  function showSignedIn() {
    show([el('p', { class: 'note', text: 'Loading…' })]);
    Promise.all([client.auth.getUser(), client.rpc('my_access')]).then(function (answers) {
      let user = answers[0].data && answers[0].data.user;
      let problem = answers[1].error ? null : accessProblem(answers[1].data);
      if (!user || problem === 'signed-out') {
        showEmail('You were signed out. Sign in again.');
        return;
      }
      if (problem !== null) {
        // This browser only, as Sign out is: someone else's sessions are not this page's to end.
        client.auth.signOut({ scope: 'local' }).then(function () {
          showEmail(
            problem === 'blocked'
              ? 'This email can no longer use Chordero. Ask the admin.'
              : 'This email isn’t on Chordero’s list. Ask the admin to add it, then sign in again.',
          );
        });
        return;
      }
      state.user = user;
      state.access = answers[1].error ? null : answers[1].data;
      render();
    });
  }

  /** The Playlists tab: each Sunday's recordings. */
  function showPlaylists(body) {
    body.replaceChildren(el('p', { class: 'note', text: 'Loading the recordings…' }));
    client
      .from('shared_playlists')
      .select(COLUMNS)
      .then(function (listed) {
        if (listed.error) {
          body.replaceChildren(
            el('p', {
              class: 'note',
              text: 'The recordings could not be loaded. Reload the page to try again.',
            }),
          );
          return;
        }
        let dates = liveDates(listed.data, Date.now());
        if (dates.length === 0) {
          body.replaceChildren(
            el('p', {
              class: 'note',
              text: 'Nothing is shared right now. When a Sunday’s praise and worship is shared, it appears here.',
            }),
          );
          return;
        }
        body.replaceChildren.apply(
          body,
          dates.map(function (date, index) {
            return dateCard(date, index === 0);
          }),
        );
      });
  }

  root.addEventListener('hashchange', function () {
    if (state.user) render();
  });

  client.auth.onAuthStateChange(function (event) {
    if (event === 'SIGNED_OUT' && state.signedOutNotice) {
      leaveTab();
      state.user = null;
      showEmail('You were signed out. Sign in again.');
    }
  });

  client.auth.getSession().then(function (result) {
    state.signedOutNotice = true;
    if (result.data && result.data.session) showSignedIn();
    else showEmail();
  });
})(this);
