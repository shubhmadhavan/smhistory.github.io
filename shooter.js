/* =========================================================
   History Shooter: a one-button roguelike about dates

   A ticker runs clockwise along a spiral of dates. Press when it is on the
   right one. Six events make a chapter; after each chapter you pick a relic,
   and the next chapter is faster, tighter and (from chapter 2) cursed.
   ========================================================= */

/* ---------- Numbers worth tuning ---------- */

const RULES = {
    health: 5,
    maxHealth: 8,
    eventsPerChapter: 6,
    laps: 3,                 // full turns before an event slips away
    lapSeconds: 5.4,         // time for one turn in chapter 1
    fastestLap: 2.7,
    speedUp: 0.92,           // each chapter's lap time is multiplied by this
    zoneHalf: 14,            // half the width of a date's zone, in degrees
    points: { hit: 100, spareLap: 25, centre: 50, streak: 10 },
    wrong: { points: 50, health: 1 },
    gap:   { points: 25, health: 0.5 }
};

const TINTS = ['#C24A2C', '#BC8632', '#7F8B3E', '#B0623A', '#9A4F62'];

const RELICS = [
    { id: 'herbs',     name: 'Herbs',       text: 'Get 2 health back.' },
    { id: 'lens',      name: 'Lens',        text: 'Every date gets a wider zone.' },
    { id: 'clock',     name: 'Water clock', text: 'The ticker runs slower.' },
    { id: 'scholar',   name: 'Scholar',     text: 'One wrong date fewer on the spiral.' },
    { id: 'shield',    name: 'Shield',      text: 'Blocks the next loss of health.' },
    { id: 'coin',      name: 'Gold coin',   text: 'A quarter more points for every hit.' },
    { id: 'monk',      name: 'Monk',        text: 'Three hits in a row give half a health.' },
    { id: 'hourglass', name: 'Hourglass',   text: 'One more lap to answer each event.' }
];

const CURSES = [
    { id: 'fog',      name: 'Fog',      text: 'Dates only show when the ticker is near.' },
    { id: 'drift',    name: 'Drift',    text: 'The dates sway along the spiral.' },
    { id: 'scramble', name: 'Scramble', text: 'The dates are out of order.' },
    { id: 'haste',    name: 'Haste',    text: 'The ticker speeds up with every lap.' }
];

const COLOURS = { paper: '#EADFC8', ink: '#0C0A08', good: '#A8B36B', bad: '#E0624F', dead: '#5A4E42', gold: '#D9B87C' };

/* ---------- State ---------- */

const $ = id => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let allEvents = [];
let deck = [];               // shuffled events still to come
let run = null;              // everything about the current run
let phase = 'loading';       // loading, title, question, reveal, relic, notice, over
let zones = [];              // { angle, half, label, sprite, colour, ... }
let question = null;
let ticker = 0;              // total degrees travelled
let phaseAt = 0;             // game clock when the phase began
let clock = 0;               // game clock in ms, stands still while paused
let paused = false;
let afterReveal = null;
let floats = [];             // "+100" labels drifting off the ticker
let sprites = new Map();

const options = {
    sound: HG.store.get('sound', true),
    slow: HG.store.get('slow', false)
};

const backdrop = HG.backdrop($('backdrop'));


/* =========================================================
   Geometry: an Archimedean spiral. The turn in play is the
   one from 0 to 360 degrees; the rest is drawn as tails.
   ========================================================= */

const view = { w: 0, h: 0, cx: 0, cy: 0, R: 0, band: 0, tag: 0, dpr: 1 };

const SPIRAL = { inner: 0.8, pitch: 0.2 };        // radius at 0 degrees, growth per turn (parts of R)
const SEAM = 24;                                  // no dates this close to the seam at the top

const spiralRadius = deg => view.R * (SPIRAL.inner + SPIRAL.pitch * deg / 360);

// The ticker follows the spiral, then slides from its end back to its start
function tickerRadius(deg) {
    const from = 360 - SEAM;
    if (deg < from) return spiralRadius(deg);
    const t = (deg - from) / SEAM;
    const ease = t * t * (3 - 2 * t);
    return spiralRadius(from) * (1 - ease) + spiralRadius(0) * ease;
}

const rad = deg => deg * Math.PI / 180;
const pointAt = (deg, r) => [view.cx + r * Math.sin(rad(deg)), view.cy - r * Math.cos(rad(deg))];
const turn = deg => ((deg % 360) + 360) % 360;
const apart = (a, b) => { const d = turn(a - b); return d > 180 ? d - 360 : d; };

