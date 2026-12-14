/*
 * 공식 노선도 스타일(직선·45도) 배치 만들기 → public/schematic.js
 *
 *  공식 노선도처럼 "주요 역(환승역·종점·분기역) 사이는 곧은 선(꺾임은 최대 한 번)" 으로 그린다.
 *   1) 주요 역만 남긴 작은 그래프를 실제 위치에서 시작해 배치
 *      - 역 간격: 도심은 넓게, 외곽은 좁게 (주요 역 사이의 역 수만큼 길게)
 *      - 사각형 틀 안으로 모으고, 방향은 가로·세로·45도로 (가로·세로 우선)
 *      - 겹치지 않게 반발, 같은 노선은 곧게
 *   2) 주요 역 사이는 곧은 선 하나, 0/45/90도가 아니면 꺾임 한 번 (가로·세로 + 45도)
 *   3) 그 사이 역들은 선 위에 같은 간격으로
 *   4) 역 이름은 선·역·다른 이름과 덜 겹치는 8방향 중 하나
 *
 *  실행: node tools/build-schematic.js
 */
const fs = require('fs');
const path = require('path');
const { CITIES } = require('../public/data.js');
global.window = {};
require('../public/coords.js');
const COORDS = window.SUBWAY_COORDS;

const OCT = [...Array(8)].map((_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
const RAD45 = Math.PI / 4;
/** 가장 가까운 0/45/90도 (가로·세로 우선: 대각선은 ±13° 안일 때만) */
function snapDir(dx, dy) {
  const a = Math.atan2(dy, dx);
  let k = ((Math.round(a / RAD45) % 8) + 8) % 8;
  if (k % 2 === 1 && Math.abs(a - Math.round(a / RAD45) * RAD45) > (13 * Math.PI) / 180) k = ((Math.round(a / (Math.PI / 2)) * 2) % 8 + 8) % 8;
  return OCT[k];
}
const devDeg = (dx, dy) => {
  const a = Math.atan2(dy, dx);
  return (Math.abs(a - Math.round(a / RAD45) * RAD45) * 180) / Math.PI;
};

function layoutCity(city, o) {
  /* ---------- 역 그래프 ---------- */
  const linesAt = new Map();
  const nbs = new Map();
  const ends = new Set();
  for (const l of city.lines)
    for (const s of l.segments) {
      const st = s.stations;
      if (!s.loop) {
        ends.add(st[0]);
        ends.add(st[st.length - 1]);
      }
      st.forEach((n, i) => {
        if (!linesAt.has(n)) linesAt.set(n, new Set());
        linesAt.get(n).add(l.id);
        if (!nbs.has(n)) nbs.set(n, new Set());
        if (i > 0 && st[i - 1] !== n) nbs.get(n).add(st[i - 1]);
        if (i + 1 < st.length && st[i + 1] !== n) nbs.get(n).add(st[i + 1]);
      });
    }
  const forcedKeys = new Set();
  const isKey = (n) => linesAt.get(n).size > 1 || nbs.get(n).size !== 2 || ends.has(n) || forcedKeys.has(n);

  /* ---------- 주요 역 사이 구간(체인) ---------- */
  // 같은 두 주요 역을 서로 다른 역들로 잇는 구간이 둘 이상이면(예: 도곡~수서 3호선/수인분당선)
  // 겹치지 않도록 한쪽의 가운데 역도 주요 역으로 삼아 따로 배치한다
  let chainMap;
  for (let pass = 0; pass < 5; pass++) {
    chainMap = new Map();
    for (const l of city.lines)
      for (const s of l.segments) {
        const st = s.stations;
        let start = 0;
        for (let i = 1; i < st.length; i++) {
          if (!isKey(st[i]) && i < st.length - 1) continue;
          const a = st[start];
          const b = st[i];
          const mids = st.slice(start + 1, i);
          const fwd = `${a}|${mids.join(',')}|${b}`;
          const rev = `${b}|${[...mids].reverse().join(',')}|${a}`;
          const isRev = chainMap.has(rev);
          const key = isRev ? rev : fwd;
          if (!chainMap.has(key)) chainMap.set(key, { a, b, mids, lines: [] });
          const c = chainMap.get(key);
          if (!c.lines.includes(l.id)) c.lines.push(l.id);
          start = i;
        }
      }

    const byPair = new Map();
    for (const c of chainMap.values()) {
      const k = [c.a, c.b].sort().join('|');
      if (!byPair.has(k)) byPair.set(k, []);
      byPair.get(k).push(c);
    }
    let added = 0;
    for (const group of byPair.values())
      for (const c of group.sort((x, y) => x.mids.length - y.mids.length).slice(1)) {
        if (!c.mids.length) continue;
        forcedKeys.add(c.mids[Math.floor(c.mids.length / 2)]);
        added++;
      }
    if (!added) break;
  }
  const chains = [...chainMap.values()].filter((c) => c.a !== c.b || c.mids.length);

  /* ---------- 주요 역 배치: 격자 위 탐색 (실제 위치는 시작점으로만) ---------- */
  // 목표: 노선끼리 겹치거나 교차하지 않고(환승역 제외), 주요 역 사이는 곧게(꺾임 최대 1번), 같은 노선은 곧게
  const geo = (name) => {
    const pts = [];
    for (const l of city.lines) if (COORDS[`${l.id}|${name}`]) pts.push(COORDS[`${l.id}|${name}`]);
    return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  };
  const keyNames = [...new Set(chains.flatMap((c) => [c.a, c.b]))];
  const idx = new Map(keyNames.map((n, i) => [n, i]));
  const lat0 = geo(keyNames[0])[0];
  const kx = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  const K = keyNames.map((name) => {
    const g = geo(name);
    return { name, gx: g[1] * kx, gy: -g[0] * 110.57 };
  });
  for (const c of chains) {
    c.ia = idx.get(c.a);
    c.ib = idx.get(c.b);
    const steps = c.mids.length + 1;
    const sp = steps > 10 ? o.longSpacing : 1; // 긴 외곽 구간은 촘촘히
    c.T = Math.max(1, steps * sp);
    c.minLen = Math.max(1, steps * o.minSpacing);
    c.flip = 0;
  }
  /* ---------- 2호선 고리: 가운데 큰 팔각형 둘레에 고정 (공식 노선도의 구성 원칙) ---------- */
  // 팔각형의 변은 0/45/90도라 다른 노선과 그대로 맞고, 고리 안쪽에 도심 노선이 들어갈 자리가 생긴다
  const used = new Set();
  const cell = (x, y) => `${x},${y}`;
  let ringFrame = null;
  const ringLine = o.ring && city.lines.find((l) => l.id === o.ring);
  const ringSeg = ringLine && ringLine.segments.find((sg) => sg.loop);
  if (ringSeg) {
    const st = ringSeg.stations.slice(0, -1); // 마지막(첫 역 반복) 제외
    const n = st.length;
    const a = o.ringA; // 가로·세로 변 길이 (짝수)
    const d = o.ringD; // 대각선 변의 가로·세로 칸 수
    const h = a / 2 + d;
    const V = [[-a / 2, -h], [a / 2, -h], [h, -a / 2], [h, a / 2], [a / 2, h], [-a / 2, h], [-h, a / 2], [-h, -a / 2]]; // 시계 방향
    const E = V.map((v, k) => [v, V[(k + 1) % 8]]);
    const elen = E.map(([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1]));
    const P = elen.reduce((x, y) => x + y, 0);
    const pointAt = (u) => {
      let r = ((u % P) + P) % P;
      for (let k = 0; k < 8; k++) {
        if (r <= elen[k] + 1e-9) {
          // 변 위에서 격자 칸 단위로 맞춤 (가로·세로 1칸, 대각선 √2)
          const step = k % 2 === 0 ? 1 : Math.SQRT2;
          const t = Math.min(elen[k], Math.round(r / step) * step);
          const [p, q] = E[k];
          const f = elen[k] ? t / elen[k] : 0;
          return { p: [Math.round(p[0] + (q[0] - p[0]) * f), Math.round(p[1] + (q[1] - p[1]) * f)], k, u: u - r + (k ? elen.slice(0, k).reduce((x, y) => x + y, 0) : 0) + t };
        }
        r -= elen[k];
      }
      return { p: V[0], k: 0, u: 0 };
    };
    // 시작 위치: 첫 역(시청)이 실제 지도에서 고리의 어느 쪽인지에 맞춤
    const ringKeysGeo = st.filter((nm) => idx.has(nm)).map((nm) => K[idx.get(nm)]);
    const gcx = ringKeysGeo.reduce((x, k) => x + k.gx, 0) / ringKeysGeo.length;
    const gcy = ringKeysGeo.reduce((x, k) => x + k.gy, 0) / ringKeysGeo.length;
    const g0 = K[idx.get(st[0])];
    const ang0 = Math.atan2(g0.gy - gcy, g0.gx - gcx);
    let u0 = 0;
    let bestD = Infinity;
    for (let u = 0; u < P; u += P / 720) {
      const q = pointAt(u).p;
      const dd = Math.abs(Math.atan2(Math.sin(Math.atan2(q[1], q[0]) - ang0), Math.cos(Math.atan2(q[1], q[0]) - ang0)));
      if (dd < bestD) {
        bestD = dd;
        u0 = u;
      }
    }
    const ringU = new Map();
    st.forEach((nm, i) => {
      if (!idx.has(nm)) return;
      const pt = pointAt(u0 + (i / n) * P);
      const node = K[idx.get(nm)];
      node.x = pt.p[0];
      node.y = pt.p[1];
      node.fixed = true;
      ringU.set(nm, u0 + (i / n) * P);
      used.add(cell(node.x, node.y));
    });
    // 고리 위 구간: 팔각형 둘레를 따라
    const ringPath = (u1, u2) => {
      const pts = [pointAt(u1).p];
      let cum = 0;
      const start = ((u1 % P) + P) % P;
      let end = ((u2 % P) + P) % P;
      if (end <= start) end += P;
      // 사이의 꼭짓점
      for (let lap = 0; lap < 2; lap++)
        for (let k = 0; k < 8; k++) {
          cum = lap * P + elen.slice(0, k + 1).reduce((x, y) => x + y, 0);
          if (cum > start + 1e-6 && cum < end - 1e-6) pts.push(V[(k + 1) % 8]);
        }
      pts.push(pointAt(u2).p);
      return pts;
    };
    const pos = (nm) => st.indexOf(nm);
    for (const c of chains) {
      if (!c.lines.includes(o.ring) || !ringU.has(c.a) || !ringU.has(c.b)) continue;
      const seq = [c.a, ...c.mids, c.b].map(pos);
      if (seq.some((v) => v < 0)) continue;
      const fwd = seq.every((v, i) => i === 0 || v === (seq[i - 1] + 1) % n);
      const bwd = seq.every((v, i) => i === 0 || v === (seq[i - 1] - 1 + n) % n);
      if (fwd) c.ringPath = ringPath(ringU.get(c.a), ringU.get(c.b));
      else if (bwd) c.ringPath = ringPath(ringU.get(c.b), ringU.get(c.a)).reverse();
    }
    // 다른 역의 처음 위치: 고리의 실제 크기를 팔각형 크기에 맞춘 배율
    const gr = ringKeysGeo.reduce((x, k) => x + Math.hypot(k.gx - gcx, k.gy - gcy), 0) / ringKeysGeo.length;
    ringFrame = { cx: gcx, cy: gcy, sc: (h * 0.92) / gr };
  }

  // 처음 배치: 실제 위치를 격자에 (고리가 있으면 고리 기준, 없으면 구간 길이가 목표와 비슷해지는 배율)
  const ratios = chains
    .filter((c) => c.ia !== c.ib)
    .map((c) => c.T / (Math.hypot(K[c.ia].gx - K[c.ib].gx, K[c.ia].gy - K[c.ib].gy) || 1))
    .sort((a, b) => a - b);
  const sc = ringFrame ? ringFrame.sc : ratios[Math.floor(ratios.length * 0.5)] * o.startScale;
  const ox = ringFrame ? ringFrame.cx : 0;
  const oy = ringFrame ? ringFrame.cy : 0;
  for (const n of K) {
    if (n.fixed) continue;
    let x = Math.round((n.gx - ox) * sc);
    let y = Math.round((n.gy - oy) * sc);
    // 빈 칸 찾기
    for (let r = 0; used.has(cell(x, y)); r++) {
      let found = false;
      for (let dx = -r; dx <= r && !found; dx++)
        for (let dy = -r; dy <= r && !found; dy++)
          if (!used.has(cell(x + dx, y + dy))) {
            x += dx;
            y += dy;
            found = true;
          }
    }
    n.x = x;
    n.y = y;
    used.add(cell(x, y));
  }

  const nodeChains = K.map(() => []);
  chains.forEach((c, ci) => {
    nodeChains[c.ia].push(ci);
    if (c.ib !== c.ia) nodeChains[c.ib].push(ci);
  });
  // 같은 노선에서 주요 역을 사이에 두고 이어지는 두 구간 (곧게 이어지면 좋음)
  const chainIdOf = new Map(chains.map((c, i) => [`${c.a}|${c.mids.join(',')}|${c.b}`, i]));
  const findChain = (a, mids, b) => chainIdOf.get(`${a}|${mids.join(',')}|${b}`) ?? chainIdOf.get(`${b}|${[...mids].reverse().join(',')}|${a}`);
  const turns = []; // { node, c1, c2 }
  for (const l of city.lines)
    for (const s of l.segments) {
      const st = s.stations;
      const seq = [];
      let start = 0;
      for (let i = 1; i < st.length; i++) {
        if (!isKey(st[i]) && i < st.length - 1) continue;
        const ci = findChain(st[start], st.slice(start + 1, i), st[i]);
        if (ci !== undefined) seq.push({ ci, at: st[i] });
        start = i;
      }
      for (let i = 0; i + 1 < seq.length; i++) turns.push({ node: idx.get(seq[i].at), c1: seq[i].ci, c2: seq[i + 1].ci });
      if (s.loop && seq.length > 1) turns.push({ node: idx.get(st[0]), c1: seq[seq.length - 1].ci, c2: seq[0].ci });
    }
  const nodeTurns = K.map(() => []);
  turns.forEach((t, ti) => {
    nodeTurns[t.node].push(ti);
    for (const ci of [t.c1, t.c2]) for (const v of [chains[ci].ia, chains[ci].ib]) if (v !== t.node) nodeTurns[v].push(ti);
  });

  // 구간 모양: A→B 가 0/45/90도면 직선, 아니면 꺾임 한 번 (flip 으로 어느 쪽을 먼저 갈지)
  const shape = (c) => {
    if (c.ringPath) return c.ringPath;
    const A = K[c.ia];
    const B = K[c.ib];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    if (dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)) return [[A.x, A.y], [B.x, B.y]];
    // 가로/세로 성분과 대각선 성분으로 분해 (정수 격자 그대로)
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    const m = Math.min(ax, ay);
    const diag = [Math.sign(dx) * m, Math.sign(dy) * m];
    const straight = ax > ay ? [dx - diag[0], 0] : [0, dy - diag[1]];
    const longFirst = Math.hypot(...straight) >= Math.hypot(...diag) * Math.SQRT2 ? straight : diag;
    if (c.flip === 2 && (Math.abs(straight[0]) + Math.abs(straight[1])) % 2 === 0) {
      // Z 모양: 직선 절반 → 대각선 → 직선 절반 (꺾임 두 번)
      const h = [straight[0] / 2, straight[1] / 2];
      const p1 = [A.x + h[0], A.y + h[1]];
      const p2 = [p1[0] + diag[0], p1[1] + diag[1]];
      return [[A.x, A.y], p1, p2, [B.x, B.y]];
    }
    const firstV = c.flip === 1 ? (longFirst === straight ? diag : straight) : longFirst;
    return [[A.x, A.y], [A.x + firstV[0], A.y + firstV[1]], [B.x, B.y]];
  };
  const plen = (p) => {
    let s = 0;
    for (let i = 0; i + 1 < p.length; i++) s += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
    return s;
  };
  const shapes = chains.map(shape);
  const bbox = (p) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
  const boxes = shapes.map(bbox);

  // 선분 관계: 교차(1) / 겹침(2) / 무관(0). 공유하는 끝점(환승역)에서 만나는 건 괜찮음
  const orient = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const onSeg = (a, b, p) => Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
  const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  function segRel(p1, p2, p3, p4) {
    const o1 = orient(p1, p2, p3);
    const o2 = orient(p1, p2, p4);
    const o3 = orient(p3, p4, p1);
    const o4 = orient(p3, p4, p2);
    if (o1 === 0 && o2 === 0) {
      // 같은 직선 위: 겹치는 길이가 있으면 겹침
      const ux = p2[0] - p1[0];
      const uy = p2[1] - p1[1];
      const L2 = ux * ux + uy * uy || 1;
      const t3 = ((p3[0] - p1[0]) * ux + (p3[1] - p1[1]) * uy) / L2;
      const t4 = ((p4[0] - p1[0]) * ux + (p4[1] - p1[1]) * uy) / L2;
      const lo = Math.max(0, Math.min(t3, t4));
      const hi = Math.min(1, Math.max(t3, t4));
      return hi - lo > 1e-6 ? 2 : 0;
    }
    const shared = same(p1, p3) || same(p1, p4) || same(p2, p3) || same(p2, p4);
    if (shared) return 0;
    if (o1 !== o2 && o3 !== o4) return 1;
    // 한쪽 끝이 다른 선분 위에 닿음 (T자) → 겹침으로 침
    if ((o1 === 0 && onSeg(p1, p2, p3)) || (o2 === 0 && onSeg(p1, p2, p4)) || (o3 === 0 && onSeg(p3, p4, p1)) || (o4 === 0 && onSeg(p3, p4, p2))) return 2;
    return 0;
  }
  const W = o.weights;
  function pairCost(ci, cj) {
    const bi = boxes[ci];
    const bj = boxes[cj];
    if (bi[2] < bj[0] || bj[2] < bi[0] || bi[3] < bj[1] || bj[3] < bi[1]) return 0;
    const P = shapes[ci];
    const Q = shapes[cj];
    let cost = 0;
    for (let i = 0; i + 1 < P.length; i++)
      for (let j = 0; j + 1 < Q.length; j++) {
        const r = segRel(P[i], P[i + 1], Q[j], Q[j + 1]);
        if (r === 1) cost += W.cross;
        else if (r === 2) cost += W.overlap;
      }
    return cost;
  }
  // 상관없는 주요 역 위를 지나가거나 너무 가까우면
  function nodeOnChain(ni, ci) {
    const c = chains[ci];
    if (c.ia === ni || c.ib === ni) return 0;
    const b = boxes[ci];
    const n = K[ni];
    if (n.x < b[0] - 1 || n.x > b[2] + 1 || n.y < b[1] - 1 || n.y > b[3] + 1) return 0;
    const P = shapes[ci];
    let best = Infinity;
    for (let i = 0; i + 1 < P.length; i++) {
      const [ax, ay] = P[i];
      const [bx, by] = P[i + 1];
      const vx = bx - ax;
      const vy = by - ay;
      const t = Math.max(0, Math.min(1, ((n.x - ax) * vx + (n.y - ay) * vy) / (vx * vx + vy * vy || 1)));
      best = Math.min(best, Math.hypot(n.x - (ax + t * vx), n.y - (ay + t * vy)));
    }
    return best < 0.5 ? W.nodeOnLine : best < 0.99 ? W.nodeNear : 0;
  }
  function selfCost(ci) {
    const c = chains[ci];
    const P = shapes[ci];
    if (c.ringPath) return 0; // 고리는 고정
    const len = plen(P);
    let cost = ((len - c.T) / c.T) ** 2 * W.len;
    if (len < c.minLen) cost += (c.minLen - len) * W.short;
    if (P.length > 2) cost += W.bend * (P.length - 2);
    return cost;
  }
  // 같은 노선이 주요 역에서 꺾이는 정도 (곧게 지나가면 0)
  const dirAt = (ci, ni) => {
    const P = shapes[ci];
    const atStart = chains[ci].ia === ni;
    const p = atStart ? P[0] : P[P.length - 1];
    const q = atStart ? P[1] : P[P.length - 2];
    return [q[0] - p[0], q[1] - p[1]];
  };
  function turnCost(ti) {
    const t = turns[ti];
    const a = dirAt(t.c1, t.node);
    const b = dirAt(t.c2, t.node);
    const cos = (a[0] * b[0] + a[1] * b[1]) / ((Math.hypot(...a) || 1) * (Math.hypot(...b) || 1));
    // cos=-1 곧게(0), 135°(-0.7) 약간, 90°(0) 크게, 45°·겹침(>0.5) 매우 크게
    if (cos < -0.99) return 0;
    if (cos < -0.6) return W.turn45;
    if (cos < 0.1) return W.turn90;
    return W.turnSharp;
  }
  // 사각형 틀 밖으로 나간 정도 (외곽 노선을 접어 넣기)
  const boxW = o.boxW || Infinity;
  const boxH = o.boxH || Infinity;
  function boxCost(i) {
    const n = K[i];
    const ex = Math.max(0, Math.abs(n.x) - boxW);
    const ey = Math.max(0, Math.abs(n.y) - boxH);
    return (ex + ey) * W.box;
  }
  function nodePairCost(i, j) {
    const d = Math.hypot(K[i].x - K[j].x, K[i].y - K[j].y);
    return d < 0.5 ? 1e6 : d < 1.5 ? W.nodeClose : 0;
  }
  // 노드 i 와 관련된 비용 (이동 전후 비교용)
  function localCost(i) {
    let cost = 0;
    const mine = new Set(nodeChains[i]);
    for (const ci of mine) {
      cost += selfCost(ci);
      for (let cj = 0; cj < chains.length; cj++) if (cj !== ci && !(mine.has(cj) && cj < ci)) cost += pairCost(ci, cj);
      for (let ni = 0; ni < K.length; ni++) cost += nodeOnChain(ni, ci);
    }
    for (let cj = 0; cj < chains.length; cj++) if (!mine.has(cj)) cost += nodeOnChain(i, cj);
    for (let j = 0; j < K.length; j++) if (j !== i) cost += nodePairCost(i, j);
    for (const ti of new Set(nodeTurns[i])) cost += turnCost(ti);
    cost += boxCost(i);
    return cost;
  }
  function refresh(i) {
    for (const ci of nodeChains[i]) {
      shapes[ci] = shape(chains[ci]);
      boxes[ci] = bbox(shapes[ci]);
    }
  }
  function totalCost() {
    let cost = 0;
    for (let ci = 0; ci < chains.length; ci++) {
      cost += selfCost(ci);
      for (let cj = ci + 1; cj < chains.length; cj++) cost += pairCost(ci, cj);
      for (let ni = 0; ni < K.length; ni++) cost += nodeOnChain(ni, ci);
    }
    for (let ti = 0; ti < turns.length; ti++) cost += turnCost(ti);
    for (let i = 0; i < K.length; i++) cost += boxCost(i);
    return cost;
  }

  function breakdown() {
    const b = { self: 0, cross: 0, overlap: 0, nodeLine: 0, turn: 0 };
    for (let ci = 0; ci < chains.length; ci++) {
      b.self += selfCost(ci);
      for (let cj = ci + 1; cj < chains.length; cj++) {
        const v = pairCost(ci, cj);
        if (v >= W.overlap) b.overlap += v;
        else b.cross += v;
      }
      for (let ni = 0; ni < K.length; ni++) b.nodeLine += nodeOnChain(ni, ci);
    }
    for (let ti = 0; ti < turns.length; ti++) b.turn += turnCost(ti);
    for (const k in b) b[k] = Math.round(b[k]);
    return JSON.stringify(b);
  }
  // 담금질 탐색: 역을 무작위 근처 칸으로 옮겨 보고, 나아지면 채택 (초반엔 조금 나빠져도 가끔 채택해 갇히지 않게)
  // 끝에는 지금까지 가장 좋았던 배치로 되돌린 뒤 한 칸씩 다듬기
  const order = K.map((_, i) => i);
  let rng = o.seed || 12345;
  const rand = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const snapshot = () => ({ xy: K.map((n) => [n.x, n.y]), flip: chains.map((c) => c.flip) });
  const restore = (sn) => {
    K.forEach((n, i) => ([n.x, n.y] = sn.xy[i]));
    chains.forEach((c, i) => (c.flip = sn.flip[i]));
    chains.forEach((c, ci) => {
      shapes[ci] = shape(c);
      boxes[ci] = bbox(shapes[ci]);
    });
  };
  let cur = totalCost();
  let best = { cost: cur, sn: snapshot() };
  const R = o.anneal;
  for (let round = 0; round < R; round++) {
    const T = o.T0 * Math.pow(o.T1 / o.T0, round / Math.max(1, R - 1));
    const radius = Math.max(1, Math.round(5 * (1 - round / R)));
    order.sort(() => rand() - 0.5);
    for (const i of order) {
      const n = K[i];
      if (n.fixed) continue;
      const x0 = n.x;
      const y0 = n.y;
      const before = localCost(i);
      let bc = Infinity;
      let bx = x0;
      let by = y0;
      for (let k = 0; k < o.tries; k++) {
        const dx = Math.round((rand() * 2 - 1) * radius);
        const dy = Math.round((rand() * 2 - 1) * radius);
        if (!dx && !dy) continue;
        n.x = x0 + dx;
        n.y = y0 + dy;
        refresh(i);
        const c = localCost(i);
        if (c < bc) {
          bc = c;
          bx = n.x;
          by = n.y;
        }
      }
      const delta = bc - before;
      if (delta < 0 || (bc < 1e5 && rand() < Math.exp(-delta / T))) {
        n.x = bx;
        n.y = by;
        cur += delta;
      } else {
        n.x = x0;
        n.y = y0;
      }
      refresh(i);
    }
    // 꺾임 모양 바꿔 보기 (긴 쪽 먼저 / 짧은 쪽 먼저 / Z 모양)
    for (let ci = 0; ci < chains.length; ci++) {
      if (shapes[ci].length < 3) continue;
      const i = chains[ci].ia;
      const orig = chains[ci].flip;
      let bestF = orig;
      let bestC = localCost(i) + localCost(chains[ci].ib);
      for (const f of [0, 1, 2]) {
        if (f === orig) continue;
        chains[ci].flip = f;
        refresh(i);
        const c = localCost(i) + localCost(chains[ci].ib);
        if (c < bestC - 1e-6) {
          bestC = c;
          bestF = f;
        }
      }
      chains[ci].flip = bestF;
      refresh(i);
    }
    if (round % 10 === 0 || round === R - 1) {
      cur = totalCost();
      if (cur < best.cost) best = { cost: cur, sn: snapshot() };
      if (o.verbose) console.log(`  ${round}: T=${T.toFixed(1)} 비용 ${cur.toFixed(0)} (최저 ${best.cost.toFixed(0)})`, breakdown());
    }
  }
  restore(best.sn);
  // 마무리: 한 칸씩 나아질 때만
  for (let round = 0; round < 20; round++) {
    let moved = 0;
    for (const i of order) {
      const n = K[i];
      if (n.fixed) continue;
      const x0 = n.x;
      const y0 = n.y;
      let bc = localCost(i);
      let bx = x0;
      let by = y0;
      for (let dx = -2; dx <= 2; dx++)
        for (let dy = -2; dy <= 2; dy++) {
          if (!dx && !dy) continue;
          n.x = x0 + dx;
          n.y = y0 + dy;
          refresh(i);
          const c = localCost(i);
          if (c < bc - 1e-6) {
            bc = c;
            bx = n.x;
            by = n.y;
          }
        }
      n.x = bx;
      n.y = by;
      refresh(i);
      if (bx !== x0 || by !== y0) moved++;
    }
    if (!moved) break;
  }
  if (o.verbose) {
    console.log('  마무리', totalCost().toFixed(0), breakdown());
    const nm = (ci) => `${chains[ci].a}~${chains[ci].b}(${chains[ci].lines.join('/')},역${chains[ci].mids.length})`;
    for (let ci = 0; ci < chains.length; ci++)
      for (let cj = ci + 1; cj < chains.length; cj++) {
        const v = pairCost(ci, cj);
        if (v) console.log('   ', v >= W.overlap ? '겹침' : '교차', nm(ci), '×', nm(cj));
      }
    for (let ci = 0; ci < chains.length; ci++) for (let ni = 0; ni < K.length; ni++) if (nodeOnChain(ni, ci) >= W.nodeOnLine) console.log('    역이 선 위', K[ni].name, '←', nm(ci));
  }

  /* ---------- 체인 모양(위에서 정한 직선/꺾임) 위에 사이 역을 같은 간격으로 ---------- */
  const pos = new Map(K.map((n) => [n.name, [n.x, n.y]]));
  let bends = 0;
  const edgesOut = [];
  chains.forEach((c, ci) => {
    const poly = shapes[ci];
    const A = poly[0];
    const B = poly[poly.length - 1];
    if (poly.length > 2) bends++;
    // 사이 역: 선 위에 같은 간격
    const segLen = [];
    let total = 0;
    for (let i = 0; i + 1 < poly.length; i++) {
      const l = Math.hypot(poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]);
      segLen.push(l);
      total += l;
    }
    const at = (dist) => {
      let d = dist;
      for (let i = 0; i < segLen.length; i++) {
        if (d <= segLen[i] || i === segLen.length - 1) {
          const f = segLen[i] ? d / segLen[i] : 0;
          return { p: [poly[i][0] + (poly[i + 1][0] - poly[i][0]) * f, poly[i][1] + (poly[i + 1][1] - poly[i][1]) * f], seg: i };
        }
        d -= segLen[i];
      }
    };
    const n = c.mids.length + 1;
    const pts = [{ p: A, seg: 0, name: c.a }];
    c.mids.forEach((m, i) => {
      const q = at((total * (i + 1)) / n);
      pos.set(m, q.p);
      pts.push({ ...q, name: m });
    });
    pts.push({ p: B, seg: segLen.length - 1, name: c.b });
    // 역-역 구간 (사이에 꺾임점이 있으면 함께)
    for (let i = 0; i + 1 < pts.length; i++) {
      const bendsIn = [];
      for (let k = pts[i].seg; k < pts[i + 1].seg; k++) bendsIn.push(poly[k + 1]);
      edgesOut.push({ a: pts[i].name, b: pts[i + 1].name, lines: c.lines, bends: bendsIn });
    }
  });

  // 정규화: 왼쪽 위가 (1.5, 1.5)
  const all = [...pos.values(), ...edgesOut.flatMap((e) => e.bends)];
  const minX = Math.min(...all.map((p) => p[0])) - 1.5;
  const minY = Math.min(...all.map((p) => p[1])) - 1.5;
  const r2 = (v) => Math.round(v * 100) / 100;
  // 배치가 끝난 뒤 전체를 줄여 역·노선 간격을 좁힘 (글자·선 굵기는 그대로라 같은 확대에서 더 많은 역이 보임)
  const SC = o.scale || 1;
  const PAD = 1.5;
  const tx = (v, m) => r2((v - m - PAD) * SC + PAD);
  const nodes = [...pos.entries()].map(([name, p]) => ({ name, x: tx(p[0], minX), y: tx(p[1], minY), lines: linesAt.get(name) }));
  for (const e of edgesOut) e.bends = e.bends.map((p) => [tx(p[0], minX), tx(p[1], minY)]);
  const byName = new Map(nodes.map((n) => [n.name, n]));

  // 품질: 0/45/90도가 아닌 선분, 교차
  const pieces = [];
  for (const e of edgesOut) {
    const seq = [[byName.get(e.a).x, byName.get(e.a).y], ...e.bends, [byName.get(e.b).x, byName.get(e.b).y]];
    for (let i = 0; i + 1 < seq.length; i++) pieces.push({ A: { x: seq[i][0], y: seq[i][1] }, B: { x: seq[i + 1][0], y: seq[i + 1][1] }, e, m: bundleHalf(e.lines.length) });
  }
  const off = pieces.filter((p) => Math.hypot(p.B.x - p.A.x, p.B.y - p.A.y) > 0.05 && devDeg(p.B.x - p.A.x, p.B.y - p.A.y) > 1).length;
  let cross = 0;
  const inter = (p1, p2, p3, p4) => {
    const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    return d(p3, p4, p1) * d(p3, p4, p2) < 0 && d(p1, p2, p3) * d(p1, p2, p4) < 0;
  };
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i];
      const b = pieces[j];
      if (a.e === b.e || a.e.a === b.e.a || a.e.a === b.e.b || a.e.b === b.e.a || a.e.b === b.e.b) continue;
      if (inter(a.A, a.B, b.A, b.B)) cross++;
    }

  setLabelExtra(nodes, edgesOut.map((e) => [e.a, e.b, e.lines]));
  const lq = (process.env.SC_FIXED ? placeLabels : placeLabelsFree)(nodes, pieces, o.font || 0.34);
  return {
    w: r2((Math.max(...all.map((p) => p[0])) - minX - PAD) * SC + 2 * PAD),
    h: r2((Math.max(...all.map((p) => p[1])) - minY - PAD) * SC + 2 * PAD),
    nodes: Object.fromEntries(nodes.map((n) => [n.name, [n.x, n.y, n.lp]])),
    // [역A, 역B, 노선들, 꺾임점들([x,y]…, A→B 순서)]
    edges: edgesOut.map((e) => (e.bends.length ? [e.a, e.b, e.lines, e.bends] : [e.a, e.b, e.lines])),
    stats: { keys: K.length, cost: Math.round(totalCost()), chains: chains.length, bends, off, cross, labelOverlaps: lq.overlaps, labelCovers: lq.covers, labelLineHits: lq.lineHits },
  };
}

