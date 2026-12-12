/*
 * The Instruments player's piano, drawn to look like a real one: seen from the front and a little
 * above, so each key shows its top and, at the bottom, its front edge. Ivory keys with a soft
 * gradient and a thick front lip; black keys raised, with a bevel, a glossy top, a front face and a
 * shadow cast on the ivory. A pressed key sinks (its front edge mostly hidden, its top a little
 * lower) and takes the colour of the instrument playing it.
 *
 * The layout stays flat — every key where `keyboardLayout` puts it — so the notes falling from above
 * land exactly on their keys. The keys keep a real piano's colours in light and dark themes, as the
 * app's chord diagrams do: a key's colour says which note it is. Only the body and the felt behind
 * them come from the page.
 *
 * Fast enough for every frame: the unlit white keys are drawn once per size into an offscreen
 * canvas; a frame copies them, draws the pressed white keys over, then the black keys and the felt.
 *
 * Over the keys, the notes to come fall onto them (`drawFallingNote`): rounded bars in the
 * instrument's colour, each with its note's name, so the next key to press is read before it comes.
 * Every C says which one it is (C3, C4 — middle C is C4, as in the app).
 *
 * The keys can be played (`keyAt`): a point on the keyboard is the key drawn there — a black key
 * wherever one is drawn, being on top, and a white key below and between them.
 */
