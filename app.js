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
    const res = await fetch(url, url === "story.bin" ? { cache: "no-cache" } : undefined);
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
    const safe = (name, fn) => { try { fn(); } catch (e) { console.error("Section failed:", name, e); } };
    if (window.SITE_BUILD && document.documentElement.dataset.build !== window.SITE_BUILD) {
      // the page and its scripts come from different updates: reload once to get a matching set
      if (!sessionStorage.getItem("our-story-reloaded")) { sessionStorage.setItem("our-story-reloaded", "1"); location.reload(); return; }
    }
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
    safe("quiz", () => { const qz = quizBlock(story.quiz, "us"); const host = $("#us-quiz"); if (qz && host) host.replaceChildren(qz); });

    const L = story.letter || {};
    const paras = (L.paragraphs || []).filter((p) => p && !/^\s*\[placeholder\]/i.test(p));
    L.paragraphs = paras;
    const letterWrap = document.querySelector(".letter-wrap");
    if (letterWrap) letterWrap.hidden = !paras.length;   // no letter yet: show nothing rather than filler
    $("#letter-greeting").textContent = L.greeting || "";
    $("#letter-body").replaceChildren(...(L.paragraphs || []).map((p) => el("p", "", p)));
    $("#letter-signoff").textContent = L.signoff || "";
    $("#letter-signature").textContent = L.signature || "";

    // Each section on its own: if one breaks (say an old cached page after an update), the rest still opens.
    safe("map", () => renderMap(story));
    safe("numbers", () => renderNumbers(story));
    safe("relive", () => renderRelive(story));
    safe("dates", () => renderDates(story));
    safe("race", () => renderRace(story));
    safe("motion", () => setupMotion());
    safe("tabs", () => setupTabs());
    safe("countdown", () => startCountdown(story));
    safe("petals", () => makePetals());
    safe("glass", () => glassify());
    safe("reveal", () => document.querySelectorAll(".reveal").forEach((n) => reveal.observe(n)));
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
  /* ---------- Motion: things rise in as they scroll into view ---------- */
  const riser = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const n = e.target, sib = n.parentElement ? [...n.parentElement.children].filter((c) => c.classList.contains("rise")) : [];
      n.style.transitionDelay = Math.min(sib.indexOf(n), 6) * 60 + "ms";   // gentle stagger inside a group
      n.classList.add("in");
      riser.unobserve(n);
    });
  }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
  function markRise() {
    const sel = [".moment", ".next-card", ".glance-month", ".agenda-row", ".race-card", ".rp-race", ".still", ".number-tile",
      ".place-chip", ".next3", ".race-hero", ".film", ".golden-banner", ".countdown-grid > div", ".letter"].join(",");
    document.querySelectorAll(sel).forEach((n) => { if (!n.classList.contains("rise")) { n.classList.add("rise"); riser.observe(n); } });
  }
  function setupMotion() {
    markRise();
    const bar = $("#progress"), hero = document.querySelector(".hero");
    let ticking = false;
    const onScroll = () => {
      if (ticking) return; ticking = true;
      requestAnimationFrame(() => {
        const h = document.documentElement.scrollHeight - innerHeight;
        if (bar) bar.style.transform = `scaleX(${h > 0 ? scrollY / h : 0})`;
        if (hero && scrollY < innerHeight * 1.2) hero.style.setProperty("--py", (scrollY * 0.25).toFixed(1) + "px");
        ticking = false;
      });
    };
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    document.body.classList.add("motion-ready");
  }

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

  /* ---------- Our dates: a calendar that works every year ---------- */
  const KIND = {
    ours: { name: "Our anniversaries" }, birthday: { name: "Birthdays" },
    holiday: { name: "Holidays" }, festival: { name: "Festivals (dates change each year)" },
  };
  let datesTimer = null, datesDay = null, datesStory = null;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !datesStory) return;
    const t = new Date(); t.setHours(0, 0, 0, 0);
    if (+t !== datesDay) renderDates(datesStory);
  });
  function renderDates(story) {
    datesStory = story;
    // fixed days: "date": "YYYY-MM-DD" (first time, years count up) or "MM-DD"
    // festivals that move: "usually", "months", "known": {"2027": ["start", "end"]} (shown as estimates)
    const src = (story.dates || []).filter((d) => d.label && (d.date || d.months));
    if (!src.length) return;
    document.querySelector('.tabs [data-tab="dates"]').hidden = false;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    $("#golden").hidden = true;
    $("#golden").classList.remove("is-today");
    // if the page stays open past midnight (or wakes up on a new day), redraw for the new day
    clearTimeout(datesTimer);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    datesTimer = setTimeout(() => renderDates(story), Math.min(tomorrow - Date.now() + 1000, 2 ** 31 - 1));
    datesDay = +today;
    const DAY = 86400000;
    const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString("en-US", { month: "long" }));
    const D = (iso) => new Date(iso + "T00:00:00");
    const fmt = (dt, o) => dt.toLocaleDateString("en-US", o);
    const short = (dt) => fmt(dt, { month: "short", day: "numeric" });
    const ordinal = (n) => { const v = n % 100; return n + (["th", "st", "nd", "rd"][(v - 20) % 10] || ["th", "st", "nd", "rd"][v] || "th"); };
    const evs = src.map((d, idx) => {
      const m = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(d.date || "");
      return { ...d, idx, kind: KIND[d.kind] ? d.kind : "ours", y: m && m[1] ? +m[1] : null, m: m ? +m[2] : null, day: m ? +m[3] : null };
    });
    // next time each one comes around: {start, end, est}
    const nextOf = (e) => {
      if (e.m) {
        for (let yr = today.getFullYear(); yr <= today.getFullYear() + 1; yr++) {
          if (e.y && yr < e.y) continue;
          const d = new Date(yr, e.m - 1, e.day);
          if (d >= today) return { start: d, end: d, est: false };
        }
        return null;
      }
      const k = Object.values(e.known || {}).map((r) => ({ start: D(r[0]), end: D(r[r.length - 1]), est: true }))
        .filter((r) => r.end >= today).sort((x, y) => x.start - y.start);
      return k[0] || null;
    };
    // festivals whose upcoming dates aren't filled in yet still show roughly where they fall
    const lastKnown = (e) => {
      const k = Object.values(e.known || {}).map((r) => ({ start: D(r[0]), end: D(r[r.length - 1]), est: true })).sort((x, y) => y.start - x.start);
      return k[0] || null;
    };
    const what = (e, when) => {            // "6th anniversary", "Golden birthday", ...
      if (!e.y) return e.kind === "festival" ? (e.days ? `${e.days} days` : "") : "";
      const n = when.getFullYear() - e.y;
      if (e.kind === "birthday") return e.golden === when.getFullYear() ? "Golden birthday" : `${ordinal(n)} birthday`;
      return n === 0 ? "The day itself" : `${ordinal(n)} ${e.unit || "anniversary"}`;
    };
    const rel = (d, end) => {
      const n = Math.round((d - today) / DAY);
      if (n < 0 && end) { const total = Math.round((end - d) / DAY) + 1; return `Happening now · day ${1 - n} of ${total}`; }
      return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`;
    };
    const isNow = (r) => r && r.start <= today && r.end >= today;
    const range = (r) => +r.start === +r.end ? short(r.start) : `${short(r.start)} – ${short(r.end)}`;
    const items = evs.map((e) => ({ e, next: nextOf(e) }));
    const upcoming = items.filter((x) => x.next).sort((x, y) => x.next.start - y.next.start);

    // golden birthday banner
    const gold = upcoming.find((x) => x.e.golden && x.next.start.getFullYear() === x.e.golden);
    if (gold) {
      $("#golden-text").textContent = gold.e.goldenText || "Golden birthday";
      const today0 = isNow(gold.next);
      $("#golden-text").textContent = today0 ? "Today is your golden birthday: 29 on the 29th" : (gold.e.goldenText || "Golden birthday");
      $("#golden-when").textContent = `${rel(gold.next.start)} · ${fmt(gold.next.start, { month: "long", day: "numeric", year: "numeric" })}`;
      $("#golden").classList.toggle("is-today", today0);
      $("#golden").hidden = false;
    }

    // next up: the three closest
    const nu = $("#next-up"); nu.replaceChildren();
    upcoming.filter((x) => !(gold && x === gold)).slice(0, 3).forEach(({ e, next }, i) => {
      const now = isNow(next);
      const c = el("div", `next-card kind-${e.kind}` + (i === 0 ? " first" : "") + (now ? " is-today" : ""));
      if (now) c.append(el("span", "next-confetti", "\u2726 \u2665 \u2726"));
      c.append(el("span", "next-when", rel(next.start, next.end)), el("span", "next-label", e.label),
        el("span", "next-date", (next.est ? "About " : "") + fmt(next.start, { weekday: "short", month: "short", day: "numeric" }) + (+next.start !== +next.end ? " – " + short(next.end) : "")));
      const w = what(e, next.start); if (w) c.append(el("span", "next-what", w));
      nu.append(c);
    });

    // legend
    const used = new Set(evs.map((e) => e.kind));
    const lg = $("#date-legend"); lg.replaceChildren();
    Object.keys(KIND).filter((k) => used.has(k)).forEach((k) => {
      const s = el("span", `legend-item kind-${k}`); s.append(el("i"), document.createTextNode(KIND[k].name)); lg.append(s);
    });

    // which days light up in a generic year (estimates use the next known year)
    const byDay = new Map();   // "m-d" -> [{e, est}]
    const put = (m, d, e, est) => { const k = `${m}-${d}`; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push({ e, est }); };
    items.forEach(({ e, next }) => {
      if (e.m) put(e.m, e.day, e, false);
      else if (next || lastKnown(e)) for (let r = next || lastKnown(e), t = +r.start; t <= +r.end; t += DAY) { const d = new Date(t); put(d.getMonth() + 1, d.getDate(), e, true); }
    });

    // the point of this tab: there is always something coming
    const marked = byDay.size;
    const monthsWith = new Set([...byDay.keys()].map((k) => +k.split("-")[0])).size;
    const first = upcoming[0];
    const lede = first && isNow(first.next)
      ? `Today is one of them. ${marked} days to celebrate every year, across ${monthsWith} months.`
      : `${marked} days to celebrate every year, across ${monthsWith} months. The next one is ${first ? rel(first.next.start).toLowerCase() : "coming"}.`;
    $("#dates-lede").textContent = lede;
    // year at a glance: 12 tiles that name what's in each month; tap one to open it below
    const glance = $("#glance"); glance.replaceChildren();
    const inMonth = (mo) => {
      const rows = [];
      items.forEach(({ e, next }) => {
        const r = e.m ? null : (next || lastKnown(e));
        if (e.m === mo) rows.push({ e, next, day: e.day, est: false });
        else if (!e.m && r && r.start.getMonth() + 1 === mo) rows.push({ e, next, day: r.start.getDate(), est: true });
        else if (!e.m && !r && e.months[0] === mo) rows.push({ e, next, day: 0, est: true });
      });
      return rows.sort((x, y) => x.day - y.day);
    };
    const tiles = [];
    for (let mo = 1; mo <= 12; mo++) {
      const rows = inMonth(mo);
      const card = el("button", "glance-month" + (mo === today.getMonth() + 1 ? " now" : "") + (rows.length ? "" : " quiet")); card.type = "button";
      card.setAttribute("role", "tab");
      card.setAttribute("aria-label", `${MONTHS[mo - 1]}: ${rows.length ? rows.map((r) => r.e.label).join(", ") : "nothing marked"}`);
      const head = el("span", "gl-head");
      head.append(el("span", "glance-name", MONTHS[mo - 1]));
      if (mo === today.getMonth() + 1) head.append(el("span", "gl-now", "Now"));
      else if (rows.length) head.append(el("span", "gl-n", String(rows.length)));
      card.append(head);
      if (rows.length) {
        const ul = el("span", "gl-list");
        rows.slice(0, 3).forEach(({ e, day, est }) => {
          const li = el("span", `gl-item kind-${e.kind}` + (e.golden ? " golden" : ""));
          li.append(el("span", "gl-day", day ? (est ? "~" : "") + day : "~"), el("span", "gl-label", e.label + (e.days ? ` · ${e.days} nights` : "")));
          ul.append(li);
        });
        if (rows.length > 3) ul.append(el("span", "gl-more", `+${rows.length - 3} more`));
        const chips = el("span", "gl-chips");
        rows.forEach(({ e, day, est }) => chips.append(el("span", `gl-chip kind-${e.kind}` + (e.golden ? " golden" : ""), day ? (est ? "~" : "") + day : "~")));
        card.append(chips);
        card.append(ul);
        const bar = el("span", "gl-bar");
        rows.forEach(({ e }) => { const seg = el("i", `kind-${e.kind}`); bar.append(seg); });
        card.append(bar);
      } else card.append(el("span", "gl-quiet", "A quiet month, just us"));
      card.addEventListener("click", () => selectMonth(mo, true));
      tiles.push(card);
      glance.append(card);
    }

    // month by month
    const ag = $("#agenda"); ag.replaceChildren();
    for (let mo = 1; mo <= 12; mo++) {
      const rows = [];
      items.forEach(({ e, next }) => {
        if (e.m === mo) rows.push({ e, next, sortDay: e.day });
        else if (!e.m) {
          const startsHere = next && next.start.getMonth() + 1 === mo;
          if (startsHere || (!next && e.months[0] === mo)) rows.push({ e, next, sortDay: next ? next.start.getDate() : 0 });
        }
      });
      const sec = el("section", "agenda-month" + (mo === today.getMonth() + 1 ? " now" : "") + (rows.length ? "" : " empty"));
      sec.id = "agenda-" + mo;
      sec.append(el("h4", "agenda-name", MONTHS[mo - 1]));
      if (!rows.length) { sec.append(el("p", "agenda-none", "A quiet month, just us")); ag.append(sec); continue; }
      const ul = el("ul", "agenda-list");
      rows.sort((x, y) => x.sortDay - y.sortDay).forEach(({ e, next }) => {
        const li = el("li", `agenda-row kind-${e.kind}` + (isNow(next) ? " is-today" : ""));
        const date = el("div", "agenda-date");
        if (e.m) date.append(el("span", "ad-day", String(e.day)), el("span", "ad-mon", MONTHS[e.m - 1].slice(0, 3)));
        else {
          date.classList.add("est");
          date.append(el("span", "ad-day", next ? range(next).replace(/[A-Za-z]{3} /g, "") : "~"),
            el("span", "ad-mon", next ? "est." : ""));
        }
        const body = el("div", "agenda-body");
        const title = el("div", "agenda-title");
        title.append(el("span", "agenda-label", e.label), el("span", `kind-pill kind-${e.kind}`, { ours: "Anniversary", birthday: "Birthday", holiday: "Holiday", festival: "Festival" }[e.kind]));
        body.append(title);
        const sub = e.m ? [e.note, e.y && e.kind !== "birthday" ? `since ${e.y}` : ""].filter(Boolean).join(" · ") : e.usually;
        if (sub) body.append(el("span", "agenda-sub", sub));
        if (!e.m && next) body.append(el("span", "agenda-est", `Estimated for ${next.start.getFullYear()}: ${range(next)}${e.days ? ` (${e.days} days)` : ""}. Exact dates change every year.`));
        const side = el("div", "agenda-side");
        if (next) {
          const w = what(e, next.start);
          if (w && e.m) side.append(el("span", "as-what", w));
          side.append(el("span", "as-when", rel(next.start, next.end)), el("span", "as-date", (next.est ? "about " : "") + fmt(next.start, { month: "short", day: "numeric", year: "numeric" })));
        }
        li.append(date, body, side);
        ul.append(li);
      });
      sec.append(ul);
      ag.append(sec);
    }

    // the open month
    let selMonth = null;
    function selectMonth(mo, user) {
      selMonth = ((mo - 1 + 12) % 12) + 1;
      tiles.forEach((t, i) => { t.classList.toggle("sel", i + 1 === selMonth); t.setAttribute("aria-selected", i + 1 === selMonth); });
      ag.querySelectorAll(".agenda-month").forEach((sec) => {
        const on = sec.id === "agenda-" + selMonth;
        sec.classList.toggle("sel", on);
        if (on) { sec.classList.remove("swap"); void sec.offsetWidth; sec.classList.add("swap"); }
      });
      const n = inMonth(selMonth).length;
      $("#md-name").textContent = MONTHS[selMonth - 1];
      $("#md-count").textContent = n ? `${n} ${n === 1 ? "celebration" : "celebrations"}` : "Nothing marked";
      if (user) {
        const box = $("#month-detail").getBoundingClientRect();
        if (box.top > innerHeight * 0.7 || box.top < 70) $("#month-detail").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    $("#md-prev").onclick = () => selectMonth(selMonth - 1);
    $("#md-next").onclick = () => selectMonth(selMonth + 1);
    // open on this month, or the month of the next celebration if this one is quiet
    const startMo = inMonth(today.getMonth() + 1).length || !upcoming[0] ? today.getMonth() + 1 : upcoming[0].next.start.getMonth() + 1;
    selectMonth(startMo);
  }

  /* ---------- Race day: the F1 gift ---------- */
  function renderRace(story) {
    const R = story.race;
    if (!R) return;
    document.querySelector('.tabs [data-tab="race"]').hidden = false;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const D = (iso) => new Date(iso + "T00:00:00");
    const fmt = (dt, o) => dt.toLocaleDateString("en-US", o);
    const span = (a, b) => {
      const A = D(a), B = D(b);
      return A.getMonth() === B.getMonth()
        ? `${fmt(A, { month: "short" })} ${A.getDate()}–${B.getDate()}`
        : `${fmt(A, { month: "short", day: "numeric" })} – ${fmt(B, { month: "short", day: "numeric" })}`;
    };
    const box = $("#race"); box.replaceChildren();

    const hero = el("div", "race-hero");
    hero.append(el("div", "checker"));
    hero.append(el("p", "race-kicker", R.kicker || ""));
    const h = el("h2", "race-title", R.title || ""); h.id = "race-title"; hero.append(h);
    hero.append(el("p", "race-promise", R.promise || ""));
    // the ticket (original artwork, no logos)
    const t = el("div", "ticket");
    const tl = el("div", "ticket-main");
    tl.append(el("span", "ticket-small", "Admit two"), el("span", "ticket-big", "Grand Prix 2027"),
      el("span", "ticket-row", "Guest: Foram · Plus one: Vraj"), el("span", "ticket-row", "Race: to be announced"));
    const tr = el("div", "ticket-stub");
    tr.append(el("span", "ticket-small", "Seat"), el("span", "ticket-seat", "Next to me"));
    t.append(tl, tr);
    hero.append(t);
    if (R.favorite) hero.append(el("p", "race-fav", R.favorite));
    box.append(hero);

    const fc = R.firstChoice;
    if (fc) {
      const c = el("div", "race-card first-choice");
      c.append(el("span", "rc-kicker", "First choice"), el("h3", "rc-name", fc.name),
        el("span", "rc-meta", `${fc.place} · ${span(fc.start, fc.end)}, ${D(fc.start).getFullYear()}`));
      if (fc.why) c.append(el("p", "rc-why", fc.why));
      if (fc.status) c.append(el("p", "rc-status", fc.status));
      box.append(c);
    }

    if (R.seasonStart) {
      const n = Math.round((D(R.seasonStart) - today) / 86400000);
      if (n > 0) {
        const s = el("p", "race-season");
        s.append(el("b", "", n.toLocaleString("en-US")), document.createTextNode(` days until the 2027 season starts in ${(R.races && R.races[0] && R.races[0].name) || "Bahrain"}`));
        box.append(s);
      }
    }

    // her shortlist
    if (R.races && R.races.length) {
      const KEY = "our-story-races";
      let picks = [];
      try { picks = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch {}
      const wrap = el("div", "race-pick");
      wrap.append(el("h3", "rp-title", "Which ones would you love?"),
        el("p", "rp-sub", "Tap the races you'd want to see. Pick as many as you like, then send them to me."));
      const nSprint = R.races.filter((r) => r.sprint).length;
      if (nSprint) {
        const key = el("p", "rp-key");
        key.append(el("span", "rp-sprint", "Sprint"), document.createTextNode(` weekends have an extra short race on Saturday (${nSprint} in 2027)`));
        wrap.append(key);
      }
      const grid = el("ul", "rp-grid");
      const sendBtn = el("button", "rp-send", "Send my picks to Vraj"); sendBtn.type = "button";
      const note = el("p", "rp-note");
      const sync = () => { sendBtn.disabled = !picks.length; wrap.classList.toggle("has-picks", picks.length > 0); sendBtn.textContent = picks.length ? `Send my ${picks.length} pick${picks.length > 1 ? "s" : ""} to Vraj` : "Send my picks to Vraj"; };
      R.races.forEach((r) => {
        const li = el("li");
        const b = el("button", "rp-race" + (fc && r.start === fc.start ? " fc" : "")); b.type = "button";
        b.setAttribute("aria-pressed", picks.includes(r.name));
        const past = D(r.end) < today;
        if (past) b.disabled = true;
        b.append(el("span", "rp-heart", "\u2665"), el("span", "rp-name", r.name), el("span", "rp-place", r.place), el("span", "rp-date", span(r.start, r.end)));
        if (r.sprint) { b.classList.add("sprint"); b.append(el("span", "rp-sprint", "Sprint")); }
        b.addEventListener("click", () => {
          picks = picks.includes(r.name) ? picks.filter((x) => x !== r.name) : [...picks, r.name];
          b.setAttribute("aria-pressed", picks.includes(r.name));
          try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch {}
          sync();
        });
        li.append(b); grid.append(li);
      });
      sendBtn.addEventListener("click", async () => {
        const order = R.races.map((r) => r.name).filter((n) => picks.includes(n));
        const text = `My F1 2027 picks: ${order.join(", ")}`;
        if (story.notifyEmail) {
          sendBtn.disabled = true; note.textContent = "Sending\u2026";
          const ok = await emailPicks(story, `${story.her}'s F1 2027 picks`, order.join(", "));
          sendBtn.disabled = false;
          if (ok) { note.textContent = `Sent! ${story.him} will get your picks by email.`; return; }
          note.textContent = "Couldn't send by email, so here's another way.";
        }
        if (story.sendTo) { location.href = `sms:${story.sendTo}&body=${encodeURIComponent(text)}`; return; }
        try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e.name === "AbortError") return; }
        try { await navigator.clipboard.writeText(text); note.textContent = "Copied. Paste it in a message to Vraj."; }
        catch { note.textContent = text; }
      });
      sync();
      const actions = el("div", "rp-actions"); actions.append(sendBtn, note);
      wrap.append(grid, actions);
      box.append(wrap);
      const tq = quizBlock(R.trivia, "race"); if (tq) box.append(tq);
    }
  }

  /* ---------- Email Vraj her picks (FormSubmit; the address lives only in the encrypted story) ---------- */
  async function emailPicks(story, subject, text) {
    if (!story.notifyEmail) return false;
    try {
      const res = await fetch("https://formsubmit.co/ajax/" + encodeURIComponent(story.notifyEmail), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ _subject: subject, _template: "box", _captcha: "false", from: story.her, picks: text }),
      });
      const j = await res.json().catch(() => ({}));
      return res.ok && String(j.success) !== "false";
    } catch (e) { console.warn(e); return false; }
  }

  /* ---------- Trivia (shared by Race day and Our journey) ---------- */
  function quizBlock(cfg, theme) {
    const qs = (cfg && cfg.questions || []).filter((q) => q.q && q.options && q.options.length > 1);
    if (!qs.length) return null;
    const box = el("section", `quiz quiz-${theme}`);
    const launch = el("button", "quiz-launch"); launch.type = "button";
    const lt = el("span", "ql-text");
    lt.append(el("span", "ql-kicker", `${qs.length} questions`), el("span", "ql-title", cfg.title || "Trivia"), el("span", "ql-intro", cfg.intro || ""));
    launch.append(lt, el("span", "ql-go", "Play"));
    const stage = el("div", "quiz-stage"); stage.hidden = true;
    box.append(launch, stage);
    let i = 0, score = 0;
    const dots = () => { const d = el("div", "quiz-dots"); qs.forEach((_, k) => d.append(el("i", k < i ? "done" : k === i ? "cur" : ""))); return d; };
    function show() {
      stage.replaceChildren();
      const card = el("div", "quiz-card");
      const head = el("div", "quiz-head");
      head.append(el("span", "quiz-count", `${i + 1} / ${qs.length}`), dots());
      const q = qs[i];
      card.append(head, el("h4", "quiz-q", q.q));
      const opts = el("div", "quiz-opts");
      const after = el("div", "quiz-after"); after.hidden = true;
      q.options.forEach((o, k) => {
        const b = el("button", "quiz-opt", o); b.type = "button";
        b.addEventListener("click", () => {
          if (opts.classList.contains("answered")) return;
          opts.classList.add("answered");
          const right = k === q.answer;
          if (right) score++;
          b.classList.add(right ? "right" : "wrong");
          opts.children[q.answer].classList.add("right");
          after.append(el("p", "quiz-verdict " + (right ? "yes" : "no"), right ? "Yes!" : `Not quite. The answer is ${q.options[q.answer]}.`));
          if (q.fact) after.append(el("p", "quiz-fact", q.fact));
          if (q.photo) {
            const img = el("img", "quiz-photo"); img.alt = "";
            photoUrl(q.photo).then((u) => { img.src = u; img.onload = () => img.classList.add("in"); }).catch(console.error);
            img.addEventListener("click", () => openLightbox([q.photo], 0, ""));
            after.append(img);
          }
          const next = el("button", "quiz-next", i + 1 < qs.length ? "Next question" : "See my score"); next.type = "button";
          next.addEventListener("click", () => { i++; i < qs.length ? show() : finish(); });
          after.append(next);
          after.hidden = false;
        });
        opts.append(b);
      });
      card.append(opts, after);
      card.classList.add("swap");
      stage.append(card);
    }
    function finish() {
      stage.replaceChildren();
      const card = el("div", "quiz-card quiz-end swap");
      const pct = score / qs.length;
      card.append(el("span", "quiz-score", `${score}/${qs.length}`),
        el("p", "quiz-end-text", pct === 1 ? "Perfect score." : pct >= .75 ? "So close to perfect." : pct >= .5 ? "Not bad at all." : "We'll call that a warm-up lap."));
      const again = el("button", "quiz-next", "Play again"); again.type = "button";
      again.addEventListener("click", () => { i = 0; score = 0; show(); });
      card.append(again);
      stage.append(card);
    }
    launch.addEventListener("click", () => {
      const open = stage.hidden;
      stage.hidden = !open; box.classList.toggle("open", open);
      launch.querySelector(".ql-go").textContent = open ? "Close" : "Play";
      if (open && !stage.firstChild) show();
    });
    return box;
  }

  /* ---------- Glass: group each tab into a few frosted panels ---------- */
  function glassify() {
    if (document.body.classList.contains("glass")) return;
    document.body.classList.add("glass");
    const bg = el("div", "glass-bg"); bg.setAttribute("aria-hidden", "true");
    bg.append(el("i"), el("i"), el("i"));
    document.body.prepend(bg);
    const wrap = (host, from, to) => {
      if (!host) return;
      const kids = [...host.children];
      const a = kids.findIndex((k) => k.matches(from)), z = to ? kids.findIndex((k) => k.matches(to)) : a;
      if (a < 0 || z < a) return;
      const panel = el("div", "gpanel");
      host.insertBefore(panel, kids[a]);
      kids.slice(a, z + 1).forEach((k) => panel.append(k));
      return panel;
    };
    const dates = $("#dates");
    wrap(dates, ".section-kicker", "#next-up");
    const yr = wrap(dates, "#date-legend", "#month-detail");
    if (yr) { const h = yr.querySelector(".dates-sub"); if (h) h.className = "gpanel-title"; }
    wrap($("#race"), ".race-card", ".race-season");
    wrap($("#journey"), ".section-title", "#map-hint");
    ["#next3", "#numbers", "#story", ".relive", "#countdown", "#race .race-pick"].forEach((sel) => { const n = document.querySelector(sel); if (n) n.classList.add("gpanel"); });
  }

  const TABS = ["map", "journey", "relive", "dates", "race", "letter"];
  // sliding pill under the active tab
  function moveInk() {
    const nav = $("#tabs"), ink = $("#tab-ink"), b = nav && nav.querySelector('[aria-selected="true"]');
    if (!b || !ink) return;
    ink.style.width = b.offsetWidth + "px";
    ink.style.transform = `translateX(${b.offsetLeft}px)`;
    ink.style.height = b.offsetHeight + "px";
    ink.style.top = b.offsetTop + "px";
    ink.classList.add("ready");
    const l = b.offsetLeft - nav.clientWidth / 2 + b.offsetWidth / 2;   // keep it in view on phones
    if (nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: l, behavior: "smooth" });
  }
  window.addEventListener("resize", () => requestAnimationFrame(moveInk));
  let currentTab = null;
  function showTab(name, scroll) {
    if (!TABS.includes(name)) name = "map";
    const doc = document;
    if (currentTab && currentTab !== name && doc.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const target = name;
      currentTab = name;
      doc.startViewTransition(() => applyTab(target, scroll));
      return;
    }
    currentTab = name;
    applyTab(name, scroll);
  }
  function applyTab(name, scroll) {
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
    document.querySelectorAll(".tab-panel").forEach((p) => (p.hidden = p.dataset.panel !== name));
    if (name === "map") requestAnimationFrame(mapRefresh);
    if (name === "relive") reliveOpen(); else reliveClose();
    requestAnimationFrame(moveInk);
    document.querySelectorAll(`[data-panel="${name}"] .rise:not(.in)`).forEach((n) => riser.observe(n));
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
        : "Drag to spin \u00b7 tap a heart to see our photos";
    };

    // Place lists, split into domestic and international
    const list0 = $("#map-places");
    const more = el("details", "places-more");
    more.append(el("summary", "", `See all ${dom.length + intl.length} places`));
    const list = el("div", "places-inner");
    more.append(list); list0.append(more);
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
      if (story.notifyEmail) {
        const btn = $("#next3-send");
        btn.disabled = true; note.textContent = "Sending\u2026";
        const ok = await emailPicks(story, `${story.her}'s next three places`, text);
        btn.disabled = false;
        if (ok) { note.textContent = `Sent! ${story.him} will get your picks by email.`; return; }
        note.textContent = "Couldn't send by email, so here's another way.";
      }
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
        const story = await unlockWith(k);
        render(story);
        return;
      } catch (e) {
        // forget the saved key only if it really no longer opens the story
        if (e && e.name === "OperationError") localStorage.removeItem(REMEMBER_KEY);
        else console.error(e);
      }
    }

    $("#lock").hidden = false;
    $("#lock-hint").textContent = MODE.hint || "";
    $("#lock-input").focus();
    $("#lock-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("#lock-btn");
      btn.disabled = true;
      $("#lock-error").textContent = "";
      let k, story;
      try {
        k = await deriveKey($("#lock-input").value);
        story = await unlockWith(k);
      } catch (err) {
        console.warn(err);
        const wrong = err && err.name === "OperationError";   // AES-GCM says the key doesn't fit
        $("#lock-error").textContent = wrong ? "That's not it. Try again, my love."
          : "Couldn't load the page. Check the connection, refresh, and try again.";
        const card = $(".lock-card");
        card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
        btn.disabled = false;
        return;
      }
      btn.disabled = false;
      try {
        if ($("#lock-remember").checked) localStorage.setItem(REMEMBER_KEY, toB64(await crypto.subtle.exportKey("raw", k)));
      } catch (e) { console.error(e); }
      render(story);
    });
  }
  start();
})();