function layout() {
    const w = innerWidth, h = innerHeight;
    const sideways = h < 480 && w > h;
    const top = sideways ? 14 : 68;
    const bottom = sideways ? 40 : (w < h ? 150 : 72);

    view.w = w;
    view.h = h;
    view.dpr = Math.min(devicePixelRatio || 1, 2);
    view.tag = Math.max(16, Math.min(26, Math.min(w, h) * 0.043));
    const margin = view.tag * 1.3;
    view.R = Math.max(110, Math.min((w - margin * 2) / 2, (h - top - bottom - margin * 2) / 2, 350));
    view.cx = w / 2;
    view.cy = top + (h - top - bottom) / 2;
    view.band = view.R * 0.095;

    for (const c of [$('track'), $('play')]) {
        c.width = Math.round(w * view.dpr);
        c.height = Math.round(h * view.dpr);
    }

    // the event sits in the square inside the innermost visible turn
    const box = $('centre');
    const cw = view.R * (w < h ? 1.24 : 1.34), ch = view.R * 1.16;
    box.style.cssText = `left:${view.cx - cw / 2}px;top:${view.cy - ch / 2}px;width:${cw}px;height:${ch}px`;
    $('hint').style.top = (w < h ? Math.min(view.cy + view.R + margin * 1.7, h - 170) : h - (sideways ? 38 : 52)) + 'px';

    sprites.clear();
    zones.forEach(z => { z.sprite = null; });
    drawTrack();
    fitCentre();
}

function drawTrack() {
    const g = $('track').getContext('2d');
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    g.clearRect(0, 0, view.w, view.h);
    g.lineWidth = view.band;

    // tails: inwards under the slab, outwards off the screen
    const piece = (from, to, alpha) => {
        g.beginPath();
        for (let d = from; d <= to; d += 3) g.lineTo(...pointAt(d, spiralRadius(d)));
        g.strokeStyle = `rgba(12, 10, 8, ${alpha})`;
        g.stroke();
    };
    for (let d = -1080; d < 0; d += 15) piece(d, d + 15, 0.62 * Math.max(0, 1 + d / 1100) ** 1.4);
    piece(0, 360, 0.66);
    for (let d = 360; d < 1440; d += 15) piece(d, d + 15, 0.5 * Math.max(0, 1 - (d - 360) / 900) ** 1.6);
}


/* =========================================================
   Drawing the moving parts
   ========================================================= */

const fontsReady = Promise.all(HG.FACES.map(f => document.fonts.load(`20px '${f.font}'`, 'Aa1')));

// Paper tag with cut-out letters, drawn once and then stamped
function tagSprite(text, colour = COLOURS.paper, scale = 1) {
    const key = text + colour + scale;
    if (sprites.has(key)) return sprites.get(key);

    const rnd = HG.seeded(text);
    const size = view.tag * scale;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    let last = null;
    let x = size * 0.35;

    const parts = [...text].map((ch, i) => {
        if (ch === ' ') { x += size * 0.22; return null; }
        const small = /[A-Z]/.test(ch) && /\d/.test(text);       // the "BCE" after a year
        last = HG.pickFace(rnd, ch, last);
        const px = size * last.size * (small ? 0.66 : 1.02 + rnd() * 0.12);
        const font = `${px}px '${last.font}', serif`;
        g.font = font;
        const w = g.measureText(ch).width + size * 0.2;
        const part = { ch, font, x, w, inv: rnd() < 0.15, tilt: (rnd() - 0.5) * 0.14, dy: (rnd() - 0.5) * size * 0.12, dots: rnd() < 0.3 };
        x += w * 0.97;
        return part;
    }).filter(Boolean);

    const w = x + size * 0.35, h = size * 1.75;
    c.width = Math.ceil(w * view.dpr);
    c.height = Math.ceil(h * view.dpr);
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

    g.fillStyle = COLOURS.ink;
    g.beginPath();
    g.moveTo(0, h * 0.16); g.lineTo(w, h * 0.06); g.lineTo(w * 0.985, h * 0.93); g.lineTo(w * 0.012, h * 0.97);
    g.fill();

    parts.forEach(p => {
        const ph = size * 1.24;
        g.save();
        g.translate(p.x + p.w / 2, h / 2 + p.dy);
        g.rotate(p.tilt);
        if (!p.inv) {
            g.fillStyle = colour;
            g.fillRect(-p.w / 2, -ph / 2, p.w, ph);
            if (p.dots) {
                g.fillStyle = 'rgba(12, 10, 8, 0.32)';
                for (let a = -p.w / 2 + 2; a < p.w / 2 - 1; a += 3.4)
                    for (let b = 0; b < ph / 2 - 1; b += 3.4) { g.beginPath(); g.arc(a, b, 0.9, 0, 7); g.fill(); }
            }
        }
        g.fillStyle = p.inv ? colour : COLOURS.ink;
        g.font = p.font;
        g.textAlign = 'center';
        const m = g.measureText(p.ch);
        g.fillText(p.ch, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
        g.restore();
    });

    const sprite = { canvas: c, w, h };
    sprites.set(key, sprite);
    return sprite;
}

function drawArc(g, angle, half, width) {
    const from = angle - half, steps = Math.max(4, Math.ceil(half));
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
        const d = from + 2 * half * i / steps;
        g.lineTo(...pointAt(d, spiralRadius(d) + width / 2));
    }
    for (let i = steps; i >= 0; i--) {
        const d = from + 2 * half * i / steps;
        g.lineTo(...pointAt(d, spiralRadius(d) - width / 2));
    }
    g.closePath();
    g.fill();
}