(function (root) {
  'use strict';

  let IVORY_BACK = '#fffdf6';
  let IVORY_FRONT = '#eee5cf';
  let LIP_TOP = '#ddd1b6';
  let LIP_BOTTOM = '#b9aa8c';
  let LIP_LINE = '#a6967a';
  let EBONY = '#0b0a0d';
  let EBONY_TOP = '#45444b';
  let EBONY_MID = '#151418';
  let EBONY_LOW = '#222126';
  let EBONY_FRONT = '#4a4950';

  /** A white key's front edge, of its length; a black key's length, of a white key's top. */
  let LIP = 0.09;
  let BLACK_LENGTH = 0.64;
  /** What is left of a key's front edge when it is down, and how far its top drops (of its length). */
  let PRESSED_LIP = 0.4;
  let SINK = 0.018;

  function hexToRgb(colour) {
    let match = /^#([0-9a-f]{6})$/i.exec(String(colour || '').trim());
    if (match === null) return null;
    let n = parseInt(match[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /** `a` moved `t` of the way to `b`; `a` as it is when either is not a #rrggbb colour. */
  function mix(a, b, t) {
    let x = hexToRgb(a);
    let y = hexToRgb(b);
    if (x === null || y === null) return a;
    return (
      'rgb(' +
      [0, 1, 2]
        .map(function (i) {
          return Math.round(x[i] + (y[i] - x[i]) * t);
        })
        .join(',') +
      ')'
    );
  }

  function withAlpha(colour, alpha) {
    let x = hexToRgb(colour);
    if (x === null) return 'rgba(0,0,0,' + alpha + ')';
    return 'rgba(' + x.join(',') + ',' + alpha + ')';
  }

  /** Where the parts of a keyboard `height` tall sit, from its top edge. */
  function metrics(height) {
    let felt = Math.max(2, Math.round(height * 0.035));
    let length = height - felt;
    let lip = Math.max(3, length * LIP);
    let blackLength = (length - lip) * BLACK_LENGTH;
    return {
      felt: felt,
      length: length,
      lip: lip,
      sink: Math.max(1, length * SINK),
      blackLength: blackLength,
      blackFront: Math.max(2.5, blackLength * 0.1),
    };
  }

  /**
   * The key under a point of a keyboard `height` tall, laid out as `layout`: `x` from its left,
   * `y` from its top (the felt). Its pitch, or null off the keys. A black key wins where it is
   * drawn, as it lies over the white ones.
   */
  function keyAt(layout, height, x, y) {
    if (!layout || height <= 0) return null;
    let m = metrics(height);
    if (y < m.felt || y > height || x < 0) return null;
    let keys = layout.keys;
    if (y <= m.felt + m.blackLength) {
      for (let i = 0; i < keys.length; i += 1) {
        let key = keys[i];
        if (key.black && x >= key.x && x < key.x + key.width) return key.midi;
      }
    }
    for (let i = 0; i < keys.length; i += 1) {
      let key = keys[i];
      if (!key.black && x >= key.x && x < key.x + key.width) return key.midi;
    }
    return null;
  }

  /** A rectangle with its bottom corners rounded. */
  function bottomRounded(pen, x, y, w, h, r) {
    let radius = Math.max(0, Math.min(r, w / 2, h));
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(x + w, y);
    pen.lineTo(x + w, y + h - radius);
    pen.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    pen.lineTo(x + radius, y + h);
    pen.quadraticCurveTo(x, y + h, x, y + h - radius);
    pen.closePath();
    pen.fill();
  }

  /** A key's name without its octave: "F#" for 66. Sharps, as the app's default spelling. */
  let NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function letterOf(midi) {
    return NAMES[((midi % 12) + 12) % 12];
  }

  /** A rectangle with every corner rounded, as a path. */
  function roundedPath(pen, x, y, w, h, r) {
    let radius = Math.max(0, Math.min(r, w / 2, h / 2));
    pen.beginPath();
    pen.moveTo(x + radius, y);
    pen.lineTo(x + w - radius, y);
    pen.quadraticCurveTo(x + w, y, x + w, y + radius);
    pen.lineTo(x + w, y + h - radius);
    pen.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    pen.lineTo(x + radius, y + h);
    pen.quadraticCurveTo(x, y + h, x, y + h - radius);
    pen.lineTo(x, y + radius);
    pen.quadraticCurveTo(x, y, x + radius, y);
    pen.closePath();
  }

  /** The size of a falling note's name on a key `width` wide: none where it would not be read. */
  function labelSize(width) {
    let size = Math.round(Math.min(18, width * 0.62));
    return size >= 8 ? size : 0;
  }

  /**
   * One note falling onto its key: a rounded bar from `top` to `bottom` over the key, in `colour`,
   * softer when played softly (`velocity` 0–127), with `name` ("D", "F#", spelled as chosen) at its
   * lower end — the end that reaches the key first — when there is room. `floor` is where the keys
   * begin: a note being played keeps its name just above them.
   */
  function drawFallingNote(pen, key, top, bottom, colour, velocity, name, floor) {
    let inset = key.black ? 0.5 : 1.5;
    let x = key.x + inset;
    let w = Math.max(2, key.width - inset * 2);
    let h = bottom - top;
    if (h < 1) return;
    pen.globalAlpha = 0.72 + 0.28 * (velocity / 127);
    let fill = pen.createLinearGradient(x, 0, x + w, 0);
    fill.addColorStop(0, mix(colour, '#ffffff', 0.22));
    fill.addColorStop(0.5, colour);
    fill.addColorStop(1, mix(colour, '#000000', 0.12));
    pen.fillStyle = fill;
    roundedPath(pen, x, top, w, h, Math.min(6, w / 3));
    pen.fill();
    pen.globalAlpha = 1;
    pen.strokeStyle = mix(colour, '#ffffff', 0.5);
    pen.lineWidth = 1;
    roundedPath(pen, x + 0.5, top + 0.5, w - 1, h - 1, Math.min(6, w / 3));
    pen.stroke();

    let size = labelSize(key.width);
    if (size === 0 || h < size + 4) return;
    // A sharp's or a flat's name is longer: smaller, so it stays on its bar.
    if (name.length > 1) size = Math.max(8, Math.round(size * 0.78));
    pen.font = '700 ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'alphabetic';
    let y = Math.min(bottom, floor) - Math.max(3, size * 0.3);
    pen.lineJoin = 'round';
    pen.lineWidth = Math.max(2, size * 0.2);
    pen.strokeStyle = 'rgba(0,0,0,0.55)';
    pen.strokeText(name, key.x + key.width / 2, y);
    pen.fillStyle = '#ffffff';
    pen.fillText(name, key.x + key.width / 2, y);
  }

  /** Every C's name (C3, C4…) at the front of its key, over the ivory or the colour pressing it. */
  function drawOctaveNames(pen, layout, top, m, lit) {
    layout.keys.forEach(function (key) {
      if (key.black || key.midi % 12 !== 0) return;
      let size = Math.round(Math.min(12, key.width * 0.42));
      if (size < 7) return;
      let pressed = Boolean(lit[key.midi]);
      pen.font = '600 ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      pen.textAlign = 'center';
      pen.textBaseline = 'alphabetic';
      pen.fillStyle = pressed ? 'rgba(255,255,255,0.9)' : 'rgba(80,68,50,0.55)';
      let lip = pressed ? m.lip * PRESSED_LIP : m.lip;
      pen.fillText(
        'C' + (Math.floor(key.midi / 12) - 1),
        key.x + key.width / 2,
        top + m.length - lip - Math.max(3, size * 0.4),
      );
    });
  }

  /** One white key, its top at `top`: ivory, or pressed and in `colour`. */
  function drawWhite(pen, key, top, m, colour, body) {
    let x = key.x + 0.5;
    let w = Math.max(1, key.width - 1);
    let bottom = top + m.length;
    let pressed = Boolean(colour);
    let lip = pressed ? m.lip * PRESSED_LIP : m.lip;
    let faceTop = top + (pressed ? m.sink : 0);
    let faceBottom = bottom - lip;
    let corner = Math.min(4, w * 0.18);

    if (pressed) {
      // The gap a key leaves at the back when it goes down.
      pen.fillStyle = body;
      pen.fillRect(key.x, top, key.width, m.length);
    }
    let face = pen.createLinearGradient(0, faceTop, 0, faceBottom);
    if (pressed) {
      face.addColorStop(0, mix(colour, '#000000', 0.18));
      face.addColorStop(0.5, colour);
      face.addColorStop(1, mix(colour, '#ffffff', 0.28));
    } else {
      face.addColorStop(0, IVORY_BACK);
      face.addColorStop(1, IVORY_FRONT);
    }
    pen.fillStyle = face;
    pen.fillRect(x, faceTop, w, faceBottom - faceTop);

    // The front edge, seen from above: darker, with a crease where it meets the top.
    let front = pen.createLinearGradient(0, faceBottom, 0, bottom);
    front.addColorStop(0, pressed ? mix(colour, '#000000', 0.25) : LIP_TOP);
    front.addColorStop(1, pressed ? mix(colour, '#000000', 0.45) : LIP_BOTTOM);
    pen.fillStyle = front;
    bottomRounded(pen, x, faceBottom, w, bottom - faceBottom, corner);
    pen.fillStyle = pressed ? mix(colour, '#000000', 0.4) : LIP_LINE;
    pen.fillRect(x, faceBottom, w, 1);

    // Light on the left edge, shade on the right: the key is a block, not a stripe.
    pen.fillStyle = pressed ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.85)';
    pen.fillRect(x, faceTop, 1, faceBottom - faceTop);
    pen.fillStyle = 'rgba(0,0,0,0.08)';
    pen.fillRect(x + w - 1, faceTop, 1, faceBottom - faceTop);
  }

  /** One black key, its top at `top`: raised ebony, or pressed and in `colour`. */
  function drawBlack(pen, key, top, m, colour) {
    let x = key.x;
    let w = key.width;
    let length = m.blackLength;
    let pressed = Boolean(colour);
    let front = pressed ? m.blackFront * PRESSED_LIP : m.blackFront;
    let inset = Math.max(1, w * 0.13);
    let shadow = Math.max(2, w * 0.18);

    // Its shadow on the ivory, to the right and a little in front, fading out.
    pen.fillStyle = 'rgba(0,0,0,0.13)';
    pen.fillRect(x + 1, top, w + shadow, length + shadow * 0.8);
    pen.fillStyle = 'rgba(0,0,0,0.06)';
    pen.fillRect(x + 2, top, w + shadow * 1.8, length + shadow * 1.5);

    // The body: its sides are the bevel around the top.
    pen.fillStyle = EBONY;
    bottomRounded(pen, x, top, w, length, 2);

    let faceTop = top + (pressed ? m.sink : 0);
    let faceBottom = top + length - front - Math.max(1, length * 0.05);
    let gloss = pen.createLinearGradient(0, faceTop, 0, faceBottom);
    if (pressed) {
      gloss.addColorStop(0, mix(colour, '#ffffff', 0.25));
      gloss.addColorStop(0.45, mix(colour, '#000000', 0.25));
      gloss.addColorStop(1, mix(colour, '#000000', 0.05));
    } else {
      gloss.addColorStop(0, EBONY_TOP);
      gloss.addColorStop(0.35, EBONY_MID);
      gloss.addColorStop(1, EBONY_LOW);
    }
    pen.fillStyle = gloss;
    pen.fillRect(x + inset, faceTop, w - inset * 2, faceBottom - faceTop);

    // The front face, lit from the front.
    pen.fillStyle = pressed ? mix(colour, '#000000', 0.35) : EBONY_FRONT;
    bottomRounded(pen, x + inset * 0.5, top + length - front, w - inset, front, 1.5);

    // A highlight down the top, and the rim where the top turns into the front.
    pen.fillStyle = pressed ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.17)';
    pen.fillRect(
      x + inset + 1,
      faceTop + 2,
      Math.max(1, w * 0.09),
      Math.max(0, faceBottom - faceTop - 4),
    );
    pen.fillStyle = 'rgba(255,255,255,0.22)';
    pen.fillRect(x + inset, faceBottom - 1, w - inset * 2, 1);
  }

  /** The felt along the back, and the fallboard's shadow on the keys. */
  function drawBack(pen, width, top, m, felt) {
    let shade = pen.createLinearGradient(0, top + m.felt, 0, top + m.felt + m.length * 0.14);
    shade.addColorStop(0, 'rgba(0,0,0,0.38)');
    shade.addColorStop(1, 'rgba(0,0,0,0)');
    pen.fillStyle = shade;
    pen.fillRect(0, top + m.felt, width, m.length * 0.14);
    pen.fillStyle = felt;
    pen.fillRect(0, top, width, m.felt);
    pen.fillStyle = 'rgba(255,255,255,0.12)';
    pen.fillRect(0, top + m.felt - 1, width, 1);
  }

  function drawUnlitWhites(pen, layout, width, height, body) {
    let m = metrics(height);
    pen.fillStyle = body;
    pen.fillRect(0, 0, width, height);
    layout.keys.forEach(function (key) {
      if (!key.black) drawWhite(pen, key, m.felt, m, null, body);
    });
  }

  /** Every key of `layout`, `width` × `height` from `top`; `lit` is a colour per pressed pitch. */
  function paintKeys(pen, layout, top, width, height, lit, colours, whites) {
    let m = metrics(height);
    let keyTop = top + m.felt;
    if (whites) {
      pen.drawImage(whites, 0, top, width, height);
    } else {
      pen.save();
      pen.translate(0, top);
      drawUnlitWhites(pen, layout, width, height, colours.body);
      pen.restore();
    }
    layout.keys.forEach(function (key) {
      if (!key.black && lit[key.midi]) drawWhite(pen, key, keyTop, m, lit[key.midi], colours.body);
    });
    drawOctaveNames(pen, layout, keyTop, m, lit);
    layout.keys.forEach(function (key) {
      if (key.black) drawBlack(pen, key, keyTop, m, lit[key.midi] || null);
    });
    drawBack(pen, width, top, m, colours.felt);
  }

  /**
   * A keyboard for the player's canvas. `draw(pen, layout, box, lit, colours)`: `box` is
   * `{top, width, height, ratio}` in CSS pixels; `lit` maps a pitch to the colour pressing it;
   * `colours` is `{body, felt}`; with `glow` set, a pressed key glows where its note meets it.
   */
  function createKeyboard() {
    let cache = { key: '', canvas: null };

    function whites(layout, box, colours) {
      if (typeof document === 'undefined') return null;
      let key = [
        box.width,
        box.height,
        box.ratio,
        layout.range.low,
        layout.range.high,
        colours.body,
      ].join('|');
      if (cache.key !== key) {
        let canvas = cache.canvas || document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(box.width * box.ratio));
        canvas.height = Math.max(1, Math.round(box.height * box.ratio));
        let pen = canvas.getContext('2d');
        pen.setTransform(box.ratio, 0, 0, box.ratio, 0, 0);
        drawUnlitWhites(pen, layout, box.width, box.height, colours.body);
        cache = { key: key, canvas: canvas };
      }
      return cache.canvas;
    }

    return {
      draw: function (pen, layout, box, lit, colours, glow) {
        paintKeys(
          pen,
          layout,
          box.top,
          box.width,
          box.height,
          lit,
          colours,
          whites(layout, box, colours),
        );
        if (!glow) return;
        // A splash of light where a note meets its key: wider than the key, brightest at the edge.
        let reach = Math.min(28, box.top);
        layout.keys.forEach(function (key) {
          let colour = lit[key.midi];
          if (!colour || reach <= 0) return;
          let spread = key.width * 0.6;
          let light = pen.createLinearGradient(0, box.top - reach, 0, box.top);
          light.addColorStop(0, withAlpha(colour, 0));
          light.addColorStop(0.7, withAlpha(colour, 0.45));
          light.addColorStop(1, 'rgba(255,255,255,0.85)');
          pen.fillStyle = light;
          pen.fillRect(key.x - spread / 2, box.top - reach, key.width + spread, reach);
        });
      },
    };
  }

  /**
   * The pitches a card shows, on two octaves: folded so the lowest note's octave is the first, and
   * anything above the second octave is played an octave down. Returns pitches 48–71.
   */
  function foldToTwoOctaves(pitches) {
    if (pitches.length === 0) return [];
    let lowest = Math.min.apply(null, pitches);
    let base = lowest - (((lowest % 12) + 12) % 12);
    let out = [];
    pitches.forEach(function (pitch) {
      let index = pitch - base;
      while (index > 23) index -= 12;
      if (out.indexOf(48 + index) < 0) out.push(48 + index);
    });
    return out;
  }

  /** A small keyboard on its own canvas: two octaves, `pitches` pressed in `colour`. */
  function drawMini(canvas, pitches, colour, colours, core) {
    let width = canvas.clientWidth;
    let height = canvas.clientHeight;
    if (!(width > 0) || !(height > 0)) return;
    let ratio = root.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    let pen = canvas.getContext('2d');
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    let layout = core.keyboardLayout({ low: 48, high: 71 }, width);
    let lit = {};
    foldToTwoOctaves(pitches).forEach(function (pitch) {
      lit[pitch] = colour;
    });
    paintKeys(pen, layout, 0, width, height, lit, colours, null);
  }

  let piano = {
    metrics: metrics,
    mix: mix,
    foldToTwoOctaves: foldToTwoOctaves,
    createKeyboard: createKeyboard,
    drawMini: drawMini,
    drawFallingNote: drawFallingNote,
    letterOf: letterOf,
    labelSize: labelSize,
    keyAt: keyAt,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = piano;
    return;
  }
  root.ChorderoPiano = piano;
})(this);
