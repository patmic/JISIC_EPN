/* Votación temática JISIC 2027 — UI + mapa de calor HUD (sin dependencias) */
(function(){
  "use strict";

  const $  = (s, r) => (r || document).querySelector(s);
  const API = p => new URL("../../../../api/votacion/" + p, location.href).href;
  const BACKEND = String(window.JISIC_VOTE_API || "").trim();   // URL de Google Apps Script (modo sin servidor)
  const ERR_STATUS = { already_voted:409, closed:403, upcoming:403, rate_limited:429, bad_request:400, busy:429 };
  const REDUCED = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  const COLORS = { a:"#9dff32", b:"#35e0ff", c:"#b18cff", d:"#ffb454" };
  const RGB = {};  Object.keys(COLORS).forEach(k => { const h = COLORS[k]; RGB[k] = [1,3,5].map(i => parseInt(h.substr(i,2),16)); });
  const LETTER = { a:"A", b:"B", c:"C", d:"D" };
  const FALLBACK = [
    { id:"a", label:"El poder de crear con IA", votes:0, pct:0 },
    { id:"b", label:"Cuando las ideas cobran vida con IA", votes:0, pct:0 },
    { id:"c", label:"IA que construye, tecnologías que transforman", votes:0, pct:0 },
    { id:"d", label:"Uniendo talento, IA e Industria", votes:0, pct:0 }
  ];

  const vt = $("#vt");
  const S = { data:null, sel:null, seen:new Set(), firstLoad:true, filter:"all", offset:0, t0:Date.now(), failures:0, mine:null, mineChecked:false };
  let memTok = null;

  /* ───────────── utilidades ───────────── */
  function rand(){ const a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a); return Array.from(a, b => b.toString(16).padStart(2,"0")).join(""); }
  const TOKEN_KEY = "jisic_vote_token";
  function cookieTok(){ const m = document.cookie.match(/(?:^|;\s*)jisic_vt=([A-Za-z0-9]{16,64})/); return m ? m[1] : null; }
  function token(){
    let t = null;
    try { t = localStorage.getItem(TOKEN_KEY); } catch(e){}
    if (!t || t.length < 16 || t.length > 64) t = cookieTok();
    if (!t || t.length < 16) t = memTok || rand();
    memTok = t;
    try { localStorage.setItem(TOKEN_KEY, t); } catch(e){}
    try { document.cookie = "jisic_vt=" + t + "; Max-Age=31536000; Path=/; SameSite=Lax"; } catch(e){}
    return t;
  }
  const p2 = n => String(n).padStart(2,"0");
  const fmt = n => n.toLocaleString("es-EC");
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const nowMs = () => Date.now() + S.offset;
  function tween(el, to, ms){
    if (!el) return;
    const from = parseFloat(el.dataset.v || "0"); el.dataset.v = to;
    if (REDUCED || from === to){ el.textContent = fmt(to); return; }
    const t0 = performance.now();
    (function step(t){ const k = Math.min(1, (t - t0) / (ms || 700)), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); })(t0);
  }
  function toast(msg, err){
    const t = $("#vtToast"); t.textContent = msg; t.className = "vt-toast" + (err ? " err" : ""); t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 3800);
  }
  function setMsg(txt, cls){ const m = $("#vtMsg"); m.textContent = txt; m.className = "vt-msg" + (cls ? " " + cls : ""); }

  /* ───────────── CLÚSTER TEMÁTICO (mapa de calor de votos) ───────────── */
  const HudMap = (function(){
    const box = $("#vtMapBox"), cv = $("#vtMap"), ctx = cv.getContext("2d"), tip = $("#vtTip");
    const IDS = ["a", "b", "c", "d"];
    let W = 0, H = 0, dpr = 1, R = 60, narrow = false, filter = "all", onScreen = true, mouse = null;
    let data = null, hub = { x: 0, y: 0 };
    const nodes = {}, parts = { a: [], b: [], c: [], d: [] }, sprites = {};
    let comets = [], ripples = [];
    const T0 = performance.now(); let last = T0;
    IDS.forEach(k => { nodes[k] = { x: 0, y: 0, cr: 40, kick: 0, share: 0, votes: 0 }; });

    const rgba = (c, a) => "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
    IDS.forEach(k => {   // sprite de brillo por opción
      const s = document.createElement("canvas"); s.width = s.height = 48; const c = s.getContext("2d"), col = RGB[k];
      const g = c.createRadialGradient(24, 24, 0, 24, 24, 24);
      g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.18, rgba(col, 0.95)); g.addColorStop(0.5, rgba(col, 0.28)); g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g; c.fillRect(0, 0, 48, 48); sprites[k] = s;
    });

    const shown = v => v <= 200 ? v : 200 + Math.round(Math.sqrt(v - 200) * 5);   // 1 partícula = 1 voto (con tope visual)

    function layout(){
      W = Math.max(280, box.clientWidth); narrow = W < 520;
      H = narrow ? Math.round(W * 0.98) : Math.round(Math.min(470, Math.max(280, W * 0.5)));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px";
      const P = narrow ? { a:[.25,.24], b:[.75,.24], c:[.25,.78], d:[.75,.78] } : { a:[.2,.3], b:[.8,.3], c:[.2,.72], d:[.8,.72] };
      hub = { x: W / 2, y: H / 2 };
      R = Math.min(W * 0.15, H * (narrow ? 0.17 : 0.2));
      IDS.forEach(k => { nodes[k].x = P[k][0] * W; nodes[k].y = P[k][1] * H; });
    }

    function setData(d){
      data = d;
      const total = d.total || 0;
      d.options.forEach(o => {
        const n = nodes[o.id]; if (!n) return;
        n.votes = o.votes; n.share = total ? o.votes / total : 0;
        const want = shown(o.votes), arr = parts[o.id], now = performance.now();
        while (arr.length < want) arr.push(mk(o.id, now + Math.min(900, (arr.length % 40) * 22)));
        while (arr.length > want) arr.pop();
      });
      $("#vtMapEmpty").hidden = total > 0;
    }
    function mk(k, born){
      return { k, th: Math.random() * 6.2832, rr: Math.pow(Math.random(), 0.62), ph: Math.random() * 6.2832, born,
               om: (0.12 + Math.random() * 0.5) * (Math.random() < 0.5 ? -1 : 1) * (REDUCED ? 0 : 1), sz: 0.9 + Math.random() * 1.5 };
    }

    function vote(opt){       // cometa desde un borde hasta el nodo elegido
      const n = nodes[opt]; if (!n || !W) return;
      const e = Math.random(), side = (Math.random() * 4) | 0;
      const from = side === 0 ? [e * W, -10] : side === 1 ? [W + 10, e * H] : side === 2 ? [e * W, H + 10] : [-10, e * H];
      if (REDUCED){ ripples.push({ x: n.x, y: n.y, t: performance.now(), c: RGB[opt] }); n.kick = 1; return; }
      comets.push({ a: from, b: [n.x, n.y], t: performance.now(), dur: 1300 + Math.random() * 500, k: opt });
      if (comets.length > 40) comets.shift();
    }
    function setFilter(f){ filter = f; }

    const bez = (a, b, t) => {
      const mx = (a[0] + b[0]) / 2 + (hub.x - (a[0] + b[0]) / 2) * 0.55, my = (a[1] + b[1]) / 2 + (hub.y - (a[1] + b[1]) / 2) * 0.55, u = 1 - t;
      return [u * u * a[0] + 2 * u * t * mx + t * t * b[0], u * u * a[1] + 2 * u * t * my + t * t * b[1]];
    };
    function fit(txt, max){ if (ctx.measureText(txt).width <= max) return txt; while (txt.length > 3 && ctx.measureText(txt + "…").width > max) txt = txt.slice(0, -1); return txt + "…"; }

    function frame(ts){
      requestAnimationFrame(frame);
      if (!onScreen || document.hidden || !W) return;
      const dt = Math.max(0, Math.min(0.05, (ts - last) / 1000)); last = ts; const t = Math.max(0, (ts - T0) / 1000), now = performance.now();
      const total = data ? data.total : 0;
      let leader = null; if (data && total){ const s = data.options.slice().sort((a, b) => b.votes - a.votes); if (s[0].votes > s[1].votes) leader = s[0].id; }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.globalAlpha = 1;

      // retícula de fondo
      ctx.strokeStyle = "rgba(157,255,50,.05)"; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = 0; x < W; x += 40){ ctx.moveTo(x, 0); ctx.lineTo(x, H); }
      for (let y = 0; y < H; y += 40){ ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
      // anillos de radar desde el centro
      for (let i = 0; i < 3; i++){ const p = ((t * 0.12 + i / 3) % 1); ctx.strokeStyle = "rgba(157,255,50," + (0.10 * (1 - p)) + ")"; ctx.beginPath(); ctx.arc(hub.x, hub.y, p * Math.max(W, H) * 0.55, 0, 6.2832); ctx.stroke(); }

      IDS.forEach(k => {      // movimiento suave del tamaño de la nube
        const n = nodes[k], target = R * (0.36 + 0.64 * Math.sqrt(n.share)); n.cr += (target - n.cr) * Math.min(1, dt * 3); n.kick *= Math.pow(0.02, dt);
      });
      const dim = k => filter === "all" || filter === k ? 1 : 0.16;

      // enlaces centro → nodo con flujo
      IDS.forEach(k => {
        const n = nodes[k], col = RGB[k], a = dim(k);
        ctx.strokeStyle = rgba(col, (0.12 + 0.4 * n.share) * a); ctx.lineWidth = 1 + 2 * n.share; ctx.setLineDash([6, 8]); ctx.lineDashOffset = REDUCED ? 0 : -t * 22;
        ctx.beginPath(); ctx.moveTo(hub.x, hub.y); ctx.lineTo(n.x, n.y); ctx.stroke(); ctx.setLineDash([]);
      });

      // calor de cada nodo (aditivo)
      ctx.globalCompositeOperation = "lighter";
      IDS.forEach(k => {
        const n = nodes[k], col = RGB[k], a = dim(k), r = n.cr * 1.55 + n.kick * 14;
        const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, r);
        g.addColorStop(0, rgba(col, (0.28 + 0.5 * n.share + n.kick * 0.3) * a)); g.addColorStop(0.55, rgba(col, 0.07 * a)); g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 6.2832); ctx.fill();
      });
      // partículas: una por voto
      IDS.forEach(k => {
        const n = nodes[k], arr = parts[k], a0 = dim(k), spr = sprites[k];
        for (let i = 0; i < arr.length; i++){
          const p = arr[i]; if (now < p.born) continue;
          p.th += p.om * dt * (1.2 - p.rr * 0.7);
          const fade = Math.min(1, (now - p.born) / 700), rad = p.rr * n.cr;
          const x = n.x + Math.cos(p.th) * rad * 1.15, y = n.y + Math.sin(p.th) * rad * 0.85 + (REDUCED ? 0 : Math.sin(t * 0.9 + p.ph) * 1.6);
          const tw = REDUCED ? 1 : 0.7 + 0.3 * Math.sin(t * 2.4 + p.ph), s = p.sz * 4.4 * (1 + (1 - fade) * 2);
          ctx.globalAlpha = Math.min(1, (0.5 + 0.5 * (1 - p.rr)) * tw * fade * a0);
          ctx.drawImage(spr, x - s, y - s, s * 2, s * 2);
        }
      });
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";

      // nodo central
      ctx.strokeStyle = "rgba(157,255,50,.7)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(hub.x, hub.y, 6, 0, 6.2832); ctx.stroke();
      ctx.save(); ctx.translate(hub.x, hub.y); ctx.rotate(REDUCED ? 0 : t * 0.7); ctx.setLineDash([3, 5]); ctx.beginPath(); ctx.arc(0, 0, 15, 0, 6.2832); ctx.stroke(); ctx.restore(); ctx.setLineDash([]);
      ctx.fillStyle = "rgba(157,255,50,.85)"; ctx.font = "500 9.5px 'IBM Plex Mono',monospace"; ctx.textAlign = "center"; ctx.fillText("JISIC 2027", hub.x, hub.y + 30);

      // nodos (núcleo + medidor + etiquetas)
      IDS.forEach(k => {
        const n = nodes[k], col = RGB[k], a = dim(k), r0 = 9 + 8 * Math.sqrt(n.share) + n.kick * 4, r1 = r0 + 7, lead = leader === k;
        ctx.globalAlpha = a;
        ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(n.x, n.y, r1, 0, 6.2832); ctx.stroke();
        ctx.strokeStyle = COLORS[k]; ctx.lineCap = "round"; ctx.beginPath(); ctx.arc(n.x, n.y, r1, -Math.PI / 2, -Math.PI / 2 + n.share * 6.2832); ctx.stroke(); ctx.lineCap = "butt";
        if (lead && !REDUCED){ ctx.save(); ctx.translate(n.x, n.y); ctx.rotate(t * 0.6); ctx.strokeStyle = rgba(col, 0.7); ctx.lineWidth = 1; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(0, 0, r1 + 8, 0, 6.2832); ctx.stroke(); ctx.restore(); ctx.setLineDash([]); }
        ctx.fillStyle = COLORS[k]; ctx.shadowColor = COLORS[k]; ctx.shadowBlur = 16; ctx.beginPath(); ctx.arc(n.x, n.y, r0, 0, 6.2832); ctx.fill(); ctx.shadowBlur = 0;
        ctx.fillStyle = "#071006"; ctx.font = "600 " + Math.round(r0 * 1.05) + "px 'IBM Plex Mono',monospace"; ctx.textBaseline = "middle"; ctx.fillText(LETTER[k], n.x, n.y + 1); ctx.textBaseline = "alphabetic";

        const up = n.y < hub.y, ly = up ? n.y - R * 0.95 - 4 : n.y + R * 0.95 + 14, pct = Math.round(n.share * 100);
        ctx.shadowColor = "#000"; ctx.shadowBlur = 6; ctx.fillStyle = COLORS[k]; ctx.font = "600 12px 'IBM Plex Mono',monospace";
        ctx.fillText((lead ? "★ " : "") + pct + "% · " + n.votes + (n.votes === 1 ? " voto" : " votos"), n.x, ly);
        if (!narrow && data){
          const o = data.options.filter(x => x.id === k)[0]; ctx.fillStyle = "rgba(244,246,241,.78)"; ctx.font = "500 10.5px 'Plus Jakarta Sans',sans-serif";
          ctx.fillText(fit(o.label, Math.min(W * 0.34, 240)), n.x, up ? ly - 15 : ly + 15);
        }
        ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      });

      // cometas: cada voto nuevo viaja hasta su temática
      comets = comets.filter(c => now - c.t < c.dur + 80);
      comets.forEach(c => {
        const p = Math.min(1, (now - c.t) / c.dur), e = p * p * (3 - 2 * p), tail = Math.max(0, e - 0.35), col = RGB[c.k];
        ctx.lineWidth = 1.8; ctx.lineCap = "round";
        for (let s = 0; s < 18; s++){
          const t1 = tail + (e - tail) * s / 18, t2 = tail + (e - tail) * (s + 1) / 18, p1 = bez(c.a, c.b, t1), p2 = bez(c.a, c.b, t2);
          ctx.strokeStyle = rgba(col, (s / 18) * 0.95); ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
        }
        const hd = bez(c.a, c.b, e); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(hd[0], hd[1], 2.8, 0, 6.2832); ctx.fill();
        if (p >= 1 && !c.hit){ c.hit = true; nodes[c.k].kick = 1; ripples.push({ x: c.b[0], y: c.b[1], t: now, c: col }); }
      });
      ripples = ripples.filter(r => now - r.t < 1600);
      ripples.forEach(r => { const p = (now - r.t) / 1600, rad = 12 + p * 60; ctx.strokeStyle = rgba(r.c, (1 - p) * 0.9); ctx.lineWidth = 2 * (1 - p) + 0.5; ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, 6.2832); ctx.stroke(); });
      ctx.textAlign = "start";
    }

    function tooltip(){
      if (!mouse || !data){ tip.hidden = true; return; }
      let best = null, bd = 1e9;
      IDS.forEach(k => { const n = nodes[k], d = Math.hypot(n.x - mouse.x, n.y - mouse.y); if (d < Math.max(34, n.cr * 0.95) && d < bd){ bd = d; best = k; } });
      if (!best){ tip.hidden = true; return; }
      const o = data.options.filter(x => x.id === best)[0], tr = (data.trend && data.trend[best]) || [];
      const last = tr.slice(-6).reduce((a, b) => a + b, 0), prev = tr.slice(-12, -6).reduce((a, b) => a + b, 0);
      tip.innerHTML = "<b>Opción " + LETTER[best] + "</b><small>" + esc(o.label) + "</small>" +
        '<div class="r"><i style="background:' + COLORS[best] + '"></i>Votos<em>' + o.votes + " · " + Math.round(o.pct) + "%</em></div>" +
        '<div class="r"><i style="background:' + COLORS[best] + '"></i>Últimas 6 h<em>' + last + (last > prev ? " ▲" : last < prev ? " ▼" : "") + "</em></div>";
      tip.hidden = false;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.max(6, Math.min(W - tw - 6, mouse.x + 14)) + "px"; tip.style.top = Math.max(6, Math.min(H - th - 6, mouse.y + 14)) + "px";
    }
    function pointer(e){ const r = cv.getBoundingClientRect(), p = e.touches ? e.touches[0] : e; mouse = { x: p.clientX - r.left, y: p.clientY - r.top }; tooltip(); }
    cv.addEventListener("mousemove", pointer);
    cv.addEventListener("mouseleave", () => { mouse = null; tooltip(); });
    cv.addEventListener("touchstart", pointer, { passive: true });
    cv.addEventListener("touchend", () => setTimeout(() => { mouse = null; tooltip(); }, 1800), { passive: true });

    if ("ResizeObserver" in window) new ResizeObserver(() => { if (Math.abs(box.clientWidth - W) > 2) layout(); }).observe(box); else window.addEventListener("resize", layout);
    if ("IntersectionObserver" in window) new IntersectionObserver(es => { onScreen = es[0].isIntersecting; }).observe(box);
    layout(); requestAnimationFrame(frame);
    return { setData, vote, setFilter };
  })();

  /* ───────────── UI ───────────── */
  const optsEl = $("#vtOptions");
  function buildOptions(list){
    optsEl.innerHTML = list.map(o =>
      '<button type="button" class="vt-opt" role="radio" aria-checked="false" data-opt="' + o.id + '" style="--c:' + COLORS[o.id] + '">' +
        '<span class="vt-opt__fill"></span>' +
        '<span class="vt-opt__key">' + LETTER[o.id] + '</span>' +
        '<span class="vt-opt__txt"><b>' + esc(o.label) + '</b>' +
          '<span class="vt-opt__meta"><span class="n" data-v="0">0</span><span>votos</span><span class="tr"></span>' +
          '<svg class="vt-opt__spark" viewBox="0 0 96 24" preserveAspectRatio="none" aria-hidden="true"><polyline points=""/></svg></span></span>' +
        '<span class="vt-opt__pct">0%</span>' +
        '<span class="vt-opt__tag">Tu voto</span><span class="vt-opt__crown">Líder</span>' +
      '</button>').join("");
    $("#vtChips").innerHTML = '<button type="button" class="vt-chip" data-f="all" aria-pressed="true" style="--c:#9dff32">Todas</button>' +
      list.map(o => '<button type="button" class="vt-chip" data-f="' + o.id + '" aria-pressed="false" style="--c:' + COLORS[o.id] + '"><i></i>' + LETTER[o.id] + '</button>').join("");
  }
  buildOptions(FALLBACK);

  optsEl.addEventListener("click", e => {
    const b = e.target.closest(".vt-opt"); if (!b || locked()) return;
    S.sel = b.dataset.opt; paintSel();
  });
  optsEl.addEventListener("keydown", e => {
    if (locked()) return; const k = e.key;
    if (!/^Arrow(Up|Down|Left|Right)$/.test(k)) return; e.preventDefault();
    const all = Array.from(optsEl.children), cur = all.findIndex(x => x.dataset.opt === S.sel);
    const i = (cur < 0 ? 0 : cur + (/Down|Right/.test(k) ? 1 : -1) + all.length) % all.length;
    S.sel = all[i].dataset.opt; all[i].focus(); paintSel();
  });
  $("#vtChips").addEventListener("click", e => {
    const c = e.target.closest(".vt-chip"); if (!c) return; S.filter = c.dataset.f;
    document.querySelectorAll(".vt-chip").forEach(x => x.setAttribute("aria-pressed", x === c ? "true" : "false"));
    HudMap.setFilter(S.filter);
  });

  const locked = () => !S.data || S.data.status !== "open" || !!S.data.my_vote || S.busy;
  function paintSel(){
    optsEl.querySelectorAll(".vt-opt").forEach(b => b.setAttribute("aria-checked", b.dataset.opt === S.sel ? "true" : "false"));
    $("#vtConfirm").disabled = locked() || !S.sel;
    if (S.sel && !locked()) setMsg("Opción " + LETTER[S.sel] + " seleccionada. Confirma para enviar tu voto.");
  }

  function renderOptions(d){
    const total = d.total, max = Math.max.apply(null, d.options.map(o => o.votes));
    const leaders = d.options.filter(o => o.votes === max);
    const trendMax = Math.max(1, ...Object.keys(d.trend).map(k => Math.max.apply(null, d.trend[k])));
    d.options.forEach(o => {
      const b = optsEl.querySelector('[data-opt="' + o.id + '"]'); if (!b) return;
      b.querySelector("b").textContent = o.label;
      tween(b.querySelector(".n"), o.votes);
      b.querySelector(".vt-opt__pct").textContent = Math.round(o.pct) + "%";
      b.querySelector(".vt-opt__fill").style.width = (total ? o.pct : 0) + "%";
      b.classList.toggle("is-leader", total > 0 && leaders.length === 1 && leaders[0].id === o.id);
      b.classList.toggle("is-mine", d.my_vote === o.id);
      b.disabled = false; b.setAttribute("aria-disabled", locked() ? "true" : "false");
      // sparkline 24 h
      const tr = d.trend[o.id] || [], pts = tr.map((v, i) => (i * 96 / 23).toFixed(1) + "," + (22 - (v / trendMax) * 20).toFixed(1)).join(" ");
      b.querySelector("polyline").setAttribute("points", pts);
      const last = tr.slice(-6).reduce((x, y) => x + y, 0), prev = tr.slice(-12, -6).reduce((x, y) => x + y, 0), el = b.querySelector(".tr");
      el.textContent = last > prev ? "▲ subiendo" : (last < prev ? "▼ bajando" : ""); el.className = "tr" + (last > prev ? " up" : "");
    });
    $("#vt").dataset.voted = d.my_vote ? "1" : "0";
    if (d.my_vote) S.sel = d.my_vote;
    paintSel();
  }

  function renderStats(d){ tween($("#stTotal"), d.total); $("#stLabel").textContent = d.total === 1 ? "voto" : "votos"; }

  function renderStatus(d){
    const st = $("#vtStatus span"), fin = $("#vtFinal");
    vt.dataset.state = d.status;
    st.textContent = d.status === "open" ? "Votación abierta" : d.status === "closed" ? "Votación cerrada" : "Próximamente";
    const max = Math.max.apply(null, d.options.map(o => o.votes)), top = d.options.filter(o => o.votes === max);
    fin.hidden = !(d.status === "closed" && d.total > 0 && top.length === 1);
    if (!fin.hidden) $("#vtFinalName").textContent = "“" + top[0].label + "”";
    if (d.status === "closed") setMsg("La votación cerró el 30 de enero de 2027. ¡Gracias por participar!");
    else if (d.status === "upcoming") setMsg("La votación aún no está abierta.");
    else if (d.my_vote) setMsg("Tu voto fue registrado: opción " + LETTER[d.my_vote] + ". ¡Gracias por participar!", "ok");
  }

  function tickClock(){  // sin cronómetro visible: solo refresca el estado cuando vence la ventana
    const d = S.data; if (!d || d.status !== "open") return;
    if (Date.parse(d.closes_at) - nowMs() <= 0) poll();
  }
  setInterval(tickClock, 1000);

  function detectNew(d){
    const fresh = d.recent.filter(r => !S.seen.has(r.id)).reverse();
    fresh.forEach(r => S.seen.add(r.id));
    const list = S.firstLoad ? fresh.slice(-6) : fresh;
    list.forEach((r, i) => { setTimeout(() => HudMap.vote(r.opt), i * (S.firstLoad ? 650 : 500) + 250); });
    if (!S.firstLoad && fresh.length){
      fresh.forEach(r => { const b = optsEl.querySelector('[data-opt="' + r.opt + '"]'); if (b){ b.classList.remove("is-flash"); void b.offsetWidth; b.classList.add("is-flash"); } });
    }
    S.firstLoad = false;
  }

  function apply(d){
    S.data = d; S.offset = Date.parse(d.server_time) - Date.now(); S.failures = 0;
    renderStatus(d); renderOptions(d); renderStats(d); HudMap.setData(d); detectNew(d); tickClock();
  }

  /* ---- acceso a datos ---- */
  async function apiEstado(){
    if (!BACKEND){
      const r = await fetch(API("estado") + "?t=" + token(), { credentials:"same-origin", cache:"no-store" });
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }
    const first = !S.mineChecked;                       // el token solo se envía en la primera consulta
    const u = BACKEND + (BACKEND.indexOf("?") >= 0 ? "&" : "?") + "action=estado" + (first ? "&t=" + encodeURIComponent(token()) : "");
    const r = await fetch(u, { cache:"no-store" });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    if (first){ S.mine = d.my_vote || null; S.mineChecked = true; } else d.my_vote = S.mine;
    return d;
  }
  async function apiVotar(body){
    if (!BACKEND){
      const r = await fetch(API("votar"), { method:"POST", credentials:"same-origin", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(body) });
      return { status:r.status, j: await r.json().catch(() => ({})) };
    }
    // text/plain evita la petición previa (preflight) que Apps Script no admite
    const r = await fetch(BACKEND, { method:"POST", body:JSON.stringify(Object.assign({ action:"votar" }, body)) });
    const j = await r.json().catch(() => ({}));
    if (j.state){ S.mine = j.state.my_vote || S.mine; S.mineChecked = true; }
    return { status: j.ok ? 200 : (ERR_STATUS[j.error] || 500), j };
  }

  async function poll(){
    clearTimeout(poll.h);
    try {
      apply(await apiEstado());
    } catch(e){
      S.failures++; vt.dataset.state = "offline"; $("#vtStatus span").textContent = "Sin conexión con el servidor";
      if (!S.data) setMsg("No pudimos conectar con el servidor de votación. Reintentando…", "err");
    }
    const base = BACKEND ? 15000 : 3500;      // con Apps Script se consulta menos seguido
    poll.h = setTimeout(poll, Math.min(60000, base * (1 + S.failures)));
  }

  async function submit(){
    if (!S.sel || locked()) return;
    S.busy = true; $("#vtConfirm").disabled = true; setMsg("Transmitiendo tu voto…");
    try {
      const res = await apiVotar({ option:S.sel, token:token(), dwell:Date.now() - S.t0, hp:$("#vtHp").value });
      const j = res.j, st = res.status;
      S.busy = false;
      if (st === 200 && j.state){ apply(j.state); toast("¡Voto registrado! Gracias por participar"); }
      else if (st === 409){ if (j.state) apply(j.state); toast("Ya habías votado desde este navegador", true); }
      else if (st === 403){ setMsg(j.error === "closed" ? "La votación ya cerró." : "La votación aún no está abierta.", "err"); poll(); }
      else if (st === 429){ setMsg("Demasiados intentos. Inténtalo en unos minutos.", "err"); paintSel(); }
      else { setMsg("No se pudo registrar el voto. Inténtalo de nuevo.", "err"); paintSel(); }
    } catch(e){ S.busy = false; setMsg("Error de conexión. Inténtalo de nuevo.", "err"); paintSel(); }
  }
  $("#vtConfirm").addEventListener("click", submit);

  poll();
})();
