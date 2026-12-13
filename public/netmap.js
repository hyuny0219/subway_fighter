/*
 * 전체 노선도 (SVG): 역 좌표(coords.js)를 지도처럼 투영해 노선을 그린다.
 *  - 드래그로 이동, 휠·핀치로 확대/축소
 *  - 역 클릭 → onStation(name, clientX, clientY), 노선 클릭 → onLine(lineId)
 *  - 클릭 판정은 화면 거리 기준으로 직접 계산 (작은 역도 손가락으로 누르기 쉽게)
 */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const DOT = (x, y) => `M${x} ${y}l0.0001 0`; // 선 끝 둥근 마개로 그리는 점 (확대해도 크기 일정)

  function create(container, handlers) {
    const svg = mk('svg', { class: 'netmap-svg', role: 'img', 'aria-label': '전체 노선도' }, container);
    const gLines = mk('g', { class: 'nm-lines' }, svg);
    const gRoute = mk('g', { class: 'nm-route' }, svg);
    const gSt = mk('g', { class: 'nm-stations' }, svg);
    const gLabels = mk('g', { class: 'nm-labels' }, svg);
    const gMarks = mk('g', { class: 'nm-marks' }, svg);

    let city = null;
    let lat0 = 37.5;
    let lng0 = 127;
    let kx = 88;
    const ky = 110.57;
    let stations = []; // { name, x, y, lines: [line] }
    let segPaths = []; // { line, pts: [[x,y]...] }
    let bounds = null;
    let view = { x: 0, y: 0, w: 40, h: 40 };

    const project = (c) => [(c[1] - lng0) * kx, (lat0 - c[0]) * ky];
    const pxPerKm = () => container.clientWidth / view.w;

    function render(cityObj, coords) {
      city = cityObj;
      const all = [];
      for (const l of city.lines) for (const s of l.segments) for (const st of s.stations) if (coords[`${l.id}|${st}`]) all.push(coords[`${l.id}|${st}`]);
      lat0 = all.reduce((a, c) => a + c[0], 0) / all.length;
      lng0 = all.reduce((a, c) => a + c[1], 0) / all.length;
      kx = 111.32 * Math.cos((lat0 * Math.PI) / 180);

      // 노선
      gLines.textContent = '';
      segPaths = [];
      for (const l of city.lines) {
        for (const s of l.segments) {
          const pts = s.stations.map((st) => coords[`${l.id}|${st}`]).filter(Boolean).map(project);
          if (pts.length < 2) continue;
          segPaths.push({ line: l, pts });
          mk('path', { d: 'M' + pts.map((p) => p.join(' ')).join('L'), stroke: l.color, class: 'nm-line', 'data-line': l.id }, gLines);
        }
      }
      // 역 (같은 이름은 한 점, 여러 노선 좌표의 평균)
      const byName = new Map();
      for (const l of city.lines)
        for (const s of l.segments)
          for (const st of s.stations) {
            const c = coords[`${l.id}|${st}`];
            if (!c) continue;
            if (!byName.has(st)) byName.set(st, { name: st, pts: [], lines: [] });
            const e = byName.get(st);
            e.pts.push(project(c));
            if (!e.lines.includes(l)) e.lines.push(l);
          }
      stations = [...byName.values()].map((e) => ({
        name: e.name,
        lines: e.lines,
        x: e.pts.reduce((a, p) => a + p[0], 0) / e.pts.length,
        y: e.pts.reduce((a, p) => a + p[1], 0) / e.pts.length,
      }));
      gSt.textContent = '';
      gLabels.textContent = '';
      for (const s of stations) {
        const xfer = s.lines.length > 1;
        if (xfer) mk('path', { d: DOT(s.x, s.y), class: 'nm-xfer-o' }, gSt);
        mk('path', { d: DOT(s.x, s.y), class: xfer ? 'nm-xfer' : 'nm-st', stroke: xfer ? '#fff' : s.lines[0].color }, gSt);
        const t = mk('text', { x: s.x, y: s.y, dx: '0.7em', dy: '0.35em', class: xfer ? 'nm-label xfer' : 'nm-label' }, gLabels);
        t.textContent = s.name.replace(/\(.*?\)/, '');
      }
      const xs = stations.map((s) => s.x);
      const ys = stations.map((s) => s.y);
      bounds = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      clearRoute();
    }

    function apply() {
      const ratio = container.clientHeight / Math.max(1, container.clientWidth);
      view.h = view.w * ratio;
      svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
      const s = pxPerKm();
      gLabels.setAttribute('font-size', (12 / s).toFixed(4));
      gMarks.setAttribute('font-size', (12 / s).toFixed(4));
      svg.classList.toggle('z-xfer', s > 22);
      svg.classList.toggle('z-all', s > 48);
    }

    /** 가운데(km 좌표)와 너비로 보기 */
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
      const w = Math.max(3, (x1 - x0) * 1.25, ((y1 - y0) * 1.25) / ratio);
      setView((x0 + x1) / 2, (y0 + y1) / 2, w);
    }
    /** 역 이름 기준으로 보기 (예: 시청 중심 36km) */
    function focus(name, w) {
      const s = stations.find((x) => x.name === name);
      if (s) setView(s.x, s.y, w || view.w);
    }
    function zoomAt(px, py, factor) {
      const span = bounds ? Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0) * 1.6 : 200;
      const nw = Math.min(span, Math.max(1.2, view.w / factor));
      const f = view.w / nw;
      const ux = view.x + (px / container.clientWidth) * view.w;
      const uy = view.y + (py / container.clientHeight) * view.h;
      view.x = ux - (ux - view.x) / f;
      view.y = uy - (uy - view.y) / f;
      view.w = nw;
      apply();
    }

    /* ---------- 입력: 드래그·휠·핀치·클릭 ---------- */
    const ptrs = new Map();
    let moved = 0;
    let pinch = null;
    svg.addEventListener('pointerdown', (e) => {
      svg.setPointerCapture(e.pointerId);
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
      if (had && ptrs.size === 0 && moved < 8 && e.type === 'pointerup') click(e);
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
    function click(e) {
      const [ux, uy] = toUser(e.clientX, e.clientY);
      const s = pxPerKm();
      // 역: 화면 18px 안의 가장 가까운 역
      let best = null;
      for (const st of stations) {
        const d = Math.hypot(st.x - ux, st.y - uy) * s;
        if (d < 18 && (!best || d < best.d)) best = { st, d };
      }
      if (best) return handlers.onStation && handlers.onStation(best.st.name, e.clientX, e.clientY);
      // 노선: 화면 10px 안의 선분
      let bl = null;
      for (const sp of segPaths) {
        for (let i = 0; i + 1 < sp.pts.length; i++) {
          const d = segDist(ux, uy, sp.pts[i], sp.pts[i + 1]) * s;
          if (d < 10 && (!bl || d < bl.d)) bl = { line: sp.line, d };
        }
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
    /**
     * legs: [{ line, seg, fromIdx, toIdx, dir }], marks: [{ name, kind: 'from'|'via'|'to' }]
     */
    function showRoute(legs, marks, coords) {
      clearRoute();
      if ((!legs || !legs.length) && (!marks || !marks.length)) return;
      for (const l of legs || []) {
        const pts = [];
        for (let k = l.fromIdx; ; k += l.dir) {
          const c = coords[`${l.line.id}|${l.seg.stations[k]}`];
          if (c) pts.push(project(c));
          if (k === l.toIdx || k < 0 || k >= l.seg.stations.length) break;
        }
        if (pts.length < 2) continue;
        const d = 'M' + pts.map((p) => p.join(' ')).join('L');
        mk('path', { d, class: 'nm-route-casing' }, gRoute);
        mk('path', { d, class: 'nm-route-line', stroke: l.line.color }, gRoute);
      }
      if (legs && legs.length) svg.classList.add('has-route');
      const LABEL = { from: '출발', via: '경유', to: '도착' };
      for (const m of marks || []) {
        const st = stations.find((s) => s.name === m.name);
        if (!st) continue;
        mk('path', { d: DOT(st.x, st.y), class: `nm-mark ${m.kind}` }, gMarks);
        const t = mk('text', { x: st.x, y: st.y, dy: '-1.3em', class: `nm-mark-label ${m.kind}` }, gMarks);
        t.textContent = `${LABEL[m.kind]} ${m.name.replace(/\(.*?\)/, '')}`;
      }
    }

    /** 역의 화면 좌표 (clientX, clientY) */
    function pointOf(name) {
      const st = stations.find((x) => x.name === name);
      if (!st) return null;
      const r = container.getBoundingClientRect();
      return { x: r.left + ((st.x - view.x) / view.w) * r.width, y: r.top + ((st.y - view.y) / view.h) * r.height };
    }

    return { render, fit, focus, pointOf, setView, showRoute, clearRoute, zoomIn: () => zoomAt(container.clientWidth / 2, container.clientHeight / 2, 1.5), zoomOut: () => zoomAt(container.clientWidth / 2, container.clientHeight / 2, 1 / 1.5), get city() { return city; } };
  }

  window.NetMap = { create };
})();