/** 나란히 달리는 노선 묶음의 반폭 + 선 굵기 반 (netmap.js: GAP 0.19, 선 굵기 0.15) */
function bundleHalf(n) {
  return ((n - 1) * 0.19) / 2 + 0.08;
}

/** 환승역 동그라미는 나란한 노선 수만큼 커지므로 이름을 그만큼 띄움 (netmap.js 와 같은 계산) */
function setLabelExtra(nodes, edges) {
  const maxPar = {};
  for (const [a, b, lines] of edges) {
    maxPar[a] = Math.max(maxPar[a] || 1, lines.length);
    maxPar[b] = Math.max(maxPar[b] || 1, lines.length);
  }
  for (const n of nodes) n.extra = n.lines.size > 1 ? ((maxPar[n.name] || 1) - 1) * 0.19 * 0.5 : 0;
}

/* 역 이름 자리 (lp % 12): 0=오른쪽 1=왼쪽 2=위 3=아래 4=오른쪽위 5=오른쪽아래 6=왼쪽위 7=왼쪽아래
 *  8=위(역에서 오른쪽으로) 9=위(역에서 왼쪽으로) 10=아래(오른쪽으로) 11=아래(왼쪽으로)
 *  Math.floor(lp / 12): 역에서 떨어진 거리 단계 (netmap.js 와 맞춤) */
