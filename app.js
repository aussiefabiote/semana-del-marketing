// Semana del Marketing — viaje en profundidad con el scroll.
// La pista (.track) es alta; el escenario se queda fijo y el progreso del scroll (0 → 1)
// mueve la cámara: se entra en la nebulosa, las frases vienen del fondo y pasan,
// y al final la cámara sale de la pupila de un ojo, que es un vídeo dentro de un collage.
(() => {
  'use strict';

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (id) => document.getElementById(id);
  const track = $('track'), nebA = $('nebA'), nebB = $('nebB'), dateEl = $('date'), hint = $('hint');
  const wall = $('wall'), outro = $('outro'), eyeStage = $('eyeStage'), eyeBig = $('eyeBig'), rings = $('rings');
  const canvas = $('stars');
  const ctx = canvas.getContext('2d');

  // ---- Ritmo (0 = principio, 1 = final)
  const SPEED = 20000;          // px de profundidad por unidad de scroll
  const NEAR_FROM = -1300;      // un plano empieza a verse
  const NEAR_TO = -300;         // ya se ve entero
  const PASS_FROM = 80;         // empieza a desvanecerse al pasar la cámara
  const PASS_TO = 470;          // ya ha pasado
  const EYE_IN = 0.665;         // aparece la pupila (pantalla negra)
  const ZOOM_FROM = 0.70, ZOOM_TO = 0.87; // la cámara se aleja del ojo hasta ver el collage
  const OUTRO_FROM = 0.9, OUTRO_TO = 0.95;
  const LOAD_VIDEOS_AT = 0.3;   // con tiempo de sobra: ojo + mosaico pesan ~1,3 MB

  // Dónde está la pupila en el vídeo del ojo (fracciones del fotograma) y su diámetro mínimo
  const EYE_W = 960, EYE_H = 540, PUPIL_X = 0.475, PUPIL_Y = 0.435, PUPIL_D = 0.2;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // La apertura responde desde el primer gesto (sin arranque lento): sale rápida y frena al final.
  const easeOut = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return 1 - (1 - t) * (1 - t); };

  // ---- Planos
  const planes = [...document.querySelectorAll('.plane')].map((el) => ({
    el,
    t: parseFloat(el.dataset.t),
    x: parseFloat(el.dataset.x || '0'),
    y: parseFloat(el.dataset.y || '0'),
    hero: parseFloat(el.dataset.t) < 0.01,
    last: ''
  }));

  // ---- Brillos de color (uno por emoción)
  const emoPlanes = planes.filter((p) => p.el.dataset.glow !== undefined);
  const glows = [...document.querySelectorAll('.glow')].map((el, i) => {
    const plane = emoPlanes.find((p) => p.el.dataset.glow === String(i));
    const c = el.dataset.color;
    const gx = 50 + (plane ? plane.x * 0.9 : 0);
    const gy = 50 + (plane ? plane.y * 0.9 : 0);
    el.style.background =
      `radial-gradient(60% 50% at ${gx}% ${gy}%, ${c}cc 0%, ${c}55 35%, transparent 70%),` +
      `radial-gradient(40% 40% at ${100 - gx}% ${100 - gy}%, ${c}33 0%, transparent 70%)`;
    return { el, t: plane ? plane.t : 0, last: -1 };
  });

  // ---- Collage: un vídeo-mosaico (vertical 3x5 o horizontal 5x3) y el ojo encima de su celda central
  // Medidas del mosaico (las fija scripts/mosaico.py): celdas y separación en px del vídeo.
  const MOSAIC = {
    v: { src: 'video/mosaico-v', cols: 3, rows: 5, cw: 240, ch: 320 },
    h: { src: 'video/mosaico-h', cols: 5, rows: 3, cw: 256, ch: 240 }
  };
  const GAP = 4;
  const mosaic = $('mosaic');
  let videosLoaded = false, mosaicOn = false, eyeOn = false, orient = '';
  let geo = { dx: 0, dy: 0, smax: 20, sswitch: 4 };

  function layoutWall(W, H) {
    orient = H >= W ? 'v' : 'h';
    const m = MOSAIC[orient];
    const MW = m.cols * m.cw + (m.cols - 1) * GAP, MH = m.rows * m.ch + (m.rows - 1) * GAP;
    const k0 = Math.max(W / MW, H / MH);            // el mosaico se ve en "cover", centrado
    const tw = m.cw * k0, th = m.ch * k0;           // celda central en pantalla (centrada)
    const k = Math.max(tw / EYE_W, th / EYE_H);     // el ojo en "cover" dentro de la celda
    const rw = EYE_W * k, rh = EYE_H * k;
    const px = (tw - rw) / 2 + PUPIL_X * rw, py = (th - rh) / 2 + PUPIL_Y * rh;
    const pd = PUPIL_D * rh;
    geo = {
      dx: px - tw / 2,
      dy: py - th / 2,
      smax: (Math.hypot(W, H) / pd) * 1.15,
      // Mientras la celda del ojo tape toda la pantalla, el mosaico ni se pinta.
      sswitch: Math.max(W / tw, H / th) * 1.2
    };
    Object.assign(eyeStage.style, {
      width: `${tw}px`, height: `${th}px`, left: `${(W - tw) / 2}px`, top: `${(H - th) / 2}px`
    });
    if (videosLoaded) setMosaicSource();
  }

  function setMosaicSource() {
    const src = `${MOSAIC[orient].src}.mp4`;
    if (mosaic.getAttribute('src') === src) return;
    mosaic.poster = `${MOSAIC[orient].src}.jpg`;
    wall.style.backgroundImage = `url(${MOSAIC[orient].src}.jpg)`;
    mosaic.src = src;
    if (mosaicOn) play(mosaic);
  }

  // Primero se pone el fotograma fijo: si el móvil bloquea la reproducción automática
  // (ahorro de batería en iPhone, ahorro de datos en Android) el final se ve igual, quieto.
  function loadVideos() {
    if (videosLoaded) return;
    videosLoaded = true;
    eyeBig.poster = eyeBig.dataset.poster;
    eyeStage.style.backgroundImage = `url(${eyeBig.dataset.poster})`;
    eyeBig.preload = 'auto';
    eyeBig.src = eyeBig.dataset.src;
    mosaic.preload = 'auto';
    setMosaicSource();
  }
  function play(v) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
  // Solo se decodifica lo que se ve: el ojo desde que llegamos a él; el mosaico cuando asoma.
  function setPlaying(eyeWanted, mosaicWanted) {
    if (eyeWanted !== eyeOn) { eyeOn = eyeWanted; eyeWanted ? play(eyeBig) : eyeBig.pause(); }
    if (mosaicWanted !== mosaicOn) {
      mosaicOn = mosaicWanted;
      if (mosaicWanted) {
        // La celda central del mosaico es el mismo trozo del ojo: se sincroniza antes de que se vea.
        try { if (eyeBig.readyState > 0) mosaic.currentTime = eyeBig.currentTime % (mosaic.duration || 6); } catch (e) { /* sin metadatos aún */ }
        play(mosaic);
      } else mosaic.pause();
    }
  }

  // ---- Estrellas en 3D
  let W = 0, H = 0, DPR = 1, stars = [];
  const STAR_COUNT = () => (Math.min(window.innerWidth, window.innerHeight) < 600 ? 320 : 560);
  function makeStar(fresh) {
    return { x: (Math.random() * 2 - 1) * 1.6, y: (Math.random() * 2 - 1) * 1.6, z: fresh ? Math.random() : 1, tw: Math.random() * Math.PI * 2 };
  }
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const n = STAR_COUNT();
    while (stars.length < n) stars.push(makeStar(true));
    stars.length = n;
    layoutWall(W, H);
    // La nebulosa empieza en su tamaño de cartel (CSS) y al final de la entrada tiene que valer
    // lo mismo que antes: 9 veces la imagen a pantalla completa ("cover").
    nebEnd = (9 * Math.max(W, H * (NEB_W / NEB_H))) / (nebA.offsetWidth || W);
  }
  const NEB_W = 1414, NEB_H = 2000;
  let nebEnd = 9;
  // advance > 0: la cámara avanza (las estrellas vienen hacia ti); < 0: retrocede (se alejan hacia el centro).
  // Si la cámara va rápida, cada estrella deja una estela.
  let starsClear = false;
  function drawStars(advance, alpha) {
    if (alpha <= 0.001) {
      if (!starsClear) { ctx.clearRect(0, 0, W, H); starsClear = true; }
      return;
    }
    starsClear = false;
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, f = Math.min(W, H) * 0.55;
    const trails = Math.abs(advance) > 0.0035;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    for (const s of stars) {
      const z0 = s.z;
      s.z -= advance;
      if (s.z <= 0.03) { Object.assign(s, makeStar(false)); continue; }          // nos la hemos pasado
      if (s.z > 1) { Object.assign(s, makeStar(false), { z: 0.05 + Math.random() * 0.25 }); continue; } // se perdió al fondo
      const k = f / s.z;
      const px = cx + s.x * k, py = cy + s.y * k;
      if (px < -40 || px > W + 40 || py < -40 || py > H + 40) { if (advance > 0) Object.assign(s, makeStar(false)); continue; }
      const near = 1 - s.z;
      const size = 0.5 + near * 2.1;
      s.tw += 0.03;
      ctx.globalAlpha = alpha * clamp(0.15 + near * 0.95, 0, 1) * (0.75 + Math.sin(s.tw) * 0.25);
      if (trails) {
        const k0 = f / z0;
        ctx.lineWidth = size;
        ctx.beginPath();
        ctx.moveTo(cx + s.x * k0, cy + s.y * k0);
        ctx.lineTo(px, py);
        ctx.stroke();
      } else {
        ctx.fillRect(px - size / 2, py - size / 2, size, size);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---- Progreso del scroll
  function target() {
    const max = track.offsetHeight - window.innerHeight;
    return max > 0 ? clamp(window.scrollY / max, 0, 1) : 0;
  }
  let p = target();
  let prevP = p;
  let prevU = 1;
  let last = { wall: '', outro: -1, starZ: '', rings: '' };

  let lastT = performance.now();
  function render(now) {
    const tp = target();
    // Suavizado igual a cualquier frecuencia de pantalla (60 o 120 Hz): 16 % del camino por cada 1/60 s
    const dt = Math.min(64, Math.max(1, (now || performance.now()) - lastT)); lastT = now || performance.now();
    p = reduce ? tp : p + (tp - p) * (1 - Math.pow(1 - 0.16, dt / 16.667));
    if (Math.abs(tp - p) < 0.00005) p = tp;
    const dp = p - prevP; prevP = p;

    // Planos que se acercan
    const enter = smooth(0.0, 0.03, p);
    for (const pl of planes) {
      let z, o;
      if (reduce) {
        z = 0;
        o = smooth(pl.t - 0.035, pl.t - 0.012, p) * (1 - smooth(pl.t + 0.012, pl.t + 0.035, p));
        if (pl.hero) o = 1 - smooth(0.01, 0.04, p);
      } else {
        z = (p - pl.t) * SPEED;
        o = Math.pow(smooth(NEAR_FROM, NEAR_TO, z), 1.4) * (1 - smooth(PASS_FROM, PASS_TO, z));
        if (!pl.hero) o *= enter;
      }
      const key = o < 0.002 ? 'off' : `${z.toFixed(1)}|${o.toFixed(3)}`;
      if (key === pl.last) continue;
      pl.last = key;
      if (key === 'off') { pl.el.style.opacity = '0'; pl.el.style.visibility = 'hidden'; continue; }
      pl.el.style.visibility = 'visible';
      pl.el.style.opacity = o.toFixed(3);
      pl.el.style.transform = `translate3d(calc(-50% + ${pl.x}vw), calc(-50% + ${pl.y}vh), ${z.toFixed(1)}px)`;
    }

    // Ondas del cartel: están delante de la nube, así que se abren y pasan antes que ella
    const ro = reduce ? 1 - smooth(0.01, 0.04, p) : 1 - smooth(0.008, 0.05, p);
    const rk = `${ro.toFixed(3)}|${p < 0.07 ? p.toFixed(5) : 'x'}`;
    if (rk !== last.rings) {
      last.rings = rk;
      rings.style.visibility = ro > 0.002 ? 'visible' : 'hidden';
      rings.style.opacity = ro.toFixed(3);
      // Crecen poco (×1.4) y se apagan. Medido el 30/11: al crecer ×5 el navegador vuelve a decodificar las
      // imágenes a más resolución (tirones de 50–80 ms al pasar por ×1,5 y ×3); a ×1.4 no.
      if (!reduce) rings.style.transform = `scale(${Math.exp(lerp(0, Math.log(1.4), easeOut(0, 0.06, p))).toFixed(4)})`;
    }

    // Nebulosa del cartel: se entra en ella al principio (sale rápida: easeOut).
    // OJO (medido el 30/11): NO ocultar nebA/nebB con visibility cuando se apagan. Al quitarlas, el
    // navegador agrupa en una misma capa el ojo y el collage y el final pasa de 60 a ~47 fps con
    // tirones de 150 ms. Con opacidad 0 no se dibujan y el final va a 60.
    const e = easeOut(0, 0.22, p);
    nebA.style.opacity = (1 - smooth(0.12, 0.22, p)).toFixed(3);
    nebA.style.transform = reduce ? 'none' : `scale(${Math.exp(lerp(0, Math.log(nebEnd), e)).toFixed(4)}) rotate(${(14 * e).toFixed(2)}deg)`;
    if (!reduce) {
      const eB = smooth(0, 0.26, p);
      nebB.style.opacity = (0.45 * smooth(0.04, 0.12, p) * (1 - smooth(0.14, 0.24, p))).toFixed(3);
      nebB.style.transform = `scale(${Math.exp(lerp(Math.log(1.6), Math.log(16), eB)).toFixed(4)}) rotate(${(-24 * eB).toFixed(2)}deg) scaleX(-1)`;
    }

    // Brillos de cada emoción (ocultos del todo cuando no se ven)
    for (const g of glows) {
      const r = Math.round(900 * Math.exp(-Math.pow((p - g.t) / 0.03, 2)));
      if (r !== g.last) {
        g.last = r;
        g.el.style.visibility = r > 0 ? 'visible' : 'hidden';
        if (r > 0) g.el.style.opacity = (r / 1000).toFixed(3);
      }
    }

    // u = 1 dentro de la pupila (espacio oscuro con estrellas); 0 = collage entero
    const inEye = p >= EYE_IN - 0.005;
    const u = reduce ? (p > EYE_IN + 0.03 ? 0 : 1) : 1 - smooth(ZOOM_FROM, ZOOM_TO, p);
    const du = u - prevU; prevU = u;

    // Vídeos: se cargan con antelación y solo se reproducen los que se ven
    if (p > LOAD_VIDEOS_AT) loadVideos();
    const visible = !document.hidden;
    const S = reduce ? 1 : Math.exp(u * Math.log(geo.smax));
    // Relevo: con zoom grande solo existe el ojo (vídeo nítido de 540p); cuando el mosaico asoma
    // se pinta debajo, y al bajar de HANDOFF el ojo grande se quita: el mosaico ya lleva el ojo
    // en su celda central. Así casi siempre hay UN solo vídeo decodificándose.
    const showMosaic = reduce || S <= geo.sswitch;
    const showEye = !reduce && S > geo.sswitch * 0.8;
    setPlaying(videosLoaded && visible && p > EYE_IN - 0.03 && showEye,
               videosLoaded && visible && inEye && showMosaic);

    // Salida del ojo: la pupila llena la pantalla y la cámara se aleja hasta ver el collage
    if (inEye) {
      let T, O;
      if (reduce) {
        T = 'none';
        O = smooth(EYE_IN, EYE_IN + 0.05, p);
      } else {
        T = `translate3d(${(-S * geo.dx * u).toFixed(2)}px, ${(-S * geo.dy * u).toFixed(2)}px, 0) scale(${S.toFixed(4)})`;
        O = smooth(EYE_IN - 0.005, EYE_IN + 0.025, p);   // la pupila negra entra poco a poco
      }
      // El ojo y el mosaico se mueven igual (misma transformación, mismo centro): el ojo queda
      // siempre encima de la celda central del mosaico.
      const key = (showMosaic ? 'M' : '') + (showEye ? 'E' : '') + T + O.toFixed(3);
      if (key !== last.wall) {
        last.wall = key;
        if (showEye) {
          eyeStage.style.visibility = 'visible';
          eyeStage.style.opacity = O.toFixed(3);
          eyeStage.style.transform = T;
        } else {
          eyeStage.style.visibility = 'hidden';
        }
        if (showMosaic) {
          wall.style.visibility = 'visible';
          wall.style.opacity = O.toFixed(3);
          wall.style.transform = T;
        } else {
          wall.style.visibility = 'hidden';
        }
      }
    } else if (last.wall !== 'off') {
      last.wall = 'off';
      wall.style.visibility = 'hidden';
      eyeStage.style.visibility = 'hidden';
    }

    // Cierre: título y eslogan
    const oo = Math.round(1000 * smooth(OUTRO_FROM, OUTRO_TO, p));
    if (oo !== last.outro) {
      last.outro = oo;
      outro.style.opacity = (oo / 1000).toFixed(3);
      outro.style.visibility = oo > 0 ? 'visible' : 'hidden';
    }

    dateEl.style.opacity = (1 - smooth(0.005, 0.04, p)).toFixed(3);
    hint.style.opacity = (1 - smooth(0.004, 0.025, p)).toFixed(3);

    // Estrellas. Antes del ojo: deriva lenta + empuje según la velocidad del scroll.
    // Dentro de la pupila pasan por encima del collage; al alejarnos dejan estelas hacia el centro
    // y se apagan cuando aparece el iris.
    const starZ = inEye ? '3' : '0';
    if (starZ !== last.starZ) { last.starZ = starZ; canvas.style.zIndex = starZ; }
    let adv, alpha;
    if (reduce) { adv = 0; alpha = inEye ? 0 : 1; }
    else if (!inEye) { adv = 0.0009 + Math.min(Math.abs(dp) * 9, 0.05); alpha = 1; }
    else { adv = clamp(0.0009 * u + du * 3, -0.06, 0.06); alpha = smooth(0.45, 0.9, u); }
    drawStars(adv, alpha);

    raf = requestAnimationFrame(render);
  }

  let raf = 0;
  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); setPlaying(false, false); }
    else raf = requestAnimationFrame(render);
  });
  raf = requestAnimationFrame(render);
})();
