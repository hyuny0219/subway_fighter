/*
 * 칸별 혼잡도
 *  - 실시간: SK Open API (서버/Worker 의 /api/congestion, SK 키가 있을 때)
 *  - 추정: 실시간 값이 없을 때 시간대·요일·노선·운행 위치의 일반적인 패턴으로 계산한 대략값
 *  - 통계: SK 통계 칸 혼잡도 (진입 역·방향·요일·10분 단위 평균)
 * 혼잡도 % = 정원 대비 탑승률 (SK 실측 통계 기준, 출근 시간 2호선은 150%를 넘기도 함)
 * 단계: 여유 ~80, 보통 ~130, 주의 ~150, 혼잡 150~
 */
(function () {
  const LEVELS = [
    { max: 80, key: 'free', label: '여유', color: '#22c55e' },
    { max: 130, key: 'normal', label: '보통', color: '#eab308' },
    { max: 150, key: 'busy', label: '주의', color: '#f97316' },
    { max: Infinity, key: 'jam', label: '혼잡', color: '#ef4444' },
  ];
  const level = (pct) => LEVELS.find((l) => pct <= l.max);

  // 노선별 대략적인 혼잡 정도 (높을수록 붐빔)
  const LINE_FACTOR = { s2: 1.15, s9: 1.2, s4: 1.05, s1: 1.0, s7: 1.0, s5: 0.95, s3: 0.95, sb: 0.95, sbd: 1.0, gj: 0.85, gtxa: 0.55, ui: 0.85, sl: 0.9, ar: 0.7, gc: 0.7, sh: 0.8 };

  function timeBase(min, dayType) {
    const h = (min / 60) % 24;
    if (dayType === 'weekday') {
      if (h >= 7 && h < 9) return 135;
      if (h >= 9 && h < 10) return 90;
      if (h >= 17 && h < 18) return 95;
      if (h >= 18 && h < 20) return 125;
      if (h >= 10 && h < 17) return 55;
      if (h >= 20 && h < 22) return 70;
      if (h >= 6 && h < 7) return 60;
      return 40;
    }
    const factor = dayType === 'sat' ? 1 : 0.85;
    if (h >= 11 && h < 20) return 70 * factor;
    if (h >= 8 && h < 11) return 50 * factor;
    if (h >= 20 && h < 23) return 55 * factor;
    return 35 * factor;
  }

  // 열차번호로 만드는 고정 난수 (같은 열차는 같은 값)
  function seeded(str) {
    let h = 2166136261;
    for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
  }

  /**
   * 추정 칸별 혼잡도
   * @param line  노선 (cars 사용)
   * @param train { pos, seg, trainNo }
   */
  function estimate(line, train, min, dayType) {
    const n = line.cars || 8;
    const seg = line.segments[train.seg] || line.segments[0];
    const len = Math.max(1, seg.stations.length - 1);
    const along = Math.sin(Math.PI * Math.min(1, Math.max(0, train.pos / len))); // 노선 가운데일수록 붐빔
    const lf = line.city === 'capital' ? LINE_FACTOR[line.id] || 0.9 : 0.7;
    const base = timeBase(min, dayType) * 0.8 * lf * (0.65 + 0.45 * along); // SK 실측(강남 평일 8시 ≈ 130%)에 맞춘 배율
    const rnd = seeded(`${line.id}:${train.trainNo}:${Math.floor(min / 10)}`);
    const cars = [];
    for (let i = 0; i < n; i++) {
      const profile = 0.82 + 0.3 * Math.sin((Math.PI * (i + 0.5)) / n); // 가운데 칸이 더 붐빔
      cars.push(Math.max(3, Math.round(base * profile * (0.9 + rnd() * 0.2))));
    }
    return cars;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.Congestion = { LEVELS, level, estimate };
  if (typeof module !== 'undefined') module.exports = root.Congestion;
})();