const LABEL_GAPS = [0.25, 0.48, 0.72, 0.96];
// 긴 이름은 두 줄로도 놓아 봄 (lp >= LABEL_WRAP). netmap.js 의 splitLabel 과 같은 규칙
const LABEL_WRAP = 12 * LABEL_GAPS.length;
function splitLabel(name, min = 5) {
  const t = name.replace(/\(.*?\)/, '');
  if (t.length < min) return null;
  const dot = t.indexOf('·');
  if (dot > 0) return [t.slice(0, dot + 1), t.slice(dot + 1)];
  const k = Math.ceil(t.length / 2);
  return [t.slice(0, k), t.slice(k)];
}
function placeLabels(nodes, pieces, fs) {
  const NPOS = LABEL_WRAP * 2;
  const boxOf = (n, p) => {
    const wrap = p >= LABEL_WRAP ? splitLabel(n.name) : null;
    p %= LABEL_WRAP;
    const chars = wrap ? Math.max(wrap[0].length, wrap[1].length) : n.name.replace(/\(.*?\)/, '').length;
    const w = chars * fs * 0.98 + 0.05;
    const h = fs * (wrap ? 1.27 + 1.15 : 1.27);
    const g = LABEL_GAPS[Math.floor(p / 12)] + (n.extra || 0);
    p %= 12;
    const e = 0.15; // 위·아래 정렬 자리에서 글자가 역을 넘어가는 정도
    const dx = [g, -g - w, -w / 2, -w / 2, g * 0.75, g * 0.75, -g * 0.75 - w, -g * 0.75 - w, -e, e - w, -e, e - w][p];
    const dy = [-h / 2, -h / 2, -g - h, g, -g * 0.75 - h, g * 0.75, -g * 0.75 - h, g * 0.75, -g - h, -g - h, g, g][p];
    return [n.x + dx, n.y + dy, n.x + dx + w, n.y + dy + h];
  };
  const hitBox = (b, x0, y0, x1, y1) => !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1);
  // 선분이 (묶음 폭만큼 넓힌) 이름 상자를 지나가는지 — 0.08 간격으로 확인
  const segHits = (b, A, B, m = 0.08) => {
    const steps = Math.max(2, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y) / 0.08));
    for (let k = 0; k <= steps; k++) {
      const x = A.x + ((B.x - A.x) * k) / steps;
      const y = A.y + ((B.y - A.y) * k) / steps;
      if (x > b[0] - m && x < b[2] + m && y > b[1] - m && y < b[3] + m) return true;
    }
    return false;
  };
  const LINE_HIT = Number(process.env.SC_LINE_HIT) || 25; // 이름이 선에 걸침
  // 자리마다 고정 비용(선·역과 겹침)은 한 번만 계산
  const fixed = nodes.map((n) => {
    const arr = [];
    for (let p = 0; p < NPOS; p++) {
      if (p >= LABEL_WRAP && !splitLabel(n.name)) {
        arr.push({ b: null, cost: Infinity });
        continue;
      }
      const b = boxOf(n, p);
      const d = p % 12;
      let cost = (d < 2 ? 0 : d < 4 ? 0.4 : d < 8 ? 0.6 : 0.8) + Math.floor((p % LABEL_WRAP) / 12) * 4 + (p >= LABEL_WRAP ? 2 : 0); // 좌우·가까운·한 줄 자리를 선호
      for (const pc of pieces) {
        const A = pc.A;
        const B = pc.B;
        const mm = (pc.m || 0.08) + 0.05;
        if (Math.max(A.x, B.x) < b[0] - mm || Math.min(A.x, B.x) > b[2] + mm || Math.max(A.y, B.y) < b[1] - mm || Math.min(A.y, B.y) > b[3] + mm) continue;
        if (segHits(b, A, B, pc.m)) cost += LINE_HIT;
      }
      for (const m of nodes) if (m !== n && hitBox(b, m.x - 0.2, m.y - 0.2, m.x + 0.2, m.y + 0.2)) cost += 20;
      arr.push({ b, cost });
    }
    return arr;
  });
  // 가까운 역끼리만 비교 (이름이 닿을 수 있는 거리)
  const near = nodes.map((n) => nodes.map((m, j) => j).filter((j) => nodes[j] !== n && Math.abs(nodes[j].x - n.x) < 6 && Math.abs(nodes[j].y - n.y) < 3));
  const OVER = 300; // 이름끼리 겹침이 가장 나쁨
  const cur = nodes.map(() => null);
  const choose = (i) => {
    let best = null;
    for (let p = 0; p < NPOS; p++) {
      const { b, cost: c0 } = fixed[i][p];
      if (c0 === Infinity) continue;
      let cost = c0;
      for (const j of near[i]) {
        const q = cur[j];
        if (q && hitBox(b, q[0], q[1], q[2], q[3])) cost += OVER;
      }
      if (!best || cost < best.cost - 1e-9) best = { p, cost, b };
    }
    return best;
  };
  // 1) 환승역부터 차례로  2) 모두 놓인 상태에서 하나씩 다시 골라 더 나아지지 않을 때까지
  const order = nodes.map((n, i) => i).sort((a, b) => nodes[b].lines.size - nodes[a].lines.size);
  for (const i of order) {
    const best = choose(i);
    nodes[i].lp = best.p;
    cur[i] = best.b;
  }
  for (let pass = 0; pass < 40; pass++) {
    let changed = 0;
    for (const i of order) {
      const best = choose(i);
      if (best.p !== nodes[i].lp) {
        nodes[i].lp = best.p;
        cur[i] = best.b;
        changed++;
      }
    }
    if (!changed) break;
  }
  nodes.forEach((n, i) => (n.lb = cur[i]));
  let overlaps = 0;
  for (let i = 0; i < cur.length; i++) for (const j of near[i]) if (j > i && hitBox(cur[i], cur[j][0], cur[j][1], cur[j][2], cur[j][3])) overlaps++;
  let covers = 0;
  for (const n of nodes) for (const m of nodes) if (m !== n && hitBox(n.lb, m.x - 0.12, m.y - 0.12, m.x + 0.12, m.y + 0.12)) covers++;
  let lineHits = 0;
  for (const n of nodes) if (pieces.some((pc) => segHits(n.lb, pc.A, pc.B, pc.m))) lineHits++;
  const wrapped = nodes.filter((n) => n.lp >= LABEL_WRAP).length;
  if (process.env.SC_LIST) console.log(nodes.filter((n) => pieces.some((pc) => segHits(n.lb, pc.A, pc.B, pc.m))).map((n) => n.name + ':' + n.lp).join(' '));
  return { overlaps, covers, lineHits, wrapped };
}

