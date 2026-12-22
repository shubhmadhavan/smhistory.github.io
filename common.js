/* =========================================================
   Shared helpers for every page. Everything hangs off window.HG
   ========================================================= */

window.HG = (() => {

    /* ---------- Saved choices (era filters are shared by both games) ---------- */

    const store = {
        get(key, fallback) {
            try { return JSON.parse(localStorage.getItem('hg-' + key)) ?? fallback; }
            catch { return fallback; }
        },
        set(key, value) {
            try { localStorage.setItem('hg-' + key, JSON.stringify(value)); } catch { /* private mode */ }
        }
    };

    const ERAS = ['AH', 'MD', 'MH', 'WH'];

    function getEras() {
        const saved = store.get('eras', {});
        const eras = Object.fromEntries(ERAS.map(k => [k, saved[k] !== false]));
        return ERAS.some(k => eras[k]) ? eras : { AH: true, MD: true, MH: true, WH: true };
    }

    // Reads the four checkboxes. Returns null when none is ticked.
    function readEraBoxes() {
        const eras = Object.fromEntries(ERAS.map(k => [k, document.getElementById('setting-' + k).checked]));
        if (!ERAS.some(k => eras[k])) return null;
        store.set('eras', eras);
        return eras;
    }

    function fillEraBoxes() {
        const eras = getEras();
        ERAS.forEach(k => { document.getElementById('setting-' + k).checked = eras[k]; });
    }


    /* ---------- Data ---------- */

    let wikiMap = {};

    async function loadData() {
        const [events, map] = await Promise.all([
            fetch('data/dates.json').then(r => r.json()),
            fetch('data/wiki.json').then(r => r.json()).catch(() => ({}))
        ]);
        wikiMap = map;
        return events.events;
    }

    const yearOf = event => parseInt(event.year, 10);          // "-0322" and "1857-05-10" both work

    const yearText = y => (y < 0 ? `${-y} BCE` : String(y));

    // Event name without the years hidden inside it, so the question doesn't give away the answer
    function maskYears(name) {
        const masked = name
            .replace(/\s*\([^)]*(\d{3,}|to \d+)[^)]*\)/g, '')
            .replace(/\s+(of|in)\s+\d{3,4}\b/g, '')
            .replace(/\s+\d{3,4}\b/g, '')
            .trim();
        return masked || name;
    }


    /* ---------- Wikipedia pictures ----------
       data/wiki.json says which article (and, optionally, which other article's
       picture) belongs to an event. Events you add later without an entry there
       fall back to a Wikipedia search. */

    const API = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&action=query' +
                '&prop=pageimages&piprop=thumbnail&pithumbsize=1280&pilimit=50';
    const pictures = new Map();        // article title -> Promise<url|null>

    const keyOf = event => event.year + '|' + event.event;

    function articleOf(event) {
        const entry = wikiMap[keyOf(event)];
        return entry ? { article: entry[0], picture: entry[1] || entry[0] } : null;
    }

    function articleUrl(event) {
        const a = articleOf(event);
        return a
            ? 'https://en.wikipedia.org/wiki/' + encodeURIComponent(a.article.replace(/ /g, '_'))
            : 'https://en.wikipedia.org/w/index.php?search=' + encodeURIComponent(event.event);
    }

    // Ask for many pictures in one request
    function requestTitles(titles) {
        const wanted = [...new Set(titles)].filter(t => !pictures.has(t)).slice(0, 50);
        if (!wanted.length) return;

        const batch = fetch(API + '&redirects=1&titles=' + encodeURIComponent(wanted.join('|')))
            .then(r => r.json())
            .then(({ query }) => {
                const moved = {};
                [...(query.normalized || []), ...(query.redirects || [])].forEach(m => { moved[m.from] = m.to; });
                const byTitle = Object.fromEntries(query.pages.map(p => [p.title, p.thumbnail?.source || null]));
                return title => {
                    for (let i = 0; i < 4 && moved[title]; i++) title = moved[title];
                    return byTitle[title] || null;
                };
            });

        wanted.forEach(t => pictures.set(t, batch.then(find => find(t)).catch(() => {
            pictures.delete(t);          // offline: allow another try later
            return null;
        })));
    }

    function searchPicture(event) {
        const key = 'search:' + event.event;
        if (!pictures.has(key)) {
            pictures.set(key, fetch(API + '&generator=search&gsrlimit=5&gsrsearch=' + encodeURIComponent(event.event))
                .then(r => r.json())
                .then(({ query }) => (query?.pages || [])
                    .sort((a, b) => a.index - b.index)
                    .find(p => p.thumbnail && !/\.svg/i.test(p.thumbnail.source))?.thumbnail.source || null)
                .catch(() => { pictures.delete(key); return null; }));
        }
        return pictures.get(key);
    }

    function pictureFor(event) {
        const a = articleOf(event);
        if (!a) return searchPicture(event);
        requestTitles([a.picture]);
        return pictures.get(a.picture);
    }

    function pictureOfArticle(title) {
        requestTitles([title]);
        return pictures.get(title);
    }

    // Look pictures up ahead of time, and download the first `load` of them
    function prefetch(events, load = 0) {
        requestTitles(events.map(articleOf).filter(Boolean).map(a => a.picture));
        events.slice(0, load).forEach(e => pictureFor(e).then(src => { if (src) new Image().src = src; }));
    }


    /* ---------- Backdrop with crossfade ---------- */

    function backdrop(el) {
        let turn = 0;
        return {
            async show(picturePromise) {
                const mine = ++turn;
                const src = await picturePromise;
                if (!src || mine !== turn) return;
                const img = new Image();
                img.alt = '';
                img.src = src;
                try { await img.decode(); } catch { return; }
                if (mine !== turn) return;
                const old = [...el.children];
                el.append(img);
                void img.offsetWidth;
                img.classList.add('on');
                setTimeout(() => old.forEach(o => o.remove()), 750);
            },
            tint(colour) { el.style.setProperty('--tint', colour); }
        };
    }


    /* ---------- Cut-out lettering ---------- */

    // Same text always gets the same cut, so nothing jumps between renders
    function seeded(text) {
        let h = 2166136261;
        for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
        return () => {
            h = Math.imul(h ^ (h >>> 15), 2246822507);
            h = Math.imul(h ^ (h >>> 13), 3266489909);
            return ((h ^= h >>> 16) >>> 0) / 4294967296;
        };
    }

    const FACES = [
        { font: 'Abril Fatface',  size: 1.08 },
        { font: 'Alfa Slab One',  size: 0.9 },
        { font: 'Special Elite',  size: 1.12 },
        { font: 'Anton',          size: 1 },
        { font: 'Rye',            size: 0.95 },
        { font: 'UnifrakturCook', size: 1.18, lettersOnly: true }
    ];

    function pickFace(rnd, ch, last) {
        const options = FACES.filter(f => f !== last && !(f.lettersOnly && !/[a-z]/.test(ch)));
        return options[Math.floor(rnd() * options.length)];
    }

    function tornEdge(rnd, amount) {
        const j = () => (rnd() * amount).toFixed(1);
        const far = () => (100 - rnd() * amount).toFixed(1);
        return `polygon(${j()}% ${j()}%, 45% ${j()}%, ${far()}% ${j()}%, ${far()}% 50%, ${far()}% ${far()}%, 55% ${far()}%, ${j()}% ${far()}%, ${j()}% 48%)`;
    }

    // Ransom-note letters: for titles, dates and numbers
    function cut(el, text) {
        text = String(text);
        const rnd = seeded(text);
        let last = null;
        el.classList.add('cut');
        el.replaceChildren();

        const said = document.createElement('span');
        said.className = 'sr-only';
        said.textContent = text;
        el.append(said);

        text.split(/\s+/).forEach(word => {
            const w = document.createElement('span');
            w.className = 'w';
            w.setAttribute('aria-hidden', 'true');
            for (const ch of word) {
                const c = document.createElement('span');
                const face = last = pickFace(rnd, ch, last);
                const roll = rnd();
                c.className = 'c' + (roll < 0.2 ? ' dots' : roll < 0.36 ? ' inv' : '');
                c.textContent = ch;
                c.style.fontFamily = `'${face.font}', serif`;
                c.style.setProperty('--s', (face.size * (0.92 + rnd() * 0.2)).toFixed(2) + 'em');
                c.style.setProperty('--r', ((rnd() - 0.5) * 9).toFixed(1) + 'deg');
                c.style.setProperty('--y', ((rnd() - 0.5) * 0.14).toFixed(2) + 'em');
                c.style.setProperty('--p', tornEdge(rnd, 6));
                w.append(c);
            }
            el.append(w);
        });
        return el;
    }

    // One paper strip per word: for anything that has to be read quickly
    function strips(el, text) {
        const rnd = seeded(text);
        el.classList.add('strips');
        el.replaceChildren();
        text.split(/\s+/).forEach((word, i) => {
            const s = document.createElement('span');
            s.className = 's' + (rnd() < 0.24 ? ' inv' : '');
            s.textContent = word;
            s.style.setProperty('--r', ((rnd() - 0.5) * 4).toFixed(1) + 'deg');
            s.style.setProperty('--p', tornEdge(rnd, 5));
            if (i) el.append(' ');
            el.append(s);
        });
        return el;
    }


    /* ---------- Settings panel open / close ---------- */

    function settingsPanel({ onOpen, onClose, onApply } = {}) {
        const cog = document.getElementById('settings-cog');
        const panel = document.getElementById('settings-panel');
        const note = document.getElementById('settings-note');

        const isOpen = () => !panel.hidden;
        const open = () => {
            if (isOpen()) return;
            fillEraBoxes();
            note.textContent = '';
            panel.hidden = false;
            cog.setAttribute('aria-expanded', 'true');
            onOpen?.();
        };
        const close = () => {
            if (!isOpen()) return;
            panel.hidden = true;
            cog.setAttribute('aria-expanded', 'false');
            onClose?.();
        };

        cog.addEventListener('click', () => (isOpen() ? close() : open()));
        document.addEventListener('pointerdown', e => {
            if (isOpen() && !e.target.closest('.settings-container')) close();
        });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') (isOpen() ? close() : open()); });
        document.getElementById('apply-settings').addEventListener('click', () => {
            const eras = readEraBoxes();
            if (!eras) { note.textContent = 'Pick at least one era.'; return; }
            close();
            onApply(eras);
        });
        fillEraBoxes();
        return { isOpen, open, close };
    }

    return {
        store, getEras, loadData, yearOf, yearText, maskYears,
        articleUrl, articleOf, pictureFor, pictureOfArticle, prefetch, backdrop,
        seeded, FACES, pickFace, cut, strips, settingsPanel
    };
})();