const zoneAngle = z => z.angle + (question?.sway ? Math.sin((clock - phaseAt) / 900) * question.sway : 0);
const zoneHalf = z => z.half * (phase === 'question' ? shrink() : 1);

// Zones get narrower the longer you wait
const shrink = () => 1 - 0.32 * Math.min(1, question.travelled / (question.laps * 360));

function drawPlay() {
    const g = $('play').getContext('2d');
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    g.clearRect(0, 0, view.w, view.h);
    if (phase === 'loading' || phase === 'over') return;

    const here = turn(ticker);

    zones.forEach(z => {
        const angle = zoneAngle(z), half = zoneHalf(z);
        const grow = Math.min(1, (clock - z.born) / 180);
        if (grow <= 0) return;

        let alpha = 1;
        if (z.fog && phase === 'question') alpha = Math.max(0, Math.min(1, (100 - Math.abs(apart(angle, here))) / 45));

        const width = view.band * 1.75 * (0.4 + 0.6 * grow);
        g.save();
        g.translate(4, 5);
        g.fillStyle = COLOURS.ink;
        drawArc(g, angle, half * grow, width);
        g.restore();
        g.fillStyle = z.colour || COLOURS.paper;
        drawArc(g, angle, half * grow, width);

        if (alpha > 0.02) {
            const s = tagSprite(z.label, z.colour || COLOURS.paper);
            const a = rad(angle);
            const reach = Math.abs(Math.sin(a)) * s.w / 2 + Math.abs(Math.cos(a)) * s.h / 2;
            let [x, y] = pointAt(angle, spiralRadius(angle) + width / 2 + reach - view.tag * 0.25);
            x = Math.max(s.w / 2 + 5, Math.min(view.w - s.w / 2 - 5, x));
            y = Math.max(s.h / 2 + 3, y);
            g.save();
            g.globalAlpha = alpha * grow;
            g.translate(x, y);
            g.rotate(z.tilt);
            g.drawImage(s.canvas, -s.w / 2, -s.h / 2, s.w, s.h);
            g.restore();
        }
    });

    // the ticker
    const r = tickerRadius(here), long = view.R * 0.27, wide = Math.max(7, view.R * 0.03);
    const [tx, ty] = pointAt(here, r);
    for (const [dx, dy, colour] of [[4, 5, COLOURS.ink], [0, 0, phase === 'reveal' ? COLOURS.gold : '#FFFDF6']]) {
        g.save();
        g.translate(tx + dx, ty + dy);
        g.rotate(rad(here));
        g.fillStyle = colour;
        g.fillRect(-wide / 2, -long / 2, wide, long);
        g.restore();
    }

    floats = floats.filter(f => clock - f.born < 1000);
    floats.forEach(f => {
        const t = (clock - f.born) / 1000;
        const s = tagSprite(f.text, f.colour, 1.35);
        const x = Math.max(s.w / 2 + 4, Math.min(view.w - s.w / 2 - 4, f.x));
        g.globalAlpha = Math.min(1, 3 * (1 - t));
        g.drawImage(s.canvas, x - s.w / 2, f.y - s.h / 2 - 46 * (1 - (1 - t) ** 3), s.w, s.h);
        g.globalAlpha = 1;
    });
}