/* 역 이름을 역 둘레에서 자유롭게 놓기: 선·역·다른 이름과 겹치지 않는 가장 가까운 자리.
 *  결과 n.lp = [상자 왼쪽, 상자 위, 두 줄이면 1] (netmap.js 가 그대로 그림) */
function placeLabelsFree(nodes, pieces, fs) {
  const R = Number(process.env.SC_LABEL_R) || 1.1; // 역에서 이름까지 최대 거리
  const STEP = 0.08;
  const LINE_HIT = 25;
  const OVER = 300;
  const K = 80;
  const segRect = (A, B, x0, y0, x1, y1) => {
    // Liang–Barsky: 선분이 사각형을 지나는지
    let t0 = 0;
    let t1 = 1;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const p = [-dx, dx, -dy, dy];
    const q = [A.x - x0, x1 - A.x, A.y - y0, y1 - A.y];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return false;
      } else {
        const r = q[i] / p[i];
        if (p[i] < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return true;
  };
  const distBox = (x, y, b) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));
  const hitBox = (b, q) => !(b[2] <= q[0] || b[0] >= q[2] || b[3] <= q[1] || b[1] >= q[3]);
  const gen = (n, R, wrapMin = 5, fsc = 1) => {
    const fs1 = fs * fsc;
    const own = (n.lines.size > 1 ? 0.17 + (n.extra || 0) : 0.1) + 0.06;
    const nearP = pieces.filter((pc) => Math.min(pc.A.x, pc.B.x) < n.x + R + 4 && Math.max(pc.A.x, pc.B.x) > n.x - R - 4 && Math.min(pc.A.y, pc.B.y) < n.y + R + 2 && Math.max(pc.A.y, pc.B.y) > n.y - R - 2);
    const nearN = nodes.filter((m) => m !== n && Math.abs(m.x - n.x) < R + 5 && Math.abs(m.y - n.y) < R + 3);
    const out = [];
    const parts = splitLabel(n.name, wrapMin);
    for (const wrap of parts ? [0, 1] : [0]) {
      const chars = wrap ? Math.max(parts[0].length, parts[1].length) : n.name.replace(/\(.*?\)/, '').length;
      const w = chars * fs1 * 0.98 + 0.05;
      const h = fs1 * (wrap ? 1.27 + 1.15 : 1.27);
      for (let bx = n.x - R - w; bx <= n.x + R; bx += STEP)
        for (let by = n.y - R - h; by <= n.y + R; by += STEP) {
          const b = [bx, by, bx + w, by + h];
          const d = distBox(n.x, n.y, b);
          if (d > R || d < own + 0.04) continue;
          const cx = bx + w / 2;
          const cy = by + h / 2;
          let cost = 4 * (d - own) + 0.8 * Math.min(Math.abs(cy - n.y), Math.abs(cx - n.x)) + (wrap ? 2 : 0);
          for (const pc of nearP) {
            const m = pc.m || 0.08;
            if (segRect(pc.A, pc.B, b[0] - m, b[1] - m, b[2] + m, b[3] + m)) cost += LINE_HIT;
          }
          let closer = 0;
          for (const m of nearN) {
            const dm = distBox(m.x, m.y, b);
            if (dm < 0.2) cost += 20; // 다른 역을 가림
            else if (dm < d) closer++;
          }
          if (closer) cost += 8 + closer; // 다른 역 이름처럼 보임
          out.push({ b, cost: cost + (fsc < 1 ? 3 : 0), wrap, fsc });
        }
    }
    out.sort((a, b) => a.cost - b.cost);
    // 비슷한 자리는 하나만 남겨 후보를 다양하게
    const keep = [];
    for (const c of out) {
      if (keep.length >= K) break;
      if (keep.some((k) => Math.abs(k.b[0] - c.b[0]) < 0.15 && Math.abs(k.b[1] - c.b[1]) < 0.15 && k.wrap === c.wrap)) continue;
      keep.push(c);
    }
    return keep;
  };
  const cands = nodes.map((n) => gen(n, R));
  const near = nodes.map((n) => nodes.map((m, j) => j).filter((j) => nodes[j] !== n && Math.abs(nodes[j].x - n.x) < 7 && Math.abs(nodes[j].y - n.y) < 4));
  const cur = nodes.map(() => null);
  const choose = (i) => {
    let best = null;
    for (const c of cands[i]) {
      let cost = c.cost;
      for (const j of near[i]) if (cur[j] && hitBox(c.b, cur[j].b)) cost += OVER;
      if (!best || cost < best.cost - 1e-9) best = { c, cost };
    }
    return best.c;
  };
  const order = nodes.map((n, i) => i).sort((a, b) => nodes[b].lines.size - nodes[a].lines.size);
  for (const i of order) cur[i] = choose(i);
  for (let pass = 0; pass < 60; pass++) {
    let changed = 0;
    for (const i of order) {
      const c = choose(i);
      if (c !== cur[i]) {
        cur[i] = c;
        changed++;
      }
    }
    if (!changed) break;
  }
  // 선에 걸친 이름만 조금 더 멀리까지 찾아봄 (거리 비용이 있으니 필요한 만큼만 멀어짐)
  const hitsLine = (b) => pieces.some((pc) => {
    const m = (pc.m || 0.08) - 0.02;
    return segRect(pc.A, pc.B, b[0] - m, b[1] - m, b[2] + m, b[3] + m);
  });
  // 그래도 안 되면 네 글자 이름도 두 줄로 (예: 국회의/사당)
  // 마지막으로 그 이름만 글자를 조금 작게 (85%, 75%)
  for (const [R2, wrapMin, fsc] of [[1.6, 5, 1], [2.2, 5, 1], [1.6, 4, 1], [2.2, 4, 1], [1.6, 4, 0.85], [2.2, 4, 0.85], [2.2, 4, 0.75], [3.0, 4, 0.85]]) {
    const bad = nodes.map((n, i) => i).filter((i) => hitsLine(cur[i].b) || near[i].some((j) => cur[j] && hitBox(cur[i].b, cur[j].b)));
    if (!bad.length) break;
    for (const i of bad) cands[i] = gen(nodes[i], R2, wrapMin, fsc).concat(fsc < 1 ? gen(nodes[i], R2, wrapMin, 1) : []);
    for (let pass = 0; pass < 60; pass++) {
      let changed = 0;
      for (const i of order) {
        const c = choose(i);
        if (c !== cur[i]) {
          cur[i] = c;
          changed++;
        }
      }
      if (!changed) break;
    }
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  nodes.forEach((n, i) => {
    n.lb = cur[i].b;
    n.lp = [r2(cur[i].b[0]), r2(cur[i].b[1])].concat(cur[i].wrap || cur[i].fsc < 1 ? [cur[i].wrap ? 1 : 0] : []).concat(cur[i].fsc < 1 ? [cur[i].fsc] : []);
  });
  let overlaps = 0;
  for (let i = 0; i < nodes.length; i++) for (const j of near[i]) if (j > i && hitBox(cur[i].b, cur[j].b)) overlaps++;
  const bad = nodes.filter((n) => pieces.some((pc) => {
    const m = (pc.m || 0.08) - 0.02;
    return segRect(pc.A, pc.B, n.lb[0] - m, n.lb[1] - m, n.lb[2] + m, n.lb[3] + m);
  }));
  if (process.env.SC_LIST) console.log(bad.map((n) => n.name).join(' '));
  let covers = 0;
  for (const n of nodes) for (const m of nodes) if (m !== n && distBox(m.x, m.y, n.lb) < 0.12) covers++;
  return { overlaps, covers, lineHits: bad.length, wrapped: nodes.filter((n, i) => cur[i].wrap).length };
}

