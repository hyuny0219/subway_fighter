/*
 * 역 좌표 만들기: tools/data/stations_kr.csv → public/coords.js
 *  원본: 공공데이터포털 「전국도시철도역사정보표준데이터」 (공공누리 제1유형, 데이터기준일자 2026-06-18)
 *  실행: node tools/build-coords.js
 */
const fs = require('fs');
const path = require('path');
const { CITIES } = require('../public/data.js');

const norm = (s) => String(s || '').replace(/\(.*?\)/g, '').replace(/\s/g, '').replace(/역$/, '');
// 따옴표 안의 쉼표·줄바꿈을 처리하는 CSV 파서 (영문 역명 칸에 줄바꿈이 들어 있음)
function parseCsv(text) {
  const out = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) out.push([...row, cell]);
  return out;
}
const rows = parseCsv(fs.readFileSync(path.join(__dirname, 'data/stations_kr.csv'), 'utf8').replace(/^﻿/, ''))
  .slice(1)
  .map((c) => ({ name: norm(String(c[1] || '').replace(/\s+/g, '')), line: c[2], lat: Number(c[5]), lng: Number(c[6]) }))
  .filter((r) => r.lat && r.lng);

// 앱 노선 → 원본 노선명
const LINE_SRC = {
  s1: ['1호선', '경부선', '경원선', '경인선', '장항선'],
  s2: ['2호선'], s3: ['3호선', '일산선'], s4: ['4호선', '안산과천선', '진접선'], s5: ['5호선'], s6: ['6호선'],
  s7: ['7호선', '도시철도 7호선'], s8: ['8호선', '수도권 광역철도 8호선'], s9: ['서울 도시철도 9호선', '수도권  도시철도 9호선'],
  gj: ['경의중앙선'], ar: ['인천국제공항선'], gc: ['경춘선'], sb: ['분당선', '수인선'], sbd: ['신분당선'], ui: ['우이신설선'],
  sh: ['서해선'], sl: ['수도권 경량도시철도 신림선'], gtxa: [], ic1: ['인천지하철 1호선'], ic2: ['인천지하철 2호선'],
  b1: ['부산 도시철도 1호선'], b2: ['부산 도시철도 2호선'], b3: ['부산 도시철도 3호선'], b4: ['부산 경량도시철도 4호선'],
  d1: ['대구 도시철도 1호선'], d2: ['대구 도시철도 2호선'], d3: ['대구 도시철도 3호선'],
  dj1: ['대전 도시철도 1호선'], gw1: ['광주도시철도 1호선'],
};
// 도시별 원본 노선 (같은 이름 다른 도시 역 구분)
const CITY_OF_SRC = (line) =>
  /부산|동해선/.test(line) ? 'busan' : /대구|대경선/.test(line) ? 'daegu' : /대전/.test(line) ? 'daejeon' : /광주/.test(line) ? 'gwangju' : 'capital';
// 원본에 없는 역 (GTX-A 등): 근사 좌표
const MANUAL = {
  'gtxa|운정중앙': [37.7234, 126.7537],
  'gtxa|킨텍스': [37.6672, 126.7455],
  'gtxa|성남': [37.3946, 127.1214],
  'gtxa|동탄': [37.2003, 127.0958],
};

const out = {};
const missing = [];
for (const city of CITIES) {
  for (const line of city.lines) {
    for (const seg of line.segments) {
      for (const st of seg.stations) {
        const key = `${line.id}|${st}`;
        if (out[key]) continue;
        const n = norm(st);
        let hit = rows.find((r) => r.name === n && LINE_SRC[line.id].includes(r.line));
        if (!hit) hit = rows.find((r) => r.name === n && CITY_OF_SRC(r.line) === city.id);
        if (hit) out[key] = [Math.round(hit.lat * 1e5) / 1e5, Math.round(hit.lng * 1e5) / 1e5];
        else if (MANUAL[key]) out[key] = MANUAL[key];
        else missing.push(key);
      }
    }
  }
}
fs.writeFileSync(
  path.join(__dirname, '../public/coords.js'),
  `/* 역 좌표 [위도, 경도] — tools/build-coords.js 로 생성. 원본: 공공데이터포털 전국도시철도역사정보표준데이터(공공누리 제1유형) */\n` +
    `window.SUBWAY_COORDS = ${JSON.stringify(out)};\n`
);
console.log(`좌표 ${Object.keys(out).length}개`, missing.length ? `없음: ${missing.join(', ')}` : '(모두 찾음)');