function floatText(text, colour) {
    const here = turn(ticker);
    const [x, y] = pointAt(here, view.R + view.tag * 2.6);       // clear of the lettering in the middle
    floats.push({ text, colour, x, y: Math.max(110, y), born: clock });
}


/* =========================================================
   The middle of the spiral, and the numbers
   ========================================================= */

const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
};

function setCentre(...children) {
    const body = $('centre-body');
    body.replaceChildren(...children.filter(Boolean));
    body.classList.remove('pop');
    void body.offsetWidth;
    body.classList.add('pop');
    $('centre').style.setProperty('--slab', (-14 + Math.random() * 24).toFixed(1) + 'deg');
    fitCentre();
}

// Largest lettering that still fits inside the spiral
function fitCentre() {
    const box = $('centre'), body = $('centre-body');
    if (!body.children.length) return;
    body.querySelectorAll('.fact').forEach(f => { f.hidden = false; f.style.display = ''; });
    const fits = px => {
        body.style.fontSize = px + 'px';
        return body.scrollHeight <= box.clientHeight && body.scrollWidth <= box.clientWidth + 1;
    };
    const most = Math.min(40, view.R * 0.16);
    const least = 15.5;
    for (;;) {
        for (let px = most; px >= least; px -= 1) if (fits(px)) return;
        const fact = [...body.querySelectorAll('.fact')].filter(f => f.style.display !== 'none').pop();
        if (!fact) break;
        fact.style.display = 'none';       // drop the longest-winded part before shrinking further
    }
    for (let px = least; px >= 11; px -= 0.5) if (fits(px)) return;
}

const showName = text => HG.strips(make('p', 'name'), text);
const showBig = text => HG.cut(make('p', 'big'), text);

function showStats(change) {
    HG.cut($('health'), run.health.toFixed(1));
    HG.cut($('points'), run.points);
    if (!change) return;
    for (const [id, delta] of [['health-box', change.health], ['points-box', change.points]]) {
        const box = $(id);
        box.classList.remove('hurt', 'gain');
        if (!delta) continue;
        void box.offsetWidth;
        box.classList.add(delta < 0 ? 'hurt' : 'gain');
        setTimeout(() => box.classList.remove('hurt', 'gain'), 600);
    }
}

function showProgress() {
    $('progress').textContent = run
        ? `Chapter ${run.chapter}, ${run.step > RULES.eventsPerChapter ? 'done' : `event ${run.step} of ${RULES.eventsPerChapter}`}`
        : '';
    const held = run ? RELICS.filter(r => run.relics[r.id]) : [];
    $('relics-held').textContent = held.length
        ? 'Relics: ' + held.map(r => r.name + (run.relics[r.id] > 1 ? ` x${run.relics[r.id]}` : '')).join(', ')
        : '';
}

const say = text => { $('live').textContent = text; };
const hint = text => { $('hint').textContent = text; };


/* =========================================================
   Sound: a few short synthesised knocks, no files
   ========================================================= */

let audio = null;

function tone(freq, length, { type = 'square', volume = 0.05, slide = 1, delay = 0 } = {}) {
    if (!options.sound || !audio) return;
    const t = audio.currentTime + delay;
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * slide, t + length);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + length);
}

const sounds = {
    pass:  () => tone(150, 0.04, { type: 'triangle', volume: 0.09 }),
    hit:   () => { tone(330, 0.09); tone(495, 0.16, { delay: 0.07 }); },
    wrong: () => tone(170, 0.32, { type: 'sawtooth', volume: 0.07, slide: 0.4 }),
    gap:   () => tone(110, 0.12, { type: 'triangle', volume: 0.16, slide: 0.6 }),
    relic: () => [262, 330, 392, 523].forEach((f, i) => tone(f, 0.14, { delay: i * 0.07, type: 'triangle', volume: 0.1 })),
    over:  () => [220, 175, 131].forEach((f, i) => tone(f, 0.35, { delay: i * 0.2, type: 'sawtooth', volume: 0.05, slide: 0.8 }))
};

function wakeAudio() {
    try {
        audio = audio || new (window.AudioContext || window.webkitAudioContext)();
        if (audio.state === 'suspended') audio.resume();
    } catch { /* no sound on this device */ }
}


/* =========================================================
   Building an event: the right date plus dates near it
   ========================================================= */

const pick = list => list[Math.floor(Math.random() * list.length)];

function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}