/* ---------- 도시별 설정 ---------- */
const BASE = {
  anneal: 300,
  seeds: [12345, 777, 2024, 31337, 9001, 4242],
  tries: 10,
  T0: 120,
  T1: 0.5,
  startScale: 1.0,
  longSpacing: 0.75, // 역 10개 넘는 긴 구간의 역 간격
  minSpacing: 0.7,
  scale: 0.83, // 완성된 배치를 이만큼 줄임 (역 사이 간격, 이름이 선과 겹치지 않을 만큼)
  weights: { box: 8, cross: 200, overlap: 400, nodeOnLine: 300, nodeNear: 25, nodeClose: 40, len: 3, short: 60, bend: 4, turn45: 3, turn90: 10, turnSharp: 80 },
};
const CITY_OPTS = {
  // 수도권: 2호선을 가운데 큰 팔각형 고리로 (가로·세로 변 10칸, 대각선 변 7칸 → 지름 약 24칸)
  capital: { ring: 's2', ringA: 10, ringD: 7, boxW: 27, boxH: 22 },
  busan: {},
  daegu: {},
  daejeon: {},
  gwangju: {},
};

const HEADER = '/* 공식 노선도 스타일 배치 — tools/build-schematic.js 로 생성 (단위: 역간 거리 약 1). nodes: 역 → [x, y, 이름 위치], edges: [역A, 역B, 노선들, 꺾임점들] */\n';

