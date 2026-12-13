/*
 * 공식 노선도 스타일(직선·45도) 배치 만들기 → public/schematic.js
 *
 *  1) 실제 위치(coords.js)에서 시작
 *  2) 반복 계산: 역 간격 고르게(스프링) + 겹치지 않게(반발) + 선 방향을 0/45/90도로(스냅)
 *     + 직선 구간은 곧게(굽힘 억제) + 실제 위치에서 너무 벗어나지 않게(약한 고정)
 *  3) 역 이름 자리: 선·역·다른 이름과 덜 겹치는 8방향 중 하나
 *
 *  실행: node tools/build-schematic.js   (도시별로 수 초)
 */
const fs = require('fs');
const path = require('path');
const { CITIES } = require('../public/data.js');
global.window = {};
require('../public/coords.js');
const COORDS = window.SUBWAY_COORDS;

const OCT = [...Array(8)].map((_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
const snapDir = (dx, dy) => {
  // 가로·세로 우선: 대각선에 아주 가까울 때(±13°)만 45도
  const a = Math.atan2(dy, dx);
  let k = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
  if (k % 2 === 1 && Math.abs(a - Math.round(a / (Math.PI / 4)) * (Math.PI / 4)) > (13 * Math.PI) / 180) {
    k = ((Math.round(a / (Math.PI / 2)) * 2) % 8 + 8) % 8;
  }
  return OCT[k];
};

function layoutCity(city, opts) {
  const o = Object.assign({ iters: 3000 }, opts);
  // 노드: 역 이름 (환승역은 한 점)
  const idx = new Map();
  const nodes = [];
  const geo = (name) => {
    const pts = [];
    for (const l of city.lines) if (COORDS[`${l.id}|${name}`]) pts.push(COORDS[`${l.id}|${name}`]);
    return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  };
  const node = (name) => {
    if (!idx.has(name)) {
      idx.set(name, nodes.length);
      nodes.push({ name, lines: new Set(), nb: new Set() });
    }
    return idx.get(name);
  };
  const edgeMap = new Map();
  for (const l of city.lines)
    for (const s of l.segments)
      for (let i = 0; i < s.stations.length; i++) {
        const a = node(s.stations[i]);
        nodes[a].lines.add(l.id);
        if (i + 1 < s.stations.length) {
          const b = node(s.stations[i + 1]);
          if (a === b) continue;
          nodes[a].nb.add(b);
          nodes[b].nb.add(a);
          const k = a < b ? `${a}-${b}` : `${b}-${a}`;
          if (!edgeMap.has(k)) edgeMap.set(k, { a: Math.min(a, b), b: Math.max(a, b), lines: [] });
          if (!edgeMap.get(k).lines.includes(l.id)) edgeMap.get(k).lines.push(l.id);
        }
      }
  const edges = [...edgeMap.values()];
  // 노선 흐름: 각 구간의 방향을 앞뒤 역까지 본 방향으로 (같은 노선은 한 방향으로 곧게)
  for (const l of city.lines)
    for (const s of l.segments) {
      const ids = s.stations.map((n) => idx.get(n));
      for (let i = 0; i + 1 < ids.length; i++) {
        const a = ids[i];
        const b = ids[i + 1];
        if (a === b) continue;
        const e = edgeMap.get(a < b ? `${a}-${b}` : `${b}-${a}`);
        if (e.flow) continue;
        const p0 = ids[Math.max(0, i - 2)];
        const p1 = ids[Math.min(ids.length - 1, i + 3)];
        // e.a→e.b 방향 기준으로 저장
        e.flow = a === e.a ? [p0, p1] : [p1, p0];
      }
    }

  // 초기 위치: 실제 좌표(km) → 중간 역간 거리가 1 이 되게
  const lat0 = nodes.reduce((a, n) => a + geo(n.name)[0], 0) / nodes.length;
  const kx = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  for (const n of nodes) {
    const g = geo(n.name);
    n.x = g[1] * kx;
    n.y = -g[0] * 110.57;
  }
  const lens = edges.map((e) => Math.hypot(nodes[e.a].x - nodes[e.b].x, nodes[e.a].y - nodes[e.b].y)).sort((a, b) => a - b);
  const med = lens[Math.floor(lens.length / 2)];
  for (const n of nodes) {
    n.x /= med;
    n.y /= med;
    n.ax = n.x; // 고정점 (실제 위치)
    n.ay = n.y;
  }
  // 도심은 넓게, 외곽은 좁게: 중심(수도권은 시청)에서의 실제 거리로 목표 역간 길이를 정함
  const cName = opts.center && idx.has(opts.center) ? opts.center : null;
  const cx0 = cName ? nodes[idx.get(cName)].x : nodes.reduce((a, n) => a + n.x, 0) / nodes.length;
  const cy0 = cName ? nodes[idx.get(cName)].y : nodes.reduce((a, n) => a + n.y, 0) / nodes.length;
  const kmPerUnit = med;
  for (const e of edges) {
    const A = nodes[e.a];
    const B = nodes[e.b];
    const dkm = (Math.hypot((A.x + B.x) / 2 - cx0, (A.y + B.y) / 2 - cy0) * kmPerUnit);
    const r = opts.coreKm || 6;
    const Lc = opts.coreL || 1.3;
    e.L = dkm < r ? Lc : Math.max(0.62, Lc - ((dkm - r) / (opts.fadeKm || 22)) * (Lc - 0.62));
    // 도심 한가운데(innerKm 안)는 더 넓게
    if (opts.innerKm && dkm < opts.innerKm) e.L = opts.innerL || Lc * 1.35;
  }

  // 같은 노선에서 이어지는 두 이웃 (곧게 펴기용)
  const chains = [];
  for (const l of city.lines)
    for (const s of l.segments)
      for (let i = 1; i + 1 < s.stations.length; i++) {
        const a = idx.get(s.stations[i - 1]);
        const b = idx.get(s.stations[i]);
        const c = idx.get(s.stations[i + 1]);
        if (a !== b && b !== c && a !== c) chains.push([a, b, c]);
      }

  const N = nodes.length;
  // 사각형 틀: 처음 모양의 넓이를 줄이며 가로세로 비율(aspect)의 틀 안으로 모음
  const aspect = o.aspect || 1.3;
  let box0 = null;
  let boxT = null;
  let box = null;
  const clampBox = () => {
    if (!box) return;
    for (const n of nodes) {
      n.x = Math.min(box.x1, Math.max(box.x0, n.x));
      n.y = Math.min(box.y1, Math.max(box.y0, n.y));
    }
  };
  const fx = new Float64Array(N);
  const fy = new Float64Array(N);
  for (let it = 0; it < o.iters; it++) {
    const t = it / o.iters;
    if (t >= 0.2 && !box0) {
      const xs = nodes.map((n) => n.x);
      const ys = nodes.map((n) => n.y);
      box0 = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      // 중심부(가장 붐비는 곳)는 그대로 두고 외곽을 접어 넣을 만큼의 넓이
      const area = edges.reduce((a, e) => a + e.L * e.L, 0) * (o.density || 1.15);
      const W = Math.sqrt(area * aspect);
      const H = W / aspect;
      const cx = cName ? nodes[idx.get(cName)].x : (box0.x0 + box0.x1) / 2;
      const cy = cName ? nodes[idx.get(cName)].y : (box0.y0 + box0.y1) / 2;
      boxT = { x0: cx - W / 2, x1: cx + W / 2, y0: cy - H / 2, y1: cy + H / 2 };
    }
    if (box0) {
      const u = Math.min(1, (t - 0.2) / 0.4);
      const L = (a, b) => a + (b - a) * u;
      box = { x0: L(Math.min(box0.x0, boxT.x0), boxT.x0), x1: L(Math.max(box0.x1, boxT.x1), boxT.x1), y0: L(Math.min(box0.y0, boxT.y0), boxT.y0), y1: L(Math.max(box0.y1, boxT.y1), boxT.y1) };
    }
    const step = 0.35 * (1 - t) + 0.04;
    const snapW = t < 0.2 ? 0 : Math.min(1, (t - 0.2) / 0.35); // 뒤로 갈수록 45도 스냅을 강하게
    const anchorW = 0.01 * Math.max(0, 1 - t * 3);
    fx.fill(0);
    fy.fill(0);

    // 1) 스프링 + 45도 스냅 (방향은 노선 흐름 기준)
    for (const e of edges) {
      const A = nodes[e.a];
      const B = nodes[e.b];
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const len = Math.hypot(dx, dy) || 1e-6;
      const ux = dx / len;
      const uy = dy / len;
      let fdx = dx;
      let fdy = dy;
      if (e.flow) {
        const F0 = nodes[e.flow[0]];
        const F1 = nodes[e.flow[1]];
        // 도심(긴 목표 길이)은 구간 자체 방향, 외곽은 노선 흐름을 따름
        const fw = e.L > 2 ? (o.coreFlow ?? 0.35) : 0.6;
        const fl = Math.hypot(F1.x - F0.x, F1.y - F0.y) || 1;
        fdx = ((F1.x - F0.x) / fl) * fw + (dx / len) * (1 - fw);
        fdy = ((F1.y - F0.y) / fl) * fw + (dy / len) * (1 - fw);
      }
      const [sx, sy] = snapDir(fdx, fdy);
      const tx = ux * (1 - snapW) + sx * snapW;
      const ty = uy * (1 - snapW) + sy * snapW;
      const tl = Math.hypot(tx, ty) || 1;
      const L = e.L;
      const cx = A.x + (tx / tl) * L - B.x;
      const cy = A.y + (ty / tl) * L - B.y;
      fx[e.b] += cx * 0.5;
      fy[e.b] += cy * 0.5;
      fx[e.a] -= cx * 0.5;
      fy[e.a] -= cy * 0.5;
    }
    // 2) 곧게: 가운데 역을 양옆의 중점 쪽으로
    for (const [a, b, c] of chains) {
      const mx = (nodes[a].x + nodes[c].x) / 2;
      const my = (nodes[a].y + nodes[c].y) / 2;
      const sw = 0.1 + 0.3 * snapW; // 후반에 더 곧게
      fx[b] += (mx - nodes[b].x) * sw;
      fy[b] += (my - nodes[b].y) * sw;
    }
    // 3) 반발: 가까운 역끼리 (격자 버킷)
    const R = 0.9;
    const grid = new Map();
    const key = (x, y) => `${Math.floor(x / R)},${Math.floor(y / R)}`;
    nodes.forEach((n, i) => {
      const k = key(n.x, n.y);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    });
    nodes.forEach((n, i) => {
      const gx = Math.floor(n.x / R);
      const gy = Math.floor(n.y / R);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of grid.get(`${gx + dx},${gy + dy}`) || []) {
            if (j <= i) continue;
            const m = nodes[j];
            let vx = m.x - n.x;
            let vy = m.y - n.y;
            let d = Math.hypot(vx, vy);
            if (d >= R) continue;
            if (d < 1e-6) (vx = Math.random() - 0.5), (vy = Math.random() - 0.5), (d = Math.hypot(vx, vy));
            const f = ((R - d) / d) * 0.5;
            fx[i] -= vx * f;
            fy[i] -= vy * f;
            fx[j] += vx * f;
            fy[j] += vy * f;
          }
        }
    });
    // 4) 역이 상관없는 선 위에 올라가지 않게
    if (it % 4 === 0) {
      for (const e of edges) {
        const A = nodes[e.a];
        const B = nodes[e.b];
        const x0 = Math.min(A.x, B.x) - 0.6;
        const x1 = Math.max(A.x, B.x) + 0.6;
        const y0 = Math.min(A.y, B.y) - 0.6;
        const y1 = Math.max(A.y, B.y) + 0.6;
        for (let gx = Math.floor(x0 / R); gx <= Math.floor(x1 / R); gx++)
          for (let gy = Math.floor(y0 / R); gy <= Math.floor(y1 / R); gy++)
            for (const i of grid.get(`${gx},${gy}`) || []) {
              if (i === e.a || i === e.b) continue;
              const P = nodes[i];
              const vx = B.x - A.x;
              const vy = B.y - A.y;
              const tt = Math.max(0, Math.min(1, ((P.x - A.x) * vx + (P.y - A.y) * vy) / (vx * vx + vy * vy || 1)));
              const qx = A.x + tt * vx;
              const qy = A.y + tt * vy;
              const d = Math.hypot(P.x - qx, P.y - qy);
              if (d < 0.45 && tt > 0.02 && tt < 0.98) {
                const f = ((0.45 - d) / (d || 1e-3)) * 0.8;
                fx[i] += (P.x - qx) * f;
                fy[i] += (P.y - qy) * f;
                fx[e.a] -= ((P.x - qx) * f) / 2;
                fy[e.a] -= ((P.y - qy) * f) / 2;
                fx[e.b] -= ((P.x - qx) * f) / 2;
                fy[e.b] -= ((P.y - qy) * f) / 2;
              }
            }
      }
    }
    // 5) 실제 위치로 약하게
    for (let i = 0; i < N; i++) {
      fx[i] += (nodes[i].ax - nodes[i].x) * anchorW;
      fy[i] += (nodes[i].ay - nodes[i].y) * anchorW;
    }
    for (let i = 0; i < N; i++) {
      const m = Math.hypot(fx[i], fy[i]);
      const lim = 0.5;
      const s = m > lim ? lim / m : 1;
      nodes[i].x += fx[i] * step * s * 2;
      nodes[i].y += fy[i] * step * s * 2;
    }
    clampBox();
  }

  // 마무리: 각 구간의 방향을 0/45/90도 중 하나로 고정하고, 그 방향에 수직인 오차만 없앤다
  // (길이는 목표 근처로 약하게, 역끼리는 겹치지 않게)
  for (const e of edges) {
    const A = nodes[e.a];
    const B = nodes[e.b];
    let fdx = B.x - A.x;
    let fdy = B.y - A.y;
    if (e.flow) {
      const F0 = nodes[e.flow[0]];
      const F1 = nodes[e.flow[1]];
      const fw = e.L > 2 ? (o.coreFlow ?? 0.35) : 0.5;
      const fl = Math.hypot(F1.x - F0.x, F1.y - F0.y) || 1;
      const ol = Math.hypot(fdx, fdy) || 1;
      fdx = ((F1.x - F0.x) / fl) * fw + (fdx / ol) * (1 - fw);
      fdy = ((F1.y - F0.y) / fl) * fw + (fdy / ol) * (1 - fw);
    }
    // 실제 구간 방향과 45도 넘게 어긋나면 구간 자체 방향을 따름
    const own = snapDir(B.x - A.x, B.y - A.y);
    const fl = snapDir(fdx, fdy);
    e.d = own[0] * fl[0] + own[1] * fl[1] > 0.6 ? fl : own;
  }
  const fin = o.finIters || 2500;
  const ROUNDS = 10;
  for (let it = 0; it < fin * ROUNDS; it++) {
    clampBox();
    // 라운드마다: 아직 3도 넘게 어긋난 구간은 지금 모양에 맞는 방향으로 다시 고름 (모순되는 고리 해소)
    if (it > 0 && it % fin === 0) {
      for (const e of edges) {
        const A = nodes[e.a];
        const B = nodes[e.b];
        const ang = Math.atan2(B.y - A.y, B.x - A.x);
        const k = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
        if (Math.abs(ang - k) > (3 * Math.PI) / 180) e.d = snapDir(B.x - A.x, B.y - A.y);
      }
    }
    for (const e of edges) {
      const A = nodes[e.a];
      const B = nodes[e.b];
      const [dx, dy] = e.d;
      const nx = -dy;
      const ny = dx;
      const vx = B.x - A.x;
      const vy = B.y - A.y;
      const perp = nx * vx + ny * vy;
      A.x += nx * perp * 0.5;
      A.y += ny * perp * 0.5;
      B.x -= nx * perp * 0.5;
      B.y -= ny * perp * 0.5;
      const along = dx * (B.x - A.x) + dy * (B.y - A.y);
      const k = along < e.L * 0.3 ? 0.5 : 0.004;
      const c = (e.L - along) * k * 0.5;
      A.x -= dx * c;
      A.y -= dy * c;
      B.x += dx * c;
      B.y += dy * c;
    }
    if (it % 3 === 0) {
      const R = o.finR || 0.62;
      const grid = new Map();
      nodes.forEach((n, i) => {
        const k = `${Math.floor(n.x / R)},${Math.floor(n.y / R)}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      });
      nodes.forEach((n, i) => {
        const gx = Math.floor(n.x / R);
        const gy = Math.floor(n.y / R);
        for (let ddx = -1; ddx <= 1; ddx++)
          for (let ddy = -1; ddy <= 1; ddy++)
            for (const j of grid.get(`${gx + ddx},${gy + ddy}`) || []) {
              if (j <= i) continue;
              const m = nodes[j];
              const vx = m.x - n.x;
              const vy = m.y - n.y;
              const d = Math.hypot(vx, vy) || 1e-6;
              if (d >= R) continue;
              const f = ((R - d) / d) * 0.25;
              n.x -= vx * f;
              n.y -= vy * f;
              m.x += vx * f;
              m.y += vy * f;
            }
      });
    }
  }

  // 품질: 45도에서 벗어난 각도
  let dev = 0;
  let bad = 0;
  for (const e of edges) {
    const A = nodes[e.a];
    const B = nodes[e.b];
    const a = Math.atan2(B.y - A.y, B.x - A.x);
    const k = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
    dev = Math.max(dev, Math.abs(a - k));
    if (Math.abs(a - k) > (3 * Math.PI) / 180) bad++;
  }

  // 품질: 서로 이웃하지 않은 구간끼리 교차하는 수
  let cross = 0;
  const inter = (p1, p2, p3, p4) => {
    const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const d1 = d(p3, p4, p1);
    const d2 = d(p3, p4, p2);
    const d3 = d(p1, p2, p3);
    const d4 = d(p1, p2, p4);
    return d1 * d2 < 0 && d3 * d4 < 0;
  };
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i];
      const b = edges[j];
      if (a.a === b.a || a.a === b.b || a.b === b.a || a.b === b.b) continue;
      if (inter(nodes[a.a], nodes[a.b], nodes[b.a], nodes[b.b])) cross++;
    }

  // 정규화: 왼쪽 위 (0,0)
  const minX = Math.min(...nodes.map((n) => n.x)) - 1.5;
  const minY = Math.min(...nodes.map((n) => n.y)) - 1.5;
  for (const n of nodes) {
    n.x = Math.round((n.x - minX) * 100) / 100;
    n.y = Math.round((n.y - minY) * 100) / 100;
  }
  const W = Math.max(...nodes.map((n) => n.x)) + 1.5;
  const H = Math.max(...nodes.map((n) => n.y)) + 1.5;

  placeLabels(nodes, edges, o.font || 0.34);
  return {
    w: Math.round(W * 100) / 100,
    h: Math.round(H * 100) / 100,
    nodes: Object.fromEntries(nodes.map((n) => [n.name, [n.x, n.y, n.lp]])),
    edges: edges.map((e) => [nodes[e.a].name, nodes[e.b].name, e.lines]),
    maxDevDeg: Math.round((dev * 180) / Math.PI),
    offEdges: `${bad}/${edges.length}`,
    crossings: cross,
  };
}

/* 역 이름 자리 고르기: 0=오른쪽 1=왼쪽 2=위 3=아래 4=오른쪽위 5=오른쪽아래 6=왼쪽위 7=왼쪽아래 */
function placeLabels(nodes, edges, fs) {
  const placed = [];
  const boxOf = (n, p) => {
    const w = n.name.replace(/\(.*?\)/, '').length * fs * 0.98 + 0.05;
    const h = fs * 1.15;
    const g = 0.22;
    const dx = [g, -g - w, -w / 2, -w / 2, g * 0.7, g * 0.7, -g * 0.7 - w, -g * 0.7 - w][p];
    const dy = [-h / 2, -h / 2, -g - h, g, -g * 0.7 - h, g * 0.7, -g * 0.7 - h, g * 0.7][p];
    return [n.x + dx, n.y + dy, n.x + dx + w, n.y + dy + h];
  };
  const hitBox = (b, x0, y0, x1, y1) => !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1);
  const segHits = (b, A, B) => {
    for (let k = 1; k < 10; k++) {
      const x = A.x + ((B.x - A.x) * k) / 10;
      const y = A.y + ((B.y - A.y) * k) / 10;
      if (x > b[0] && x < b[2] && y > b[1] && y < b[3]) return true;
    }
    return false;
  };
  const order = nodes.map((n, i) => i).sort((a, b) => nodes[b].lines.size - nodes[a].lines.size);
  for (const i of order) {
    const n = nodes[i];
    let best = null;
    for (let p = 0; p < 8; p++) {
      const b = boxOf(n, p);
      let cost = p < 2 ? 0 : p < 4 ? 0.4 : 0.6; // 좌우를 선호
      for (const e of edges) {
        const A = nodes[e.a];
        const B = nodes[e.b];
        if (Math.max(A.x, B.x) < b[0] - 1 || Math.min(A.x, B.x) > b[2] + 1 || Math.max(A.y, B.y) < b[1] - 1 || Math.min(A.y, B.y) > b[3] + 1) continue;
        if (segHits(b, A, B)) cost += 3;
      }
      for (const m of nodes) if (m !== n && hitBox(b, m.x - 0.18, m.y - 0.18, m.x + 0.18, m.y + 0.18)) cost += 4;
      for (const q of placed) if (hitBox(b, q[0], q[1], q[2], q[3])) cost += 5;
      if (!best || cost < best.cost) best = { p, cost, b };
    }
    n.lp = best.p;
    placed.push(best.b);
  }
}

const out = {};
for (const city of CITIES) {
  const t0 = Date.now();
  const ov = process.env.SC_OPTS ? JSON.parse(process.env.SC_OPTS) : {};
  if (process.env.SC_ONLY && process.env.SC_ONLY !== city.id) continue;
  const r = layoutCity(city, Object.assign({}, city.id === 'capital' ? { iters: 6000, finIters: 1500, center: '시청', coreKm: 5, fadeKm: 18, coreL: 2.2, coreFlow: 0.6, density: 1.0, aspect: 1.25, finR: 0.85, innerKm: 3, innerL: 3.0 } : { iters: 3000, finIters: 800, coreKm: 4, fadeKm: 14 }, city.id === 'capital' ? ov : {}));
  out[city.id] = r;
  console.log(`${city.name}: 역 ${Object.keys(r.nodes).length}개, ${r.w}×${r.h}, 최대 각도 오차 ${r.maxDevDeg}°, 3°넘는 구간 ${r.offEdges}, 교차 ${r.crossings}, ${Date.now() - t0}ms`);
}
fs.writeFileSync(
  path.join(__dirname, '../public/schematic.js'),
  `/* 공식 노선도 스타일 배치 — tools/build-schematic.js 로 생성 (단위: 역간 거리 1). nodes: 역 → [x, y, 이름 위치] */\nwindow.SUBWAY_SCHEMATIC = ${JSON.stringify(out)};\n`
);