// How far wrong dates may stray. Older events have looser dates.
function dateSpread(year) {
    if (year < 0) return 130;
    if (year < 1000) return 100;
    if (year < 1700) return 50;
    if (year < 1900) return 28;
    return 13;
}

function wrongDates(year, count, chapter, final) {
    // Round years get round neighbours, so the right one never stands out
    const step = year >= 1700 ? 1
        : year % 100 === 0 ? (Math.abs(year) >= 1000 && year > 0 ? 10 : 50)
        : year % 50 === 0 ? 10
        : year % 10 === 0 ? 5 : 1;

    const tighter = Math.max(0.35, 0.86 ** (chapter - 1)) * (final ? 0.6 : 1);
    const perSide = Math.max(count + 1, Math.round(dateSpread(year) * tighter / step));
    const thisYear = new Date().getFullYear();

    const before = [], after = [];
    for (let i = 1; i <= perSide; i++) {
        const b = year - i * step, a = year + i * step;
        if (Math.sign(b) === Math.sign(year)) before.push(b);
        if (Math.sign(a) === Math.sign(year) && a <= thisYear) after.push(a);
    }

    // First choose how many come before, so every position is equally likely
    let nBefore = Math.floor(Math.random() * (count + 1));
    nBefore = Math.min(nBefore, before.length);
    nBefore = Math.max(nBefore, count - after.length);
    return [...shuffle(before).slice(0, nBefore), ...shuffle(after).slice(0, count - nBefore)];
}

function placeZones(items, half) {
    const room = 360 - SEAM * 2;
    const slot = room / items.length;
    const width = Math.min(half, slot * 0.36);
    zones = items.map((item, i) => ({
        ...item,
        angle: SEAM + slot * (i + 0.5) + (Math.random() - 0.5) * Math.max(0, slot - width * 2.7) * 0.5,
        half: width,
        tilt: (Math.random() - 0.5) * 0.14,
        born: clock + i * 45
    }));
}

function drawEvents(n) {
    const chosen = [];
    while (chosen.length < n) {
        if (!deck.length) deck = shuffle([...pool()]);
        chosen.push(deck.pop());
    }
    return chosen;
}

const pool = () => { const eras = HG.getEras(); return allEvents.filter(e => eras[e.subj]); };
const has = relic => run?.relics[relic] || 0;


/* =========================================================
   Flow of a run
   ========================================================= */

function setPhase(name) {
    phase = name;
    phaseAt = clock;
}

function title() {
    run = null;
    question = null;
    $('over').hidden = true;
    $('health-box').hidden = $('points-box').hidden = $('read-more').hidden = true;
    showProgress();
    ticker = 0;
    zones = [{ angle: 180, half: 17, label: 'press anything', tilt: -0.05, born: clock }];
    setCentre(showBig('History'), showBig('Shooter'));
    const best = HG.store.get('best', 0);
    hint(best ? `Best run: ${best} points` : '');
    backdrop.tint(TINTS[0]);
    backdrop.show(HG.pictureOfArticle('Battle of Waterloo'));
    setPhase('title');
}

function startRun() {
    deck = shuffle([...pool()]);
    run = {
        health: RULES.health, points: 0, streak: 0, hits: 0, seen: 0,
        chapter: 0, step: 0, relics: {}, curse: null, missed: [], queue: []
    };
    $('over').hidden = true;
    $('health-box').hidden = $('points-box').hidden = false;
    showStats();
    wipe(nextChapter);
}

function wipe(then) {
    setPhase('notice');
    zones = [];
    if (calm) { then(); return; }
    const el = $('wipe');
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
    later(430, then);
}

function nextChapter() {
    setPhase('notice');
    zones = [];
    run.chapter++;
    run.step = 0;
    run.queue = drawEvents(RULES.eventsPerChapter);
    HG.prefetch(run.queue, 2);
    backdrop.tint(TINTS[(run.chapter - 1) % TINTS.length]);
    backdrop.show(HG.pictureFor(run.queue[0]));
    showProgress();
    $('progress').textContent = `Chapter ${run.chapter}`;

    const others = CURSES.filter(c => c !== run.curse);
    run.curse = run.chapter > 1 ? pick(others) : null;

    if (!run.curse) {
        setCentre(showBig('Chapter 1'), make('p', 'fact', 'Stop the ticker on the date of each event.'));
        hint('');
        later(1700, nextEvent);
    } else {
        setCentre(showBig(`Chapter ${run.chapter}`), showName(run.curse.name), make('p', 'fact', run.curse.text));
        hint('');
        later(2600, nextEvent);
    }
}

