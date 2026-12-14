/*
 * 전체 노선도 — 공식 노선도 스타일 (가로·세로·45도 직선)
 *  배치(schematic.js)는 tools/build-schematic.js 로 미리 계산하고, 여기서는 그리기만 한다.
 *  - 직선만: 역과 꺾임점을 잇는 곧은 선분 (꺾임점은 배치 단계에서 0/45/90도가 되도록 계산)
 *  - 여러 노선이 같은 구간을 지나면 나란히 그림
 *  - 지도 전체를 확대·축소 (선 굵기·글자도 함께), 드래그·핀치 이동, 두 번 탭 확대
 *  - 역 클릭 → onStation(name, clientX, clientY), 노선 클릭 → onLine(lineId)
 */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const r2 = (v) => Math.round(v * 1000) / 1000;

  // 크기 (단위: 역간 거리 1)
  const LINE_W = 0.15;
  const GAP = 0.19; // 나란히 달리는 노선 간격
  const FONT = 0.34;
  // 역 이름 두 줄 (tools/build-schematic.js 의 splitLabel 과 같은 규칙)
  const LABEL_WRAP = 48; // 12방향 × 거리 4단계
  function splitLabel(name, min = 5) {
    const t = name.replace(/\(.*?\)/, '');
    if (t.length < min) return null;
    const dot = t.indexOf('·');
    if (dot > 0) return [t.slice(0, dot + 1), t.slice(dot + 1)];
    const k = Math.ceil(t.length / 2);
    return [t.slice(0, k), t.slice(k)];
  }

  /** 꺾인 선을 옆으로 off 만큼 평행 이동 (모서리는 마이터) */
  function offset(pts, off) {
    if (!off) return pts;
    const n = pts.length;
    const nrm = (p, q) => {
      const vx = q[0] - p[0];
      const vy = q[1] - p[1];
      const l = Math.hypot(vx, vy) || 1;
      return [-vy / l, vx / l];
    };
    return pts.map((p, i) => {
      let nx;
      let ny;
      if (i === 0) [nx, ny] = nrm(pts[0], pts[1]);
      else if (i === n - 1) [nx, ny] = nrm(pts[n - 2], pts[n - 1]);
      else {
        const a = nrm(pts[i - 1], p);
        const b = nrm(p, pts[i + 1]);
        const mx = a[0] + b[0];
        const my = a[1] + b[1];
        const ml = Math.hypot(mx, my) || 1;
        const cos = (mx / ml) * a[0] + (my / ml) * a[1];
        const sc = 1 / Math.max(0.5, cos);
        nx = (mx / ml) * sc;
        ny = (my / ml) * sc;
      }
      return [p[0] + nx * off, p[1] + ny * off];
    });
  }
  const pathD = (pts) => 'M' + pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L');
  /** 꺾인 선의 모서리를 둥글게 (반지름 R, 짧은 선분이면 그 절반까지) */
  function roundPath(pts, R) {
    // 같은 점·일직선 점 정리
    const q = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      const last = q[q.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1e-4) continue;
      if (q.length >= 2) {
        const o = q[q.length - 2];
        const cr = (last[0] - o[0]) * (p[1] - last[1]) - (last[1] - o[1]) * (p[0] - last[0]);
        if (Math.abs(cr) < 1e-6 && (last[0] - o[0]) * (p[0] - last[0]) + (last[1] - o[1]) * (p[1] - last[1]) > 0) {
          q[q.length - 1] = p;
          continue;
        }
      }
      q.push(p);
    }
    let d = `M${r2(q[0][0])} ${r2(q[0][1])}`;
    for (let i = 1; i < q.length - 1; i++) {
      const u = q[i - 1];
      const v = q[i];
      const w = q[i + 1];
      const l1 = Math.hypot(v[0] - u[0], v[1] - u[1]);
      const l2 = Math.hypot(w[0] - v[0], w[1] - v[1]);
      const r = Math.min(R, l1 / 2, l2 / 2);
      const a = [v[0] - ((v[0] - u[0]) / l1) * r, v[1] - ((v[1] - u[1]) / l1) * r];
      const b = [v[0] + ((w[0] - v[0]) / l2) * r, v[1] + ((w[1] - v[1]) / l2) * r];
      d += `L${r2(a[0])} ${r2(a[1])}Q${r2(v[0])} ${r2(v[1])} ${r2(b[0])} ${r2(b[1])}`;
    }
    const z = q[q.length - 1];
    return d + `L${r2(z[0])} ${r2(z[1])}`;
  }

  function create(container, handlers) {
    const svg = mk('svg', { class: 'netmap-svg', role: 'img', 'aria-label': '전체 노선도' }, container);
    const gLines = mk('g', { class: 'sc-lines' }, svg);
    const gRoute = mk('g', { class: 'sc-route' }, svg);
    const gSt = mk('g', { class: 'sc-stations' }, svg);
    const gLabels = mk('g', { class: 'sc-labels', 'font-size': FONT }, svg);
    const gMarks = mk('g', { class: 'sc-marks', 'font-size': FONT * 1.1 }, svg);

    let city = null;
    let S = null;
    let pos = {};
    let stations = [];
    let segs = [];
    let edgeInfo = new Map();
    let piece = () => null;
    let view = { x: 0, y: 0, w: 20, h: 20 };
    const pxPerUnit = () => container.clientWidth / view.w;

    function render(cityObj, schematic) {
      city = cityObj;
      S = schematic;
      pos = {};
      for (const [name, v] of Object.entries(S.nodes)) pos[name] = [v[0], v[1]];
      const lineOrder = Object.fromEntries(city.lines.map((l, i) => [l.id, i]));
      const lineById = Object.fromEntries(city.lines.map((l) => [l.id, l]));

      gLines.textContent = '';
      segs = [];
      // 구간별: 나란히 놓을 노선 순서와 기본 모양(0/45/90도 선분)
      edgeInfo = new Map();
      for (const [a, b, lines, bends] of S.edges) {
        if (!pos[a] || !pos[b]) continue;
        const ls = [...lines].sort((x, y) => lineOrder[x] - lineOrder[y]);
        // 직선만: 역 → (꺾임점) → 역
        const base = [pos[a], ...(bends || []), pos[b]];
        edgeInfo.set(`${a}\u0000${b}`, { a, b, ls, base });
        ls.forEach((id) => {
          for (let i = 0; i + 1 < base.length; i++) segs.push({ line: lineById[id], a: base[i], b: base[i + 1] });
        });
      }
      piece = (a, b, lineId) => {
        let e = edgeInfo.get(`${a}\u0000${b}`);
        let rev = false;
        if (!e) {
          e = edgeInfo.get(`${b}\u0000${a}`);
          rev = true;
        }
        if (!e) return null;
        const i = lineId ? e.ls.indexOf(lineId) : (e.ls.length - 1) / 2;
        const pts = offset(e.base, (i - (e.ls.length - 1) / 2) * GAP);
        return rev ? pts.slice().reverse() : pts;
      };
      // 노선마다 운행 계통을 한 줄로 이어 그리고, 꺾이는 곳은 둥글게
      for (const l of city.lines) {
        const ds = [];
        for (const sg of l.segments) {
          const pts = [];
          for (let i = 0; i + 1 < sg.stations.length; i++) {
            const pc = piece(sg.stations[i], sg.stations[i + 1], l.id);
            if (!pc) continue;
            if (pts.length && Math.hypot(pts[pts.length - 1][0] - pc[0][0], pts[pts.length - 1][1] - pc[0][1]) < 1e-6) pts.push(...pc.slice(1));
            else pts.push(...pc);
          }
          if (pts.length > 1) ds.push(roundPath(pts, 0.5));
        }
        if (ds.length) mk('path', { d: ds.join(''), stroke: l.color, 'stroke-width': LINE_W, class: 'sc-line', 'data-line': l.id }, gLines);
      }

      gSt.textContent = '';
      gLabels.textContent = '';
      stations = [];
      const linesAt = {};
      for (const l of city.lines) for (const s of l.segments) for (const st of s.stations) (linesAt[st] = linesAt[st] || new Set()).add(l);
      const maxPar = {};
      for (const [a, b, lines] of S.edges) {
        maxPar[a] = Math.max(maxPar[a] || 1, lines.length);
        maxPar[b] = Math.max(maxPar[b] || 1, lines.length);
      }
      // 이름 자리 (lp % 12) — tools/build-schematic.js 의 placeLabels 와 같은 순서
      const ANCH = ['start', 'end', 'middle', 'middle', 'start', 'start', 'end', 'end', 'start', 'end', 'start', 'end'];
      const E = 0.15;
      for (const [name, v] of Object.entries(S.nodes)) {
        const [x, y, lp0 = 0] = v;
        const lp = (lp0 % LABEL_WRAP) % 12; // Math.floor(lp0 / 12) 는 역에서 떨어진 거리 단계
        const ls = [...(linesAt[name] || [])];
        const xfer = ls.length > 1;
        stations.push({ name, x, y, lines: ls });
        if (xfer) {
          const r = 0.17 + ((maxPar[name] || 1) - 1) * GAP * 0.5;
          mk('circle', { cx: x, cy: y, r: r2(r), class: 'sc-xfer', 'stroke-width': 0.06 }, gSt);
        } else {
          mk('circle', { cx: x, cy: y, r: 0.1, class: 'sc-st', stroke: ls[0] ? ls[0].color : '#999', 'stroke-width': 0.055 }, gSt);
        }
        if (Array.isArray(lp0)) {
          // 자유 배치: [상자 왼쪽, 상자 위, 두 줄이면 1] — 상자 위에서 0.985em 아래가 첫 줄 글자 바닥선
          const [bx, by, two, fsc] = lp0; // fsc: 자리가 좁아 글자를 줄인 비율
          const wrap = two ? splitLabel(name, 2) : null; // 도구가 두 줄로 정한 이름은 길이와 상관없이 나눔
          const t = mk('text', { x: bx, y: by, dy: '0.985em', 'text-anchor': 'start', class: xfer ? 'sc-label xfer' : 'sc-label' }, gLabels);
          if (fsc) t.setAttribute('font-size', r2(FONT * fsc));
          if (wrap) {
            mk('tspan', {}, t).textContent = wrap[0];
            mk('tspan', { x: bx, dy: '1.15em' }, t).textContent = wrap[1];
          } else t.textContent = name.replace(/\(.*?\)/, '');
          continue;
        }
        const g = ([0.25, 0.48, 0.72, 0.96][Math.floor((lp0 % LABEL_WRAP) / 12)] || 0.25) + (xfer ? ((maxPar[name] || 1) - 1) * GAP * 0.5 : 0);
        const lx = [x + g, x - g, x, x, x + g * 0.75, x + g * 0.75, x - g * 0.75, x - g * 0.75, x - E, x + E, x - E, x + E][lp];
        const ly = [y, y, y - g, y + g, y - g * 0.75, y + g * 0.75, y - g * 0.75, y + g * 0.75, y - g, y - g, y + g, y + g][lp];
        const dy = ['0.35em', '0.35em', '-0.15em', '0.85em', '-0.1em', '0.8em', '-0.1em', '0.8em', '-0.15em', '-0.15em', '0.85em', '0.85em'][lp];
        const wrap = lp0 >= LABEL_WRAP ? splitLabel(name) : null;
        // 두 줄: 옆 자리는 가운데 맞춤, 위 자리는 한 줄 위로 올림, 아래 자리는 그대로 아래로
        const up = wrap ? ([0, 1].includes(lp) ? 0.575 : [2, 4, 6, 8, 9].includes(lp) ? 1.15 : 0) : 0;
        const t = mk('text', { x: r2(lx), y: r2(ly), dy: wrap ? `${(parseFloat(dy) - up).toFixed(3)}em` : dy, 'text-anchor': ANCH[lp], class: xfer ? 'sc-label xfer' : 'sc-label' }, gLabels);
        if (wrap) {
          mk('tspan', {}, t).textContent = wrap[0];
          const t2 = mk('tspan', { x: r2(lx), dy: '1.15em' }, t);
          t2.textContent = wrap[1];
        } else t.textContent = name.replace(/\(.*?\)/, '');
      }
      clearRoute();
    }

    function apply() {
      const ratio = container.clientHeight / Math.max(1, container.clientWidth);
      view.h = view.w * ratio;
      svg.setAttribute('viewBox', `${r2(view.x)} ${r2(view.y)} ${r2(view.w)} ${r2(view.h)}`);
      const s = pxPerUnit();
      // 너무 작아 읽을 수 없는 글자는 숨김 (환승역 이름은 조금 더 오래 보임)
      svg.classList.toggle('z-far', s * FONT < 7);
      svg.classList.toggle('z-very-far', s * FONT < 4.5);
    }
    function setView(cx, cy, w) {
      const ratio = container.clientHeight / Math.max(1, container.clientWidth);
      view = { x: cx - w / 2, y: cy - (w * ratio) / 2, w, h: w * ratio };
      apply();
    }
    function fit(names) {
      let pts = stations;
      if (names && names.length) pts = stations.filter((s) => names.includes(s.name));
      if (!pts.length) return;
      const x0 = Math.min(...pts.map((p) => p.x));
      const x1 = Math.max(...pts.map((p) => p.x));
      const y0 = Math.min(...pts.map((p) => p.y));
      const y1 = Math.max(...pts.map((p) => p.y));
      const ratio = container.clientHeight / Math.max(1, container.clientWidth);
      const w = Math.max(6, x1 - x0 + 3, (y1 - y0 + 3) / ratio);
      setView((x0 + x1) / 2, (y0 + y1) / 2, w);
    }
    /** 역 중심으로, 글자가 화면에서 약 fontPx 픽셀이 되게 */
    function focus(name, fontPx) {
      const st = stations.find((x) => x.name === name) || stations[0];
      setView(st.x, st.y, container.clientWidth / ((fontPx || 12) / FONT));
    }
    function zoomAt(px, py, factor) {
      const span = S ? Math.max(S.w, S.h) * 1.3 : 100;
      const minW = container.clientWidth / (40 / FONT); // 글자 40px 까지 확대
      const nw = Math.min(span, Math.max(minW, view.w / factor));
      const f = view.w / nw;
      const ux = view.x + (px / container.clientWidth) * view.w;
      const uy = view.y + (py / container.clientHeight) * view.h;
      view.x = ux - (ux - view.x) / f;
      view.y = uy - (uy - view.y) / f;
      view.w = nw;
      apply();
    }

    /* ---------- 입력 ---------- */
    const ptrs = new Map();
    let moved = 0;
    let pinch = null;
    let lastTap = 0;
    let lastTapPos = [0, 0];
    let tapTimer = null;
    svg.addEventListener('pointerdown', (e) => {
      svg.setPointerCapture(e.pointerId);
      if (handlers.onInteract) handlers.onInteract();
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) moved = 0;
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
      }
    });
    svg.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (ptrs.size === 1) {
        moved += Math.abs(dx) + Math.abs(dy);
        view.x -= (dx / container.clientWidth) * view.w;
        view.y -= (dy / container.clientHeight) * view.h;
        apply();
      } else if (ptrs.size === 2 && pinch) {
        moved += 99;
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const r = container.getBoundingClientRect();
        zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, d / pinch.d);
        pinch.d = d;
      }
    });
    const up = (e) => {
      const had = ptrs.has(e.pointerId);
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (!(had && ptrs.size === 0 && moved < 8 && e.type === 'pointerup')) return;
      const now = Date.now();
      const r = container.getBoundingClientRect();
      if (now - lastTap < 280 && Math.hypot(e.clientX - lastTapPos[0], e.clientY - lastTapPos[1]) < 30) {
        // 두 번 탭 → 그 자리 확대
        clearTimeout(tapTimer);
        lastTap = 0;
        zoomAt(e.clientX - r.left, e.clientY - r.top, 1.8);
        return;
      }
      lastTap = now;
      lastTapPos = [e.clientX, e.clientY];
      const cx = e.clientX;
      const cy = e.clientY;
      clearTimeout(tapTimer);
      const touch = e.pointerType === 'touch';
      tapTimer = setTimeout(() => click(cx, cy, touch), touch ? 280 : 0);
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = container.getBoundingClientRect();
        zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016));
      },
      { passive: false }
    );
    window.addEventListener('resize', () => city && apply());

    function toUser(clientX, clientY) {
      const r = container.getBoundingClientRect();
      return [view.x + ((clientX - r.left) / r.width) * view.w, view.y + ((clientY - r.top) / r.height) * view.h];
    }
    function click(cx, cy, touch) {
      const [ux, uy] = toUser(cx, cy);
      const s = pxPerUnit();
      // 역 사이가 손가락(마우스는 더 작게)보다 좁게 보이면 먼저 그 자리를 확대
      if (s < (touch ? 18 : 9)) {
        const r = container.getBoundingClientRect();
        zoomAt(cx - r.left, cy - r.top, Math.min(3, 26 / s));
        if (handlers.onZoomTap) handlers.onZoomTap();
        return;
      }
      // 역 인식 반경: 역 간격의 45% (8~22px) — 멀리서 보면 선을 누르기 쉽게
      const hitR = Math.min(22, Math.max(8, s * 0.45));
      let best = null;
      for (const st of stations) {
        const d = Math.hypot(st.x - ux, st.y - uy) * s;
        if (d < hitR && (!best || d < best.d)) best = { st, d };
      }
      if (best) return handlers.onStation && handlers.onStation(best.st.name, cx, cy);
      let bl = null;
      for (const sg of segs) {
        const d = segDist(ux, uy, sg.a, sg.b) * s;
        if (d < 12 && (!bl || d < bl.d)) bl = { line: sg.line, d };
      }
      if (bl) return handlers.onLine && handlers.onLine(bl.line.id);
      if (handlers.onEmpty) handlers.onEmpty();
    }
    function segDist(px, py, a, b) {
      const vx = b[0] - a[0];
      const vy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / (vx * vx + vy * vy || 1)));
      return Math.hypot(px - (a[0] + t * vx), py - (a[1] + t * vy));
    }

    /* ---------- 경로 강조 ---------- */
    function clearRoute() {
      gRoute.textContent = '';
      gMarks.textContent = '';
      svg.classList.remove('has-route');
    }
    /** legs: [{ line, seg, fromIdx, toIdx, dir }], marks: [{ name, kind }] */
    function showRoute(legs, marks) {
      clearRoute();
      if ((!legs || !legs.length) && (!marks || !marks.length)) return;
      for (const l of legs || []) {
        const parts = [];
        for (let k = l.fromIdx; k !== l.toIdx; k += l.dir) {
          if (k < 0 || k + l.dir < 0 || k + l.dir >= l.seg.stations.length) break;
          const pc = piece(l.seg.stations[k], l.seg.stations[k + l.dir], null);
          if (pc) parts.push(pathD(pc));
        }
        if (!parts.length) continue;
        const d = parts.join('');
        mk('path', { d, class: 'sc-route-casing', 'stroke-width': 0.44 }, gRoute);
        const missed = l.board === null; // 막차가 끊겨 탈 수 없는 구간은 점선
        mk('path', { d, class: missed ? 'sc-route-line missed' : 'sc-route-line', stroke: l.line.color, 'stroke-width': 0.26 }, gRoute);
      }
      if (legs && legs.length) svg.classList.add('has-route');
      const LABEL = { from: '출발', via: '경유', to: '도착', cut: '막차 끊김' };
      for (const m of marks || []) {
        const p = pos[m.name];
        if (!p) continue;
        mk('circle', { cx: p[0], cy: p[1], r: 0.3, class: `sc-mark ${m.kind}`, 'stroke-width': 0.08 }, gMarks);
        const t = mk('text', { x: p[0], y: p[1] - 0.48, 'text-anchor': 'middle', class: `sc-mark-label ${m.kind}` }, gMarks);
        t.textContent = `${LABEL[m.kind]} ${m.name.replace(/\(.*?\)/, '')}${m.note ? ` · ${m.note}` : ''}`;
        if (m.note) t.classList.add('noted');
      }
    }
    /** 경로 전체가 보이게 */
    function fitRoute(names) {
      fit(names);
    }

    function pointOf(name) {
      const p = pos[name];
      if (!p) return null;
      const r = container.getBoundingClientRect();
      return { x: r.left + ((p[0] - view.x) / view.w) * r.width, y: r.top + ((p[1] - view.y) / view.h) * r.height };
    }

    return {
      render,
      fit,
      fitRoute,
      focus,
      setView,
      showRoute,
      clearRoute,
      pointOf,
      get scale() {
        return pxPerUnit();
      },
      zoomIn: () => zoomAt(container.clientWidth / 2, container.clientHeight / 2, 1.5),
      zoomOut: () => zoomAt(container.clientWidth / 2, container.clientHeight / 2, 1 / 1.5),
      get city() {
        return city;
      },
    };
  }

  window.NetMap = { create };
})();