// SC_LABELS=1: 배치는 그대로 두고 역 이름 자리만 다시 고름 (몇 초)
if (process.env.SC_LABELS) {
  require('../public/schematic.js');
  const cur = window.SUBWAY_SCHEMATIC;
  for (const city of CITIES) {
    const S = cur[city.id];
    // SC_RESCALE=f: 지금 배치를 f배로 (왼쪽 위 여백 1.5 기준)
    const f = Number(process.env.SC_RESCALE) || 1;
    if (f !== 1) {
      const t = (v) => Math.round(((v - 1.5) * f + 1.5) * 100) / 100;
      for (const k in S.nodes) S.nodes[k] = [t(S.nodes[k][0]), t(S.nodes[k][1]), S.nodes[k][2]];
      for (const e of S.edges) if (e[3]) e[3] = e[3].map((q) => [t(q[0]), t(q[1])]);
      S.w = t(S.w - 1.5) + 0; S.h = t(S.h - 1.5) + 0;
    }
    const linesAt = new Map();
    for (const l of city.lines) for (const sg of l.segments) for (const st of sg.stations) {
      if (!linesAt.has(st)) linesAt.set(st, new Set());
      linesAt.get(st).add(l.id);
    }
    const nodes = Object.entries(S.nodes).map(([name, v]) => ({ name, x: v[0], y: v[1], lines: linesAt.get(name) || new Set() }));
    const by = new Map(nodes.map((n) => [n.name, n]));
    const pieces = [];
    for (const [a, b, lines, bends] of S.edges) {
      const seq = [[by.get(a).x, by.get(a).y], ...(bends || []), [by.get(b).x, by.get(b).y]];
      for (let i = 0; i + 1 < seq.length; i++) pieces.push({ A: { x: seq[i][0], y: seq[i][1] }, B: { x: seq[i + 1][0], y: seq[i + 1][1] }, m: bundleHalf(lines.length) });
    }
    setLabelExtra(nodes, S.edges);
    const before = S.stats.labelOverlaps;
    const lq = (process.env.SC_FIXED ? placeLabels : placeLabelsFree)(nodes, pieces, 0.34);
    for (const n of nodes) S.nodes[n.name] = [n.x, n.y, n.lp];
    S.stats.labelOverlaps = lq.overlaps;
    S.stats.labelCovers = lq.covers;
    S.stats.labelLineHits = lq.lineHits;
    console.log(`${city.name}: 이름겹침 ${before} → ${lq.overlaps}, 이름이 역 가림 ${lq.covers}, 선에 걸친 이름 ${lq.lineHits}, 두 줄 ${lq.wrapped}`);
  }
  if (!process.env.SC_DRY) fs.writeFileSync(path.join(__dirname, '../public/schematic.js'), HEADER + 'window.SUBWAY_SCHEMATIC = ' + JSON.stringify(cur) + ';\n');
  process.exit(0);
}