function nextEvent() {
    $('read-more').hidden = true;
    run.step++;
    if (run.step > RULES.eventsPerChapter) { offerRelics(); return; }

    const event = run.queue[run.step - 1];
    const final = run.step === RULES.eventsPerChapter;
    const year = HG.yearOf(event);
    const curse = run.curse?.id;

    const wrongCount = Math.max(2, Math.min(6, 3 + Math.floor(run.chapter / 2)) - has('scholar'));
    let dates = [year, ...wrongDates(year, wrongCount, run.chapter, final)];
    dates = curse === 'scramble' ? shuffle(dates) : dates.sort((a, b) => a - b);

    const half = Math.max(8.5, RULES.zoneHalf - 0.7 * (run.chapter - 1)) * (1 + 0.2 * has('lens'));

    question = {
        event, year, final,
        laps: RULES.laps + has('hourglass'),
        travelled: 0,
        sway: curse === 'drift' ? 9 : 0,
        haste: curse === 'haste'
    };
    placeZones(dates.map(y => ({ year: y, label: HG.yearText(y), right: y === year, fog: curse === 'fog' })), half);

    const laps = make('div', 'laps');
    for (let i = 0; i < question.laps; i++) laps.append(make('i'));
    laps.setAttribute('aria-hidden', 'true');

    const name = HG.maskYears(event.event);
    setCentre(final ? make('p', 'verdict', 'Last of the chapter: double points') : null, showName(name), laps);
    backdrop.show(HG.pictureFor(event));
    if (run.queue[run.step]) HG.prefetch(run.queue.slice(run.step), 1);
    showProgress();
    hint(run.seen < 2 ? 'Tap, click or press space when the ticker is on the right date' : '');
    say(`${name}. Dates: ${dates.map(HG.yearText).join(', ')}`);
    run.seen++;
    setPhase('question');
}

function change({ health = 0, points = 0 }) {
    let shielded = false;
    if (health < 0 && has('shield')) {
        run.relics.shield--;
        health = 0;
        shielded = true;
        showProgress();
    }
    const beforePoints = run.points, beforeHealth = run.health;
    run.health = Math.max(0, Math.min(RULES.maxHealth, run.health + health));
    run.points = Math.max(0, run.points + points);
    showStats({ health: run.health - beforeHealth, points: run.points - beforePoints });
    return shielded;
}

function shake() {
    const s = $('stage');
    s.classList.remove('shake');
    void s.offsetWidth;
    s.classList.add('shake');
    navigator.vibrate?.(60);
}

function shoot() {
    const here = turn(ticker);
    const forgiving = 1.5;
    const zone = zones.find(z => Math.abs(apart(here, zoneAngle(z))) <= zoneHalf(z) + forgiving);

    if (!zone) {                                       // pressed on empty track: the event goes on
        const shielded = change({ health: -RULES.gap.health, points: -RULES.gap.points });
        run.streak = 0;
        floatText(shielded ? 'shield' : `-${RULES.gap.points}`, shielded ? COLOURS.gold : COLOURS.bad);
        sounds.gap();
        shake();
        if (run.health <= 0) reveal(null, 'Missed');
        return;
    }
    reveal(zone);
}

