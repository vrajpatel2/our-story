/* Foram's journey site. Renders the story from data.js (preview build)
   or decrypts it in the browser after the password (private build). */
(() => {
  "use strict";
  const MODE = window.SITE_MODE || { encrypted: false };
  const REMEMBER_KEY = "our-story-key";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  /* ---------- Decryption (AES-GCM, key from PBKDF2-SHA256) ---------- */
  let key = null;
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (buf) => { let s = ""; new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };

  async function deriveKey(password) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: fromB64(MODE.salt), iterations: MODE.iterations, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
  }
  async function decrypt(buf) {
    const u = new Uint8Array(buf);
    return crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12) }, key, u.slice(12));
  }
  async function fetchDecrypted(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Could not load " + url);
    return decrypt(await res.arrayBuffer());
  }
  async function loadStory() {
    return JSON.parse(new TextDecoder().decode(await fetchDecrypted("story.bin")));
  }

  /* ---------- Photos (decrypted lazily as they scroll into view) ---------- */
  const urlCache = new Map();
  function photoUrl(photo) {
    if (!MODE.encrypted) return Promise.resolve(photo.src);
    if (!urlCache.has(photo.src)) {
      urlCache.set(photo.src, fetchDecrypted(photo.src).then((buf) =>
        URL.createObjectURL(new Blob([buf], { type: photo.type || "image/jpeg" }))));
    }
    return urlCache.get(photo.src);
  }
  const lazy = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const img = entry.target;
      lazy.unobserve(img);
      photoUrl(img._photo).then((url) => {
        img.onload = () => img.classList.add("loaded");
        img.src = url;
      }).catch(console.error);
    });
  }, { rootMargin: "600px 0px" });

  /* ---------- Rendering ---------- */
  const reveal = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("visible"); reveal.unobserve(e.target); } });
  }, { threshold: 0.12 });

  function formatDate(m) {
    if (m.dateLabel) return m.dateLabel;
    if (!m.date) return "";
    const d = new Date(m.date + "T12:00:00");
    return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  }

  function renderMoment(story, m) {
    const sec = el("article", "moment reveal");
    sec.id = m.id;
    if (m.placeholder && !story.hidePlaceholderBadges) sec.append(el("span", "badge", "placeholder"));
    sec.append(el("div", "moment-date", formatDate(m)));
    sec.append(el("h2", "moment-title", m.title));
    if (m.place) sec.append(el("p", "moment-place", m.place));
    if (m.caption) sec.append(el("p", "moment-caption", m.caption));
    if (m.chat && m.chat.length) {
      const chat = el("div", "chat");
      m.chat.forEach((c) => {
        const row = el("div", "bubble-row " + (c.from === "her" ? "her" : "him"));
        const bubble = el("div", "bubble", c.text);
        row.append(bubble);
        if (c.time) row.append(el("span", "bubble-time", (c.from === "her" ? story.her : story.him) + " · " + c.time));
        chat.append(row);
      });
      sec.append(chat);
    }

    const photos = m.photos || [];
    if (photos.length) {
      const grid = el("div", "gallery");
      const shown = photos.slice(0, 7);
      const rest = shown.length - 1, cols = ({ 2: 2, 4: 4 })[rest] || 3;   // no lonely last thumbnail
      grid.style.setProperty("--cols", cols);
      shown.forEach((p, i) => {
        const btn = el("button", "thumb");
        btn.type = "button";
        btn.setAttribute("aria-label", p.caption || `Photo ${i + 1} of ${m.title}`);
        const img = el("img");
        img.alt = p.caption || "";
        img._photo = p;
        lazy.observe(img);
        btn.append(img);
        if (i === shown.length - 1 && photos.length > shown.length) {
          btn.append(el("span", "more", "+" + (photos.length - shown.length)));
        }
        btn.addEventListener("click", () => openLightbox(photos, i));
        grid.append(btn);
      });
      sec.append(grid);
    } else if (m.placeholder) {
      sec.append(el("p", "gallery-empty", "Photos go in content/photos/" + m.id + "/"));
    }
    return sec;
  }

  function render(story) {
    document.title = `For ${story.her}`;
    $("#her-name").textContent = story.her;
    $("#his-name").textContent = story.him;
    $("#hero-line").textContent = story.heroLine || "";
    if (story.hero) {
      photoUrl(story.hero).then((url) => {
        const hero = document.querySelector(".hero");
        hero.style.setProperty("--hero-img", `url("${url}")`);
        hero.classList.add("has-photo");
      }).catch(console.error);
    }

    const tl = $("#story");
    tl.replaceChildren(...story.moments.map((m) => renderMoment(story, m)));

    const L = story.letter || {};
    const paras = (L.paragraphs || []).filter((p) => p && !/^\s*\[placeholder\]/i.test(p));
    L.paragraphs = paras;
    const letterWrap = document.querySelector(".letter-wrap");
    if (letterWrap) letterWrap.hidden = !paras.length;   // no letter yet: show nothing rather than filler
    $("#letter-greeting").textContent = L.greeting || "";
    $("#letter-body").replaceChildren(...(L.paragraphs || []).map((p) => el("p", "", p)));
    $("#letter-signoff").textContent = L.signoff || "";
    $("#letter-signature").textContent = L.signature || "";

    renderMap(story);
    renderNumbers(story);
    renderRelive(story);
    renderDates(story);
    setupTabs();
    startCountdown(story);
    makePetals();
    document.querySelectorAll(".reveal").forEach((n) => reveal.observe(n));
    $("#lock").hidden = true;
    $("#app").hidden = false;
  }

  function startCountdown(story) {
    // Counts up from the very first message
    if (!story.firstMessage) { $("#countdown").hidden = true; return; }
    const since = new Date(story.firstMessage);
    $("#countdown-meta").textContent = "Since " + since.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) +
      ", " + since.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const pad = (n) => String(n).padStart(2, "0");
    const tick = () => {
      const s = Math.max(0, Math.floor((new Date() - since) / 1000));
      $("#cd-days").textContent = Math.floor(s / 86400).toLocaleString("en-US");
      $("#cd-hours").textContent = pad(Math.floor((s % 86400) / 3600));
      $("#cd-mins").textContent = pad(Math.floor((s % 3600) / 60));
      $("#cd-secs").textContent = pad(s % 60);
      setTimeout(tick, 1000);
    };
    tick();
  }

  function makePetals() {
    const box = document.querySelector(".petals");
    for (let i = 0; i < 14; i++) {
      const p = el("span", "", i % 3 ? "\u2665" : "\u2740");
      p.style.left = Math.random() * 100 + "%";
      p.style.fontSize = 10 + Math.random() * 14 + "px";
      p.style.animationDuration = 9 + Math.random() * 10 + "s";
      p.style.animationDelay = -Math.random() * 15 + "s";
      box.append(p);
    }
  }


  /* ---------- Our numbers (count up when they scroll into view) ---------- */
  function milesTogether(story) {
    const R = 3958.8, rad = (d) => d * Math.PI / 180;
    const hav = (a, b) => {
      const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(h));
    };
    const stops = [];
    (story.places || []).forEach((pl) => pl.photos.forEach((ph) => { if (ph.date) stops.push({ date: ph.date, pl }); }));
    stops.sort((a, b) => a.date.localeCompare(b.date));
    let miles = 0, prev = null;
    stops.forEach(({ pl }) => { if (prev && prev !== pl) miles += hav(prev, pl); prev = pl; });
    return Math.round(miles / 100) * 100;
  }
  function renderNumbers(story) {
    const list = story.numbers || [];
    if (!list.length) return;
    const daysSince = (iso) => Math.floor((new Date() - new Date(iso)) / 86400000);
    const places = (story.places || []).filter((p) => p.photos && p.photos.length);
    const miles = milesTogether(story);
    const auto = {
      daysSinceMet: () => story.firstMet ? daysSince(story.firstMet + "T12:00:00") : null,
      daysSinceFirstMessage: () => story.firstMessage ? daysSince(story.firstMessage) : null,
      countries: () => (story.visitedCountries || []).length,
      places: () => places.length,
      photos: () => story.moments.reduce((n, m) => n + (m.photos || []).length, 0),
      miles: () => miles,
    };
    const grid = $("#numbers-grid");
    list.forEach((n) => {
      const value = n.auto ? (auto[n.auto] || (() => null))() : n.value;
      if (value == null) return;
      const tile = el("div", "number-tile");
      const num = el("span", "number-value", "0");
      num._target = Number(value);
      tile.append(num, el("span", "number-label", n.label || ""));
      if (n.note) tile.append(el("span", "number-note", n.note.replace("{earths}", (miles / 24901).toFixed(1))));
      grid.append(tile);
      countUp.observe(num);
    });
    if (grid.children.length) $("#numbers").hidden = false;
  }
  const countUp = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      countUp.unobserve(e.target);
      const node = e.target, target = node._target, t0 = performance.now();
      const dur = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1800;
      const step = (now) => {
        const t = dur ? Math.min(1, (now - t0) / dur) : 1;
        node.textContent = Math.round(target * (1 - Math.pow(1 - t, 3))).toLocaleString("en-US");
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }, { threshold: 0.6 });

  /* ---------- Tabs (Map is the main view) ---------- */
  let mapRefresh = () => {};
  /* ---------- Relive it: the proposal video (encrypted like the photos) ---------- */
  let reliveOpen = () => {}, reliveClose = () => {};
  function renderRelive(story) {
    const v = story.video;
    if (!v || !v.src) return;
    document.querySelector('.tabs [data-tab="relive"]').hidden = false;
    $("#relive-date").textContent = v.dateLabel || "";
    $("#relive-title").textContent = v.title || "Relive it";
    $("#relive-place").textContent = v.place || "";
    $("#relive-caption").textContent = v.caption || "";
    $("#relive-caption").hidden = !v.caption;
    const stills = (v.stills || []).filter(Boolean);
    if (stills.length) {
      const box = $("#stills");
      stills.forEach((p, i) => {
        const b = el("button", "still"); b.type = "button";
        b.setAttribute("aria-label", `Photo ${i + 1} of ${stills.length} from the proposal`);
        const img = el("img"); img.alt = ""; img._photo = p; lazy.observe(img);
        b.append(img); b.addEventListener("click", () => openLightbox(stills, i, v.title));
        box.append(b);
      });
      box.hidden = false;
    }
    const jumpTo = (id) => (e) => {
      e.preventDefault();
      history.replaceState(null, "", "#journey"); showTab("journey", true);
      const t = document.getElementById(id);
      if (t) setTimeout(() => t.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    };
    if (v.next && v.next.moment) {
      $("#relive-next-title").textContent = v.next.text || "Next";
      if (v.next.kicker) $(".relive-next-kicker").textContent = v.next.kicker;
      $("#relive-next").hidden = false;
      $("#relive-next").addEventListener("click", jumpTo(v.next.moment));
    }
    const link = $("#relive-link");
    if (v.moment) link.addEventListener("click", jumpTo(v.moment));
    else link.hidden = true;

    const film = $("#film"), video = $("#film-video"), poster = $("#film-poster"), play = $("#film-play"), status = $("#film-status");
    if (v.width && v.height) film.style.aspectRatio = `${v.width} / ${v.height}`;
    if (v.poster) photoUrl(v.poster).then((u) => { poster.src = u; video.poster = u; }).catch(console.error);
    let url = null, loading = null, wantPlay = false;
    const setStatus = (t) => { status.textContent = t; film.classList.toggle("busy", !!t); };
    function load() {
      if (loading) return loading;
      if (!MODE.encrypted) { url = v.src; return (loading = Promise.resolve(url)); }
      loading = (async () => {
        const res = await fetch(v.src);
        if (!res.ok) throw new Error("Could not load the video");
        const total = v.bytes || Number(res.headers.get("content-length")) || 0;
        let buf;
        if (res.body && total) {   // stream so we can show progress
          const out = new Uint8Array(total), reader = res.body.getReader();
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            out.set(value, got); got += value.length;
            if (wantPlay) setStatus(`Loading ${Math.min(99, Math.floor(got / total * 100))}%`);
          }
          buf = out.subarray(0, got);
        } else buf = await res.arrayBuffer();
        url = URL.createObjectURL(new Blob([await decrypt(buf)], { type: v.type || "video/mp4" }));
        return url;
      })();
      loading.catch(() => { loading = null; });
      return loading;
    }
    function start() {          // must run inside the tap so phones allow sound
      video.src = url; video.hidden = false; poster.hidden = true; play.hidden = true; setStatus("");
      video.play().catch(() => { play.hidden = false; });
    }
    play.addEventListener("click", () => {
      if (url) return start();
      wantPlay = true; play.hidden = true; setStatus("Loading…");
      load().then(start)   // if the browser blocks autoplay here, start() shows the play button again
        .catch(() => { setStatus("Couldn't load the video. Check the connection and tap to try again."); play.hidden = false; });
    });
    reliveOpen = () => { load().catch(() => {}); };   // start downloading as soon as she opens the tab
    reliveClose = () => { if (!video.paused) video.pause(); };
  }

  /* ---------- Our year: a calendar that works every year ---------- */
  function renderDates(story) {
    // fixed days: "date": "YYYY-MM-DD" (first time, years count up) or "MM-DD"
    // festivals that move: "usually" text, "months": [9, 10], optional "known": {"2027": ["2027-09-30", "2027-10-08"]}
    const src = (story.dates || []).filter((d) => d.label && (d.date || d.months));
    if (!src.length) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const DAY = 86400000, MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString("en-US", { month: "long" }));
    const evs = src.map((d, idx) => {
      const m = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(d.date || "");
      return { ...d, idx, kind: d.kind || "ours", y: m && m[1] ? +m[1] : null, m: m ? +m[2] : null, day: m ? +m[3] : null };
    });
    const ordinal = (n) => { const v = n % 100; return n + (["th", "st", "nd", "rd"][(v - 20) % 10] || ["th", "st", "nd", "rd"][v] || "th"); };
    const fmt = (dt, o) => dt.toLocaleDateString("en-US", o);
    const D = (iso) => new Date(iso + "T00:00:00");
    // next time it comes around: [start, end] or null when we only know the season
    const nextOf = (e) => {
      if (e.m) {
        for (let yr = today.getFullYear(); yr <= today.getFullYear() + 1; yr++) {
          if (e.y && yr < e.y) continue;
          const d = new Date(yr, e.m - 1, e.day);
          if (d >= today) return [d, d];
        }
        return null;
      }
      const known = Object.values(e.known || {}).map((r) => [D(r[0]), D(r[r.length - 1])]).filter((r) => r[1] >= today).sort((a, b) => a[0] - b[0]);
      return known[0] || null;
    };
    const tagFor = (e, when) => {
      if (!e.y) return "";
      const n = when.getFullYear() - e.y;
      if (e.kind === "birthday") return e.golden === when.getFullYear() ? "Golden birthday" : `${ordinal(n)} birthday`;
      return n === 0 ? "The day itself" : `${ordinal(n)} ${e.unit || "anniversary"}`;
    };
    const rel = (d) => { const n = Math.round((d - today) / DAY); return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`; };
    const items = evs.map((e) => ({ e, next: nextOf(e) }))
      .sort((a, b) => (a.next ? a.next[0] : new Date(today.getFullYear() + 5, 0)) - (b.next ? b.next[0] : new Date(today.getFullYear() + 5, 0)));

    const gold = items.find((x) => x.e.golden && x.next && x.next[0].getFullYear() === x.e.golden);
    if (gold) {
      $("#golden-text").textContent = gold.e.goldenText || "Golden birthday";
      const r = rel(gold.next[0]);
      $("#golden-when").textContent = r[0].toUpperCase() + r.slice(1) + " · " + fmt(gold.next[0], { month: "long", day: "numeric", year: "numeric" });
      $("#golden").hidden = false;
    }

    // the list: what's coming up, in order
    const ol = $("#date-list");
    ol.replaceChildren();
    items.forEach(({ e, next }) => {
      const li = el("li", "date-item kind-" + e.kind + (gold && gold.e === e ? " golden" : "")); li.dataset.key = e.idx;
      const when = el("div", "date-when");
      if (e.m) when.append(el("span", "date-month", MONTHS[e.m - 1].slice(0, 3)), el("span", "date-day", String(e.day)));
      else when.append(el("span", "date-month", e.months.map((m) => MONTHS[m - 1].slice(0, 3)).join("–")), el("span", "date-day date-day-icon", "\u2726"));
      const body = el("div", "date-body");
      body.append(el("span", "date-label", e.label));
      const sub = e.m ? [e.note, e.y && e.kind !== "birthday" ? String(e.y) : ""].filter(Boolean).join(" · ") : e.usually;
      if (sub) body.append(el("span", "date-meta", sub));
      if (next) {
        let t;
        if (e.m) { const tag = tagFor(e, next[0]); const r = rel(next[0]); t = tag ? `${tag}, ${r}` : r[0].toUpperCase() + r.slice(1); }
        else {
          const same = +next[0] === +next[1];
          t = `${next[0].getFullYear()}: ${fmt(next[0], { month: "short", day: "numeric" })}${same ? "" : " – " + fmt(next[1], { month: "short", day: "numeric" })}, ${rel(next[0])}`;
        }
        const line = el("span", "date-next", t);
        line.title = fmt(next[0], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
        body.append(line);
      }
      li.append(when, body);
      ol.append(li);
    });

    // twelve months of any year: day numbers only (weekdays change every year)
    const cal = $("#cal");
    cal.replaceChildren();
    const dim = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    for (let mo = 1; mo <= 12; mo++) {
      const fixed = new Map(evs.filter((e) => e.m === mo).map((e) => [e.day, e]));
      const seasons = evs.filter((e) => !e.m && e.months.includes(mo));
      const month = el("div", "cal-month" + (mo === today.getMonth() + 1 ? " now" : "") + (fixed.size || seasons.length ? "" : " quiet"));
      month.append(el("div", "cal-name", MONTHS[mo - 1]));
      const grid = el("div", "cal-grid");
      for (let d = 1; d <= dim[mo - 1]; d++) {
        const c = el("span", "cal-day", String(d));
        const e = fixed.get(d);
        if (e) { c.classList.add("marked", "kind-" + e.kind); if (e.golden) c.classList.add("golden"); c.title = e.label; c.dataset.key = e.idx; }
        grid.append(c);
      }
      month.append(grid);
      const notes = el("ul", "cal-notes");
      [...fixed.values()].sort((a, b) => a.day - b.day).forEach((e) => {
        const n = el("li", "kind-" + e.kind); n.dataset.key = e.idx;
        n.append(el("b", "", String(e.day)), document.createTextNode(e.label));
        notes.append(n);
      });
      seasons.forEach((e) => {
        const n = el("li", "season kind-" + e.kind); n.dataset.key = e.idx;
        n.append(el("b", "", "\u2726"), document.createTextNode(`${e.label}, ${e.months.map((m) => MONTHS[m - 1].slice(0, 3)).join(" or ")}`));
        notes.append(n);
      });
      if (notes.children.length) month.append(notes);
      cal.append(month);
    }
    const light = (key, on) => document.querySelectorAll(`#dates [data-key="${key}"]`).forEach((n) => n.classList.toggle("lit", on));
    document.querySelectorAll("#dates [data-key]").forEach((n) => {
      n.addEventListener("pointerenter", () => light(n.dataset.key, true));
      n.addEventListener("pointerleave", () => light(n.dataset.key, false));
    });
    $("#dates").hidden = false;
  }

  const TABS = ["map", "journey", "relive", "letter"];
  function showTab(name, scroll) {
    if (!TABS.includes(name)) name = "map";
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
    document.querySelectorAll(".tab-panel").forEach((p) => (p.hidden = p.dataset.panel !== name));
    if (name === "map") requestAnimationFrame(mapRefresh);
    if (name === "relive") reliveOpen(); else reliveClose();
    if (scroll) {
      const top = $("#tabs").getBoundingClientRect().top + window.scrollY;
      if (window.scrollY > top) window.scrollTo({ top, behavior: "instant" });
    }
  }
  function setupTabs() {
    document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
      history.replaceState(null, "", "#" + b.dataset.tab);
      showTab(b.dataset.tab, true);
    }));
    window.addEventListener("hashchange", () => showTab(location.hash.slice(1), true));
    showTab(location.hash.slice(1));
  }

  /* ---------- Journey globe ---------- */
  function renderMap(story) {
    const G = window.WORLD_GEO, d3 = window.d3;
    const places = (story.places || []).filter((p) => p.photos && p.photos.length);
    if (!G || !d3 || !d3.geoOrthographic || !places.length) return;
    $("#journey").hidden = false;

    const wrap = $("#globe"), canvas = $("#globe-canvas"), ctx = canvas.getContext("2d"), pinBox = $("#globe-pins");
    const home = story.home || "United States";
    const isDomestic = (pl) => (pl.region || home) === home;
    const visited = new Set(story.visitedCountries || []);
    const dom = places.filter(isDomestic), intl = places.filter((p) => !isDomestic(p));
    const css = getComputedStyle(document.documentElement);
    const C = {
      ocean: "#eadfd6", oceanEdge: "#dccbbf", land: "#fdfaf6", border: "#e1cfc3",
      visited: "#f3dde1", visitedEdge: "#d9a9b4", wish: "#f3e2bf", wishEdge: css.getPropertyValue("--gold").trim() || "#b8935a",
      grid: "rgba(150, 110, 100, .12)", glow: "rgba(192, 106, 124, .18)",
    };
    $("#journey-stats").textContent = `${visited.size} countries · ${places.length} places`;
    $("#map-legend").replaceChildren(
      el("span", "legend dom", `Domestic · ${dom.length}`), el("span", "legend intl", `International · ${intl.length}`),
      el("span", "legend next", "Next adventures"));

    // Projection state: center [lon, lat] and zoom (1 = whole globe)
    const proj = d3.geoOrthographic().clipAngle(90).precision(0.6);
    const path = d3.geoPath(proj, ctx);
    const graticule = d3.geoGraticule10();
    let W = 0, H = 0, R0 = 1, center = [-40, 28], zoom = 1;
    const MAXZ = 14;
    function size() {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + "px"; canvas.style.height = H + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      R0 = Math.min(W, H) * 0.46;
    }
    const setProj = () => proj.rotate([-center[0], -center[1]]).scale(R0 * zoom).translate([W / 2, H / 2]);
    const visible = (lonlat) => d3.geoDistance(lonlat, center) < Math.PI / 2 - 0.02;

    // Drawing
    let queued = false;
    const draw = () => { if (!queued) { queued = true; requestAnimationFrame(render); } };
    function render() {
      queued = false;
      if (!W) return;
      setProj();
      ctx.clearRect(0, 0, W, H);
      const r = R0 * zoom;
      if (zoom < 3) { // soft glow around the globe
        const g = ctx.createRadialGradient(W / 2, H / 2, r * 0.95, W / 2, H / 2, r * 1.12);
        g.addColorStop(0, C.glow); g.addColorStop(1, "rgba(192,106,124,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(W / 2, H / 2, r * 1.12, 0, 2 * Math.PI); ctx.fill();
      }
      ctx.beginPath(); path({ type: "Sphere" }); ctx.fillStyle = C.ocean; ctx.fill();
      ctx.beginPath(); path(graticule); ctx.strokeStyle = C.grid; ctx.lineWidth = 0.6; ctx.stroke();
      const shapes = zoom < 2.2 ? G.lo : G.hi;
      ctx.lineJoin = "round";
      for (const f of shapes) {
        ctx.beginPath(); path(f.g);
        const wish = picks.includes(f.n), been = visited.has(f.n);
        ctx.fillStyle = wish ? C.wish : been ? C.visited : (f.n === hover ? "#f7ead0" : C.land);
        ctx.fill();
        ctx.strokeStyle = wish ? C.wishEdge : been ? C.visitedEdge : C.border;
        ctx.lineWidth = wish ? 1.2 : 0.6; ctx.stroke();
      }
      ctx.beginPath(); path({ type: "Sphere" }); ctx.strokeStyle = C.oceanEdge; ctx.lineWidth = 1; ctx.stroke();
      placePins();
    }

    // Pins are HTML buttons positioned over the canvas
    const openPlace = (pl) => openLightbox(pl.photos, 0, pl.note ? `${pl.name} · ${pl.note}` : pl.name);
    const pins = places.map((pl) => {
      const b = el("button", "gpin " + (isDomestic(pl) ? "dom" : "intl") + (pl.label ? " label-" + pl.label : ""));
      b.type = "button";
      b.setAttribute("aria-label", `${pl.name}, ${pl.photos.length} photos`);
      b.append(el("span", "gpin-dot"), el("span", "gpin-label", pl.name));
      b._ll = [pl.lon, pl.lat]; b._place = pl;
      b.addEventListener("click", () => {
        if (picking) return;
        if (zoom < 2.5 && current === "all") zoomTo(isDomestic(pl) ? "domestic" : "international");
        else if (zoom < 4 && !isDomestic(pl) && pl.region && current !== "r:" + pl.region) zoomTo("r:" + pl.region);
        else openPlace(pl);
      });
      b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !picking) showTip(b); });
      b.addEventListener("pointerleave", hideTip);
      b.addEventListener("focus", () => { if (!picking) showTip(b); });
      b.addEventListener("blur", hideTip);
      pinBox.append(b);
      return b;
    });

    // Hover preview: first photo, name, note, dates and photo count
    const tip = el("div", "gtip");
    tip.setAttribute("aria-hidden", "true");
    const tipImg = el("img", "gtip-img"); tipImg.alt = "";
    const tipBody = el("div", "gtip-body");
    tip.append(tipImg, tipBody);
    wrap.append(tip);
    let tipFor = null;
    const monthYear = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" });
    function showTip(b) {
      const pl = b._place;
      tipFor = b;
      const dates = pl.photos.map((p) => p.date).filter(Boolean).sort();
      const span = !dates.length ? "" : monthYear(dates[0]) === monthYear(dates[dates.length - 1])
        ? monthYear(dates[0]) : `${monthYear(dates[0])} – ${monthYear(dates[dates.length - 1])}`;
      tipBody.replaceChildren(
        el("strong", "gtip-name", pl.name),
        ...(pl.note ? [el("span", "gtip-note", pl.note)] : []),
        el("span", "gtip-meta", [span, `${pl.photos.length} ${pl.photos.length === 1 ? "photo" : "photos"}`].filter(Boolean).join(" · ")),
        el("span", "gtip-cta", "Click to see them"));
      tipImg.classList.remove("loaded");
      tipImg.removeAttribute("src");
      photoUrl(pl.photos[0]).then((url) => { if (tipFor === b) { tipImg.onload = () => tipImg.classList.add("loaded"); tipImg.src = url; } });
      tip.classList.add("show");
      positionTip();
    }
    function hideTip() { tipFor = null; tip.classList.remove("show"); }
    function positionTip() {
      if (!tipFor) return;
      if (tipFor.style.display === "none") { hideTip(); return; }
      const [x, y] = proj(tipFor._ll);
      const tw = tip.offsetWidth || 220, th = tip.offsetHeight || 200;
      let left = x - tw / 2, top = y - th - 18;
      if (top < 8) top = y + 22;                                   // flip below the pin near the top edge
      left = Math.max(8, Math.min(W - tw - 8, left));
      tip.style.transform = `translate(${left.toFixed(0)}px, ${top.toFixed(0)}px)`;
    }
    canvas.addEventListener("pointerdown", hideTip);
    let wishPins = [];
    function placePins() {
      const labels = zoom >= 2.6;
      wrap.classList.toggle("zoomed", labels);
      for (const b of pins.concat(wishPins)) {
        if (!visible(b._ll)) { b.style.display = "none"; continue; }
        const [x, y] = proj(b._ll);
        b.style.display = "";
        b.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      }
      positionTip();
    }

    // Views and animated moves
    const intlRegions = [...new Set(intl.map((p) => p.region).filter(Boolean))];
    const ll = (arr) => arr.map((p) => [p.lon, p.lat]);
    function viewFor(view) {
      let pts;
      if (view === "all") return { c: [-40, 28], z: 1 };
      if (view === "domestic") pts = ll(dom);
      else if (view === "international") pts = ll(intl);
      else pts = ll(places.filter((p) => p.region === view.slice(2)));
      if (!pts.length) return { c: center, z: 1 };
      const c = d3.geoCentroid({ type: "MultiPoint", coordinates: pts });
      const spread = Math.max(0.05, ...pts.map((p) => d3.geoDistance(p, c)));
      const z = Math.min(MAXZ, Math.max(1, 0.8 / Math.sin(Math.min(spread * 1.25, Math.PI / 2))));
      return { c, z };
    }
    let current = "all", anim = null, flying = false, lastTouch = 0, userPaused = false, hovering = false, onScreen = true, vel = 0;
    const touch = () => { lastTouch = performance.now(); };
    function zoomTo(view, opts = {}) {
      current = view; touch();
      document.querySelectorAll(".map-tabs button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === view));
      setHint();
      const target = viewFor(view);
      flyTo(target.c, target.z, opts.duration);
    }
    function flyTo(c, z, duration = 1100) {
      cancelAnimationFrame(anim); flying = true; vel = 0;
      const interp = d3.geoInterpolate(center, c), z0 = zoom, t0 = performance.now();
      const dist = d3.geoDistance(center, c);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const step = (now) => {
        const t = reduce ? 1 : Math.min(1, (now - t0) / duration);
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        center = interp(e);
        // zoom out a little in the middle of long trips, like a flight
        const bump = dist > 0.6 ? Math.sin(Math.PI * e) * Math.min(0.5, dist / 3) : 0;
        zoom = Math.exp(Math.log(z0) + (Math.log(z) - Math.log(z0)) * e) / (1 + bump * Math.max(z0, z) / 3);
        zoom = Math.max(1, zoom);
        render();
        if (t < 1) anim = requestAnimationFrame(step);
        else { flying = false; touch(); }
      };
      anim = requestAnimationFrame(step);
    }
    function setZoom(z, about) {
      cancelAnimationFrame(anim); flying = false; touch();
      const nz = Math.min(MAXZ, Math.max(1, z));
      if (about && nz !== zoom) { // keep the point under the cursor in place
        setProj();
        const before = proj.invert(about);
        zoom = nz; setProj();
        const after = proj.invert(about);
        if (before && after) center = [center[0] + (before[0] - after[0]), Math.max(-85, Math.min(85, center[1] + (before[1] - after[1])))];
      } else zoom = nz;
      draw();
    }

    const pointers = new Map();
    let dragFrom = null, pinchFrom = null, moved = false, hover = null;
    // Smart spin: turns on its own, pauses whenever she is looking at something,
    // and eases back in a few seconds after she lets go.
    const BASE = 0.006, IDLE_MS = 3500;          // degrees per ms, quiet time before resuming
    const lbEl = document.getElementById("lightbox");
    new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; }).observe(wrap);
    wrap.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") hovering = true; });
    wrap.addEventListener("pointerleave", () => { hovering = false; lastTouch = Math.max(lastTouch, performance.now() - IDLE_MS + 1200); }); // resume shortly after she moves away
    function held(now) {
      return userPaused || hovering || picking || tipFor || flying || pointers.size > 0 ||
        (lbEl && !lbEl.hidden) || !onScreen || document.hidden || zoom > 1.6 || now - lastTouch < IDLE_MS;
    }
    let lastT = performance.now();
    const spin = (now) => {
      const dt = Math.min(64, now - lastT); lastT = now;
      if (W && !flying && pointers.size === 0) {
        const target = held(now) ? 0 : BASE;
        const coasting = Math.abs(vel) > BASE * 1.05;  // after a fling, glide down to the cruise speed
        vel += ((coasting ? (target ? BASE : 0) : target) - vel) * Math.min(1, dt / (coasting ? 900 : target ? 1400 : 250));
        if (!target && !coasting && Math.abs(vel) < BASE * 0.03) vel = 0;  // settle fully
        if (Math.abs(vel) > 1e-5) {
          let lat = center[1];
          if (!held(now)) lat += (22 - lat) * Math.min(1, dt / 4000);  // drift back to a nice tilt
          center = [center[0] + vel * dt, lat];
          draw();
        }
      }
      requestAnimationFrame(spin);
    };
    requestAnimationFrame(spin);
    const spinBtn = $("#spin-toggle");
    function syncSpinBtn() {
      spinBtn.setAttribute("aria-pressed", userPaused);
      spinBtn.setAttribute("aria-label", userPaused ? "Start spinning" : "Stop spinning");
      spinBtn.title = userPaused ? "Start spinning" : "Stop spinning";
      spinBtn.innerHTML = userPaused ? "&#x25B6;" : "&#x275A;&#x275A;";
    }
    spinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      userPaused = !userPaused; syncSpinBtn();
      if (!userPaused) { lastTouch = 0; hovering = false; if (zoom > 1.6) flyTo([center[0], 22], 1, 900); }
    });
    syncSpinBtn();

    // Drag to spin, pinch / wheel to zoom, click to pick a country
    let dragVel = 0, dragT = 0, dragX = 0;
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
      touch(); cancelAnimationFrame(anim); flying = false; vel = 0; moved = false;
      dragVel = 0; dragT = performance.now(); dragX = e.offsetX;
      if (pointers.size === 1) dragFrom = { p: [e.offsetX, e.offsetY], c: center.slice() };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchFrom = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: zoom };
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) {
        if (picking && e.pointerType === "mouse") { const n = countryAt([e.offsetX, e.offsetY]); if (n !== hover) { hover = n; draw(); } }
        return;
      }
      pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pointers.size === 2 && pinchFrom) {
        const [a, b] = [...pointers.values()];
        setZoom(pinchFrom.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinchFrom.d);
        moved = true; return;
      }
      if (dragFrom) {
        const dx = e.offsetX - dragFrom.p[0], dy = e.offsetY - dragFrom.p[1];
        if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
        const k = 180 / Math.PI / (R0 * zoom);
        center = [dragFrom.c[0] - dx * k, Math.max(-80, Math.min(80, dragFrom.c[1] + dy * k))];
        const now = performance.now(), ddt = now - dragT;
        if (ddt > 0) dragVel = 0.6 * dragVel + 0.4 * (-(e.offsetX - dragX) * k / ddt);
        dragT = now; dragX = e.offsetX;
        draw();
      }
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchFrom = null;
      if (pointers.size === 1) { const p = [...pointers.values()][0]; dragFrom = { p, c: center.slice() }; }
      if (pointers.size === 0) {
        dragFrom = null; touch();
        if (moved && performance.now() - dragT < 80) vel = Math.max(-0.25, Math.min(0.25, dragVel)); // fling: let it glide
        if (!moved && picking) { const n = countryAt([e.offsetX, e.offsetY]); if (n) togglePick(n); }
      }
    };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      setZoom(zoom * Math.exp(-e.deltaY * 0.0022), [e.offsetX, e.offsetY]);
    }, { passive: false });
    canvas.addEventListener("dblclick", (e) => setZoom(zoom * 2, [e.offsetX, e.offsetY]));
    $("#zoom-in").addEventListener("click", () => flyTo(center, Math.min(MAXZ, zoom * 2), 450));
    $("#zoom-out").addEventListener("click", () => flyTo(center, Math.max(1, zoom / 2), 450));
    function countryAt(pt) {
      setProj();
      const lonlat = proj.invert(pt);
      if (!lonlat || !visible(lonlat)) return null;
      const f = G.hi.find((f) => d3.geoContains(f.g, lonlat));
      return f ? f.n : null;
    }

    // Controls: Everywhere | Domestic | International (+ its regions)
    const tabs = $("#map-tabs");
    const btn = (text, view, cls) => {
      const b = el("button", cls || "", text);
      b.type = "button"; b.dataset.view = view;
      b.addEventListener("click", () => zoomTo(view));
      return b;
    };
    const group = (title, ...buttons) => {
      const g = el("div", "map-group");
      if (title) g.append(el("span", "map-group-title", title));
      g.append(...buttons);
      return g;
    };
    const allAbroad = btn("All", "international");
    allAbroad.append(el("span", "only-narrow", " abroad"));   // titles are hidden on phones, so say it
    tabs.append(
      group("", btn("Everywhere", "all")),
      group("Domestic", btn(home, "domestic")),
      group("International", allAbroad, ...intlRegions.map((r) => btn(r, "r:" + r, "sub"))));
    tabs.querySelector('[data-view="all"]').setAttribute("aria-pressed", "true");
    const setHint = () => {
      $("#map-hint").textContent = picking ? "Tap any country to add it to your next three. Drag to spin, pinch to zoom."
        : "Drag to spin the globe, pinch or scroll to zoom. Tap a heart to see our photos from there.";
    };

    // Place lists, split into domestic and international
    const list = $("#map-places");
    [["Domestic", dom], ["International", intl]].forEach(([title, arr]) => {
      if (!arr.length) return;
      const box = el("div", "place-group");
      box.append(el("h3", "place-group-title", `${title} · ${arr.length} ${arr.length === 1 ? "place" : "places"}`));
      const row = el("div", "place-row");
      arr.forEach((pl) => {
        const b = el("button", "place-chip " + (isDomestic(pl) ? "dom" : "intl"));
        b.type = "button";
        b.append(el("span", "", pl.name), el("small", "", String(pl.photos.length)));
        b.addEventListener("click", () => openPlace(pl));
        row.append(b);
      });
      box.append(row);
      list.append(box);
    });

    /* ----- Her next three countries (kept on her device) ----- */
    const KEY = "our-story-next3";
    const names = new Set(G.hi.map((f) => f.n));
    let picks = [];
    try { picks = JSON.parse(localStorage.getItem(KEY) || "[]").filter((n) => names.has(n)).slice(0, 3); } catch {}
    let picking = false;
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch {} };
    const toast = (msg) => {
      const t = $("#map-toast"); t.textContent = msg; t.classList.add("show");
      clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2600);
    };
    function togglePick(name) {
      const i = picks.indexOf(name);
      if (i >= 0) picks.splice(i, 1);
      else if (visited.has(name)) { toast(`We've already been to ${name}! Pick somewhere new.`); return; }
      else if (picks.length >= 3) { toast("That's three! Tap one of your picks to swap it out."); return; }
      else { picks.push(name); toast(picks.length === 3 ? "Perfect. Those are our next three!" : `Added ${name}`); }
      save(); drawPicks();
    }
    function drawPicks() {
      wishPins.forEach((b) => b.remove());
      wishPins = picks.map((n, i) => {
        const b = el("button", "gwish");
        b.type = "button"; b.textContent = String(i + 1);
        b.setAttribute("aria-label", `Next adventure ${i + 1}: ${n}`);
        b._ll = G.labels[n] || [0, 0];
        b.addEventListener("click", () => { if (picking) togglePick(n); else toast(`Next adventure #${i + 1}: ${n}`); });
        pinBox.append(b);
        return b;
      });
      draw();
      const slots = $("#next3-slots");
      slots.replaceChildren();
      for (let i = 0; i < 3; i++) {
        const li = el("li", picks[i] ? "filled" : "");
        if (picks[i]) {
          const go = el("button", "slot-go", picks[i]);
          go.type = "button";
          go.addEventListener("click", () => { const c = G.labels[picks[i]]; if (c) { current = ""; flyTo(c, 3.5); } });
          const x = el("button", "slot-remove", "\u00d7");
          x.type = "button"; x.setAttribute("aria-label", "Remove " + picks[i]);
          x.addEventListener("click", () => togglePick(picks[i]));
          li.append(go, x);
        } else li.append(el("span", "", "Somewhere new"));
        slots.append(li);
      }
      $("#next3-send").disabled = !picks.length;
    }
    const sel = $("#next3-select");
    [...names].filter((n) => !visited.has(n)).sort().forEach((n) => {
      const o = el("option", "", n); o.value = n; sel.append(o);
    });
    sel.addEventListener("change", () => {
      const n = sel.value; sel.value = "";
      if (!n) return;
      togglePick(n);
      if (picks.includes(n) && G.labels[n]) { flyTo(G.labels[n], 3); }
    });
    $("#next3-mode").addEventListener("click", () => {
      picking = !picking;
      $("#next3-mode").setAttribute("aria-pressed", picking);
      $("#next3-mode").textContent = picking ? "Done choosing" : "Choose on the globe";
      wrap.classList.toggle("picking", picking);
      hover = null; setHint(); draw();
      if (picking) wrap.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    $("#next3-send").addEventListener("click", async () => {
      const text = `My next ${picks.length === 1 ? "adventure" : picks.length + " adventures"} with you: ` +
        picks.map((n, i) => `${i + 1}. ${n}`).join("  ") + "  \u2764\ufe0f";
      const note = $("#next3-note");
      if (story.sendTo) { // opens Messages addressed to Vraj (iPhone and Mac)
        location.href = `sms:${encodeURIComponent(story.sendTo)}&body=${encodeURIComponent(text)}`;
        note.textContent = "Opening Messages\u2026";
        return;
      }
      try {
        if (navigator.share) { await navigator.share({ text }); note.textContent = "Sent!"; return; }
      } catch (e) { if (e.name === "AbortError") return; }
      try { await navigator.clipboard.writeText(text); note.textContent = "Copied! Paste it in a message to " + story.him + "."; }
      catch { note.textContent = text; }
    });
    $("#next3-send").textContent = "Send my picks to " + story.him;

    setHint();
    drawPicks();
    const resize = () => { size(); render(); };
    window.addEventListener("resize", resize);
    new ResizeObserver(resize).observe(wrap);
    mapRefresh = resize;
    resize();
  }

  /* ---------- Lightbox ---------- */
  const lb = { list: [], i: 0, title: "" };
  function openLightbox(list, i, title) { lb.list = list; lb.i = i; lb.title = title || ""; $("#lightbox").hidden = false; showLb(); }
  function closeLightbox() { $("#lightbox").hidden = true; }
  function showLb() {
    const p = lb.list[lb.i];
    const img = $("#lb-img");
    img.removeAttribute("src");
    photoUrl(p).then((url) => { if (lb.list[lb.i] === p) img.src = url; });
    img.alt = p.caption || "";
    $("#lb-caption").textContent = p.caption || "";
    $("#lb-count").textContent = (lb.title ? lb.title + "  ·  " : "") + `${lb.i + 1} / ${lb.list.length}`;
  }
  function step(d) { lb.i = (lb.i + d + lb.list.length) % lb.list.length; showLb(); }
  $(".lb-close").addEventListener("click", closeLightbox);
  $(".lb-prev").addEventListener("click", () => step(-1));
  $(".lb-next").addEventListener("click", () => step(1));
  $("#lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") closeLightbox(); });
  document.addEventListener("keydown", (e) => {
    if ($("#lightbox").hidden) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
  });
  let touchX = null;
  $("#lightbox").addEventListener("touchstart", (e) => (touchX = e.touches[0].clientX), { passive: true });
  $("#lightbox").addEventListener("touchend", (e) => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    touchX = null;
  });

  /* ---------- Start ---------- */
  async function unlockWith(k) {
    key = k;
    return loadStory();
  }

  async function start() {
    if (!MODE.encrypted) { render(window.STORY); return; }

    const saved = localStorage.getItem(REMEMBER_KEY);
    if (saved) {
      try {
        const k = await crypto.subtle.importKey("raw", fromB64(saved), "AES-GCM", true, ["decrypt"]);
        render(await unlockWith(k));
        return;
      } catch { localStorage.removeItem(REMEMBER_KEY); }
    }

    $("#lock").hidden = false;
    $("#lock-hint").textContent = MODE.hint || "";
    $("#lock-input").focus();
    $("#lock-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("#lock-btn");
      btn.disabled = true;
      $("#lock-error").textContent = "";
      try {
        const k = await deriveKey($("#lock-input").value);
        const story = await unlockWith(k);
        if ($("#lock-remember").checked) {
          localStorage.setItem(REMEMBER_KEY, toB64(await crypto.subtle.exportKey("raw", k)));
        }
        render(story);
      } catch (err) {
        console.warn(err);
        $("#lock-error").textContent = "That's not it. Try again, my love.";
        const card = $(".lock-card");
        card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
      } finally {
        btn.disabled = false;
      }
    });
  }
  start();
})();
