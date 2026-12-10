/* Galería de fotos de los eventos JISIC.
   Para agregar un evento: copia sus fotos en
   src/assets/images/galeria/<carpeta>/ (NN.jpg) y su miniatura en .../<carpeta>/mini/ (NN.jpg),
   y agrega un bloque a ALBUMES (orden cronológico; la galería muestra primero el más reciente).
   - evento: "page" del evento en main.js (para el botón "Ver ficha del evento").
   - cat: conferencia | workshop | networking | concurso | podcast | votacion (define el color).
   - fotos: [archivo, ancho, alto, momento]; "momento" agrupa las fotos dentro del evento. */
(function(){
  "use strict";

  const ALBUMES = [
    { id:"concurso-ia-2026",
      carpeta:"2026_11_25_XIV_ConcursoIA",
      evento:"2026_10_14_XIV_ConcursoIA",
      cat:"concurso",
      fecha:"2026-11-25",
      titulo:"Concurso de IA · Ingenio Artificial",
      corto:"Concurso de IA",
      lugar:"Salas de cómputo JISIC",
      texto:"Equipos de estudiantes enfrentaron el reto “Visión por computador con redes neuronales profundas”: clasificar radiografías de tórax con modelos creados desde cero. Ganadores: 1.er lugar Vector cero, 2.do lugar CLAUDIO PRO, 3.er lugar Tuti Developers.",
      fuente:"https://www.facebook.com/fisepn",
      fotos:[
        ["01.jpg",1600,1200,"La jornada"],
        ["02.jpg",1600,1200,"La jornada"],
        ["03.jpg",1600,1200,"La jornada"],
        ["04.jpg",1600,1200,"La jornada"],
        ["05.jpg",1600,1200,"La jornada"],
        ["06.jpg",1600,1200,"La jornada"],
        ["07.jpg",1600,1200,"La jornada"],
        ["08.jpg",1600,1200,"La jornada"],
        ["09.jpg",1600,1200,"La jornada"],
        ["10.jpg",1600,1200,"La jornada"],
        ["11.jpg",1600,1200,"La jornada"],
        ["12.jpg",1600,1200,"La jornada"],
        ["13.jpg",1600,1200,"La jornada"],
        ["14.jpg",1080,810,"La jornada"],
        ["15.jpg",1600,1200,"La jornada"],
        ["16.jpg",1600,1200,"La jornada"],
        ["17.jpg",960,540,"Premiación y ganadores"],
        ["18.jpg",1600,900,"Premiación y ganadores"],
        ["19.jpg",1600,900,"Premiación y ganadores"],
        ["20.jpg",1600,900,"Premiación y ganadores"],
        ["21.jpg",1600,900,"Premiación y ganadores"],
        ["22.jpg",1600,900,"Premiación y ganadores"],
        ["23.jpg",1600,900,"Premiación y ganadores"],
        ["24.jpg",1600,900,"Premiación y ganadores"]
      ]
    }
  ];

  const CATS = {
    conferencia:"Conferencia", workshop:"Workshop", networking:"Networking",
    concurso:"Concurso", podcast:"Podcast", votacion:"Votación"
  };
  const MES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  const fechaLarga = s => { const [y,m,d] = s.split("-").map(Number); return d + " de " + MES[m-1] + " de " + y; };
  const BASE = "../../assets/images/galeria/";
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
  const badge = k => '<span class="cat cat--' + k + '"><i aria-hidden="true"></i>' + CATS[k] + '</span>';

  const albums = ALBUMES.slice().sort((a,b) => b.fecha.localeCompare(a.fecha));
  const fotos = [];   /* lista plana para el visor */
  albums.forEach(al => al.fotos.forEach((f, i) => fotos.push({
    al, i, src: BASE + al.carpeta + "/" + f[0], mini: BASE + al.carpeta + "/mini/" + f[0],
    w: f[1], h: f[2], momento: f[3] || ""
  })));

  const root = document.getElementById("gal");
  const chipsEl = document.getElementById("galChips");
  const listEl = document.getElementById("galList");
  const total = document.getElementById("galTotal");

  /* filtros: "Todos" + un chip por evento */
  total.textContent = fotos.length + (fotos.length === 1 ? " foto" : " fotos") + " · " +
    albums.length + (albums.length === 1 ? " evento" : " eventos");
  chipsEl.innerHTML =
    '<button type="button" class="gal-chip" data-f="*" aria-pressed="true">Todos<b>' + fotos.length + '</b></button>' +
    albums.map(al => '<button type="button" class="gal-chip cat--' + al.cat + '" data-f="' + al.id + '" aria-pressed="false">' +
      '<i aria-hidden="true"></i>' + esc(al.corto) + '<b>' + al.fotos.length + '</b></button>').join("");

  /* un bloque por evento */
  let n = 0;
  listEl.innerHTML = albums.map(al => {
    const grupos = [];
    al.fotos.forEach(f => {
      const m = f[3] || "";
      const g = grupos[grupos.length - 1];
      if (g && g.m === m) g.items.push(n++); else grupos.push({ m, items:[n++] });
    });
    return '<section class="gal-album cat--' + al.cat + '" data-album="' + al.id + '">' +
      '<header class="gal-album__head">' +
        '<div class="gal-album__meta">' + badge(al.cat) +
          '<span class="gal-album__date">' + fechaLarga(al.fecha) + ' · ' + esc(al.lugar) + '</span></div>' +
        '<h3 class="gal-album__title">' + esc(al.titulo) + '</h3>' +
        '<p class="gal-album__text">' + esc(al.texto) + '</p>' +
        '<div class="gal-album__links">' +
          (al.evento ? '<button type="button" class="gal-link" data-go="' + al.evento + '">Ver ficha del evento</button>' : '') +
          (al.fuente ? '<a class="gal-link gal-link--out" href="' + al.fuente + '" target="_blank" rel="noopener">Fotos: FIS EPN en Facebook</a>' : '') +
        '</div>' +
      '</header>' +
      grupos.map(g =>
        (g.m ? '<h4 class="gal-moment"><span>' + esc(g.m) + '</span><b>' + g.items.length + '</b></h4>' : '') +
        '<ul class="gal-grid">' + g.items.map(k => {
          const f = fotos[k];
          return '<li><button type="button" class="gal-tile" data-k="' + k + '" aria-label="' +
            esc(al.corto + (f.momento ? " · " + f.momento : "") + ", foto " + (f.i + 1) + " de " + al.fotos.length) + '">' +
            '<img src="' + f.mini + '" alt="" loading="lazy" width="' + f.w + '" height="' + f.h + '">' +
            '<span class="gal-tag"><i aria-hidden="true"></i>' + esc(al.corto) + '</span></button></li>';
        }).join("") + '</ul>'
      ).join("") +
    '</section>';
  }).join("");

  function filtrar(id){
    chipsEl.querySelectorAll(".gal-chip").forEach(c => c.setAttribute("aria-pressed", String(c.dataset.f === id)));
    listEl.querySelectorAll(".gal-album").forEach(s => { s.hidden = id !== "*" && s.dataset.album !== id; });
    root.classList.toggle("is-one", id !== "*" || albums.length === 1);
  }
  chipsEl.addEventListener("click", e => {
    const c = e.target.closest(".gal-chip");
    if (c) filtrar(c.dataset.f);
  });
  function desdeHash(){
    const id = decodeURIComponent(location.hash.slice(1));
    filtrar(albums.some(a => a.id === id || a.evento === id)
      ? (albums.filter(a => a.id === id || a.evento === id)[0].id) : "*");
  }
  window.addEventListener("hashchange", desdeHash);
  desdeHash();

  listEl.addEventListener("click", e => {
    const go = e.target.closest("[data-go]");
    if (go){ if (window.parent !== window) window.parent.postMessage({ go: go.dataset.go }, "*"); return; }
    const t = e.target.closest(".gal-tile");
    if (t) abrir(+t.dataset.k, t);
  });

  /* visor */
  const box = document.getElementById("galBox");
  const boxImg = document.getElementById("galBoxImg");
  const boxCat = document.getElementById("galBoxCat");
  const boxTitle = document.getElementById("galBoxTitle");
  const boxSub = document.getElementById("galBoxSub");
  const boxNum = document.getElementById("galBoxNum");
  let cur = -1, opener = null;

  function visibles(){
    return fotos.map((f, k) => k).filter(k => !listEl.querySelector('.gal-album[data-album="' + fotos[k].al.id + '"]').hidden);
  }
  function pintar(){
    const f = fotos[cur];
    box.className = "gal-box cat--" + f.al.cat;
    boxImg.src = f.src;
    boxImg.alt = f.al.corto + (f.momento ? " · " + f.momento : "") + ", foto " + (f.i + 1);
    boxCat.innerHTML = badge(f.al.cat);
    boxTitle.textContent = f.al.titulo;
    boxSub.textContent = fechaLarga(f.al.fecha) + (f.momento ? " · " + f.momento : "");
    boxNum.textContent = (f.i + 1) + " / " + f.al.fotos.length;
    const v = visibles(), p = v.indexOf(cur);
    [v[p - 1], v[p + 1]].forEach(k => { if (k != null){ const im = new Image(); im.src = fotos[k].src; } });
  }
  function abrir(k, el){
    cur = k; opener = el || null;
    pintar();
    box.hidden = false;
    document.documentElement.classList.add("gal-lock");
    box.querySelector(".gal-box__close").focus();
  }
  function cerrar(){
    box.hidden = true;
    boxImg.removeAttribute("src");
    document.documentElement.classList.remove("gal-lock");
    if (opener) opener.focus();
  }
  function mover(d){
    const v = visibles(), p = v.indexOf(cur);
    cur = v[(p + d + v.length) % v.length];
    pintar();
  }
  box.addEventListener("click", e => {
    if (e.target.closest(".gal-box__close") || e.target === box) cerrar();
    else if (e.target.closest(".gal-box__prev")) mover(-1);
    else if (e.target.closest(".gal-box__next")) mover(1);
  });
  document.addEventListener("keydown", e => {
    if (box.hidden) return;
    if (e.key === "Escape") cerrar();
    else if (e.key === "ArrowLeft") mover(-1);
    else if (e.key === "ArrowRight") mover(1);
    else if (e.key === "Tab"){
      const f = Array.prototype.slice.call(box.querySelectorAll("button"));
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  let x0 = null;
  box.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; }, { passive:true });
  box.addEventListener("touchend", e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 40) mover(dx < 0 ? 1 : -1);
  });
})();