function reveal(zone, reason) {
    const { event, year, final } = question;
    const good = !!zone?.right;
    let verdict;

    if (good) {
        const off = Math.abs(apart(turn(ticker), zoneAngle(zone)));
        const spare = question.laps - 1 - Math.floor(question.travelled / 360);
        run.streak++;
        run.hits++;
        let points = RULES.points.hit
            + RULES.points.spareLap * Math.max(0, spare)
            + RULES.points.streak * Math.min(10, run.streak - 1)
            + (off < 2.5 ? RULES.points.centre : 0);
        points = Math.round(points * (final ? 2 : 1) * (1 + 0.25 * has('coin')) / 5) * 5;
        const heals = has('monk') && run.streak % 3 === 0;
        change({ points, health: heals ? 0.5 * has('monk') : 0 });
        floatText(`+${points}`, COLOURS.good);
        sounds.hit();
        verdict = off < 2.5 ? 'Dead centre' : run.streak > 2 ? `${run.streak} in a row` : 'Right';
    } else {
        run.streak = 0;
        run.missed.push(event);
        if (reason !== 'Missed') {
            const shielded = change({ health: -RULES.wrong.health, points: -RULES.wrong.points });
            floatText(shielded ? 'shield' : `-${RULES.wrong.points}`, shielded ? COLOURS.gold : COLOURS.bad);
            sounds.wrong();
            shake();
        }
        verdict = reason || `Not ${HG.yearText(zone.year)}`;
    }

    // hold the dates where they were when the button went down
    const scale = shrink();
    zones.forEach(z => { z.angle = zoneAngle(z); z.half *= scale; });
    question.sway = 0;
    zones.forEach(z => {
        z.colour = z.right ? COLOURS.good : z === zone ? COLOURS.bad : COLOURS.dead;
    });

    setCentre(
        make('p', 'verdict ' + (good ? 'good' : 'bad'), verdict),
        showBig(HG.yearText(year)),
        showName(event.event),
        event.info1 ? make('p', 'fact', event.info1) : null,
        event.info2 ? make('p', 'fact', event.info2) : null
    );
    say(`${verdict}. ${event.event}: ${HG.yearText(year)}`);

    const more = $('read-more');
    more.href = HG.articleUrl(event);
    more.textContent = 'Read on Wikipedia';
    more.hidden = false;
    hint('');

    const dead = run.health <= 0;
    afterReveal = dead ? gameOver : nextEvent;
    question.wait = good ? 2600 : 5200;
    setPhase('reveal');
}

function offerRelics() {
    run.streak = Math.max(0, run.streak);
    question = null;
    const useful = RELICS.filter(r =>
        !(r.id === 'herbs' && run.health > RULES.maxHealth - 1) &&
        !(r.id === 'scholar' && has('scholar') >= 2) &&
        !(r.id === 'clock' && has('clock') >= 3) &&
        !(r.id === 'lens' && has('lens') >= 3));
    const offer = shuffle(useful).slice(0, 3);
    placeZones(offer.map(r => ({ label: r.name, relic: r })), 22);
    zones.forEach((z, i) => { z.angle = [50, 180, 310][i]; });       // clear of the text in the middle
    setCentre(showBig('Pick a relic'), make('p', 'fact relic-text', ' '));
    showProgress();
    hint('Press when the ticker is on the one you want');
    say('Pick a relic: ' + offer.map(r => `${r.name}, ${r.text}`).join('; '));
    setPhase('relic');
}

let describing = null;

// The slab explains whichever relic the ticker reached last or is about to reach
function describeRelic() {
    const here = turn(ticker);
    const near = zones.reduce((a, b) => Math.abs(apart(here, a.angle)) < Math.abs(apart(here, b.angle)) ? a : b);
    if (near === describing) return;
    describing = near;
    const name = $('centre-body').querySelector('.big');
    HG.cut(name, near.relic.name);
    $('centre-body').querySelector('.relic-text').textContent = near.relic.text;
    fitCentre();
}

function takeRelic() {
    const here = turn(ticker);
    const zone = zones.find(z => Math.abs(apart(here, z.angle)) <= z.half + 2);
    if (!zone) { sounds.gap(); return; }
    const { id } = zone.relic;
    if (id === 'herbs') change({ health: 2 });
    else run.relics[id] = has(id) + 1;
    zones.forEach(z => { z.colour = z === zone ? COLOURS.good : COLOURS.dead; });
    sounds.relic();
    hint('');
    showProgress();
    setPhase('notice');
    later(700, () => wipe(nextChapter));
}

function gameOver() {
    setPhase('over');
    zones = [];
    $('read-more').hidden = true;
    $('health-box').hidden = $('points-box').hidden = true;
    $('centre-body').replaceChildren();
    $('centre').style.visibility = 'hidden';
    hint('');
    sounds.over();

    const best = HG.store.get('best', 0);
    const record = run.points > best;
    if (record) HG.store.set('best', run.points);

    HG.cut($('over-title'), 'History now');
    $('over-score').textContent = record ? `${run.points} points, your best run` : `${run.points} points (best ${best})`;
    $('over-line').textContent = `You reached chapter ${run.chapter} and got ${run.hits} of ${run.seen} dates right.`;

    const list = $('missed');
    list.replaceChildren(...run.missed.map(event => {
        const li = make('li');
        const link = make('a', '', event.event);
        link.href = HG.articleUrl(event);
        link.target = '_blank';
        link.rel = 'noopener';
        li.append(make('b', '', HG.yearText(HG.yearOf(event))), link);
        return li;
    }));
    $('missed-box').hidden = !run.missed.length;
    $('over').hidden = false;
    $('over').scrollTop = 0;
    say(`Run over. ${run.points} points.`);
    run = null;
    showProgress();
}