const out = {};
const ov = process.env.SC_OPTS ? JSON.parse(process.env.SC_OPTS) : {};
for (const city of CITIES) {
  if (process.env.SC_ONLY && process.env.SC_ONLY !== city.id) continue;
  const t0 = Date.now();
  // 여러 번 시도해 가장 좋은 배치 (비용이 낮은 것)
  let r = null;
  const seeds = (CITY_OPTS[city.id].seeds || BASE.seeds).slice(0, Number(process.env.SC_SEEDS) || 99);
  for (const seed of seeds) {
    const t = layoutCity(city, Object.assign({}, BASE, CITY_OPTS[city.id], process.env.SC_ONLY ? ov : {}, { seed }));
    if (process.env.SC_ONLY) console.log(`  seed ${seed}: 비용 ${t.stats.cost}, 교차 ${t.stats.cross}`);
    if (!r || t.stats.cost < r.stats.cost) r = t;
  }
  out[city.id] = r;
  const s = r.stats;
  console.log(
    `${city.name}: ${r.w}×${r.h}, 비용 ${s.cost}, 주요역 ${s.keys}, 체인 ${s.chains}, 꺾임 ${s.bends}, 비스듬한 선분 ${s.off}, 교차 ${s.cross}, 이름겹침 ${s.labelOverlaps}, 이름이 역 가림 ${s.labelCovers}, 선에 걸친 이름 ${s.labelLineHits}, ${Date.now() - t0}ms`
  );
}
if (!process.env.SC_ONLY) {
  fs.writeFileSync(
    path.join(__dirname, '../public/schematic.js'),
    `/* 공식 노선도 스타일 배치 — tools/build-schematic.js 로 생성 (단위: 역간 거리 약 1). nodes: 역 → [x, y, 이름 위치], edges: [역A, 역B, 노선들, 꺾임점들] */\nwindow.SUBWAY_SCHEMATIC = ${JSON.stringify(out)};\n`
  );
}