/* =========================================================
   Clock, input, pausing
   ========================================================= */

let timers = [];
const later = (ms, fn) => timers.push({ at: clock + ms, fn });

function lapTime() {
    if (!run) return 5;
    let t = Math.max(RULES.fastestLap, RULES.lapSeconds * RULES.speedUp ** (run.chapter - 1));
    t *= 1.14 ** has('clock');
    if (phase === 'question' && question.haste) t *= 0.86 ** Math.floor(question.travelled / 360);
    if (phase === 'relic') t = Math.max(t, 5);
    if (options.slow) t *= 1.5;
    return t;
}

function step(ms) {
    clock += ms;

    const due = timers.filter(t => t.at <= clock);
    if (due.length) {
        timers = timers.filter(t => t.at > clock);
        due.forEach(t => t.fn());
    }

    if (phase === 'reveal') {
        if (clock - phaseAt > question.wait) afterReveal();
        return;                                        // the ticker stands where you stopped it
    }
    if (phase === 'over') return;

    const before = turn(ticker);
    const move = 360 / lapTime() * ms / 1000;
    ticker += move;

    if (phase === 'question') {
        const lapBefore = Math.floor(question.travelled / 360);
        question.travelled += move;
        const lap = Math.floor(question.travelled / 360);
        if (lap !== lapBefore) $('centre-body').querySelectorAll('.laps i')[question.laps - lap]?.classList.add('used');
        if (zones.some(z => { const a = apart(zoneAngle(z), before); return a > 0 && a <= move; })) sounds.pass();
        if (question.travelled >= question.laps * 360) reveal(null, 'Too slow');
    } else if (phase === 'relic') {
        describeRelic();
    }
}

let lastFrame = 0;

function frame(now) {
    const ms = Math.min(50, now - lastFrame);          // a slow frame never makes the ticker jump
    lastFrame = now;
    if (!paused) step(ms);
    drawPlay();
    requestAnimationFrame(frame);
}

function press() {
    wakeAudio();
    if (paused) { resume(); return; }
    const since = clock - phaseAt;
    if (phase === 'title' && since > 250) startRun();
    else if (phase === 'question' && since > 250) shoot();
    else if (phase === 'relic' && since > 400) takeRelic();
    else if (phase === 'reveal' && since > 450) afterReveal();
}

function pause() { if (phase !== 'over' && phase !== 'loading') paused = true; }

function resume() {
    if (settings.isOpen()) return;
    paused = false;
    $('hint').textContent = $('hint').dataset.was || '';
    delete $('hint').dataset.was;
}

$('stage').addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    if (settings.isOpen()) return;                     // this press only closes the settings
    press();
});

document.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (e.target.closest?.('a, button, input, label')) return;
    e.preventDefault();
    if (e.repeat || settings.isOpen() || phase === 'over') return;
    press();
});

document.addEventListener('contextmenu', e => { if (e.target.closest('#stage')) e.preventDefault(); });

document.addEventListener('visibilitychange', () => {
    if (!document.hidden || paused || phase === 'over' || phase === 'title' || phase === 'loading') return;
    pause();
    $('hint').dataset.was = $('hint').textContent;
    hint('Paused. Press to carry on');
});

const settings = HG.settingsPanel({
    onOpen: pause,
    onClose() { $('settings-cog').blur(); setTimeout(resume, 0); },
    onApply: restart
});

function restart() {
    timers = [];
    floats = [];
    paused = false;
    $('centre').style.visibility = '';
    startRun();
}

$('opt-sound').checked = options.sound;
$('opt-slow').checked = options.slow;
$('opt-sound').addEventListener('change', e => HG.store.set('sound', options.sound = e.target.checked));
$('opt-slow').addEventListener('change', e => HG.store.set('slow', options.slow = e.target.checked));

$('again').addEventListener('click', () => { wakeAudio(); $('again').blur(); restart(); });

addEventListener('resize', layout);


/* ---------- Go ---------- */

layout();
requestAnimationFrame(t => { lastFrame = t; frame(t); });

Promise.all([HG.loadData(), fontsReady.catch(() => {})])
    .then(([events]) => {
        allEvents = events;
        title();
    })
    .catch(() => {
        setCentre(showName("Couldn't load the events. Refresh the page to try again."));
    });
