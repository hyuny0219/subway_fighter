# 🚇 지하철 파이터

대한민국 지하철 **노선도 · 시간표 · 실시간 열차 위치**를 한 화면에서 보는 웹앱입니다.

## 기능

| 기능 | 설명 |
| --- | --- |
| 전체 노선도 (첫 화면) | 공식 노선도처럼 가로·세로·45도 직선, 둥근 꺾임, 나란히 달리는 노선 표시. 처음엔 전체가 한눈에, 핀치·두 번 탭·휠로 확대. **노선을 누르면 노선별 보기로**, **역을 누르면 출발·경유·도착 지정** 후 경로 강조. 모바일은 길찾기를 지도 위 두 줄 요약으로 |
| 노선도 | 수도권(1~9호선, 경의·중앙, 공항철도, 경춘, 수인·분당, 신분당, 우이신설, 서해, 신림, GTX-A, 인천 1·2호선), 부산 1~4호선, 대구 1~3호선, 대전 1호선, 광주 1호선. 지선 구간, 환승역 배지 표시 |
| 열차 위치 | 노선도 위에 하행(주황▼)·상행(하늘▲) 열차 표시. 수도권은 **서울시 실시간 열차 위치 API**(15초 간격), 키가 없거나 다른 지역이면 배차 간격 기반 **예상 위치** |
| 실시간 도착 | 역을 누르면 노선·방면별 도착 정보 (수도권 실시간 / 그 외 예상) |
| 시간표 | 수도권은 **서울시 공식 역별 열차 시간표 API**(행선지·급행 표시), 그 외 지역/키 미설정 시 예상 시간표. 요일(평일/토/일·공휴일) 선택, 다음 열차 강조 |
| 모바일 | 홈 화면에 설치 가능한 앱(PWA), 하단 시트(손잡이 탭=확대, 아래로 끌기=닫기), 즐겨찾기 역, 오프라인에서도 노선도·예상 시간표 |
| 역 검색 | 전국 역 이름 검색, 환승 노선 표시 |
| 길찾기 | 출발역·**경유역(최대 3개)**·도착역을 고르면 소요 시간, 도착 예정 시각, 환승·대기·도보 시간과 구간별 탑승 시각. 최소 시간/최소 환승, 출발 시각 지정 가능. 첫 열차 대기는 공식 시간표가 있으면 그것으로 계산 |
| 칸별 혼잡도 | 노선도에서 열차를 누르면 칸별 혼잡도(정원 대비 탑승률, 여유 ~80 · 보통 ~130 · 주의 ~150 · 혼잡 150%~). SK 키가 있으면 ① **실시간 칸 혼잡도** → 안 되면 ② **통계 칸 혼잡도**(그 열차가 들어가는 역·진입 방향·지금 요일·10분대 평균, 수도권 1~9호선·신분당선) → 그 외에는 ③ 시간대·노선 패턴 기반 **추정치**. 화면에 「실시간/통계/추정」 표시 |

## 실행

```bash
# Node.js 18 이상, 추가 설치 없음
npm start                                   # http://localhost:3000 (예상 정보 모드)

SEOUL_API_KEY=실시간키 \
SEOUL_OPENAPI_KEY=일반인증키 \
npm start                                   # 실시간 위치·도착 + 공식 시간표
```

두 키 모두 [서울 열린데이터광장](https://data.seoul.go.kr)에서 무료로 발급받습니다. 키는 서버에서만 쓰이고 브라우저에 노출되지 않습니다.

| 환경변수 | 발급 메뉴 | 용도 |
| --- | --- | --- |
| `SEOUL_API_KEY` | 인증키 신청 → **실시간 지하철** 인증키 | 실시간 열차 위치·도착 (`swopenapi.seoul.go.kr`) |
| `SEOUL_OPENAPI_KEY` | 인증키 신청 → **일반 인증키** | 공식 시간표: 「서울시 지하철역 정보」(역 코드) + 「서울시 역코드로 지하철역별 열차 시간표 정보 검색」 (`openapi.seoul.go.kr:8088`) |
| `SK_OPEN_API_KEY` (선택) | [SK open API](https://openapi.sk.com) 가입 → 앱 생성 → **지하철 혼잡도** 상품 사용 신청 → 앱의 **appKey** | 칸별 혼잡도. 실시간(`/puzzle/subway/congestion/rltm/trains/…`)은 상품에 따라 별도 승인이 필요할 수 있고, 통계(`/puzzle/subway/congestion/stat/car/stations/{역번호}`, 실패 시 `/transit/puzzle/subway/congestion/stat/car`)는 역번호를 위해 `SEOUL_OPENAPI_KEY` 도 함께 쓰면 좋습니다. 사용량·요금은 SK 사이트에서 확인. **Free 플랜은 월 10회**라, 서버가 월 사용량을 세어 한도를 넘기지 않고(`SK_MONTHLY_LIMIT`, 기본 10), 받은 통계는 30일 저장하며, 저장된 통계가 없으면 화면의 「SK 통계로 보기」 버튼을 누를 때만 호출합니다. 실시간은 기본으로 꺼져 있습니다(`SK_REALTIME=on`). |

키는 프로젝트 폴더의 `.env` 파일에 넣어도 됩니다 (git 에 올라가지 않음). 개발 중에는 `npm run dev` 로 실행하면 파일 수정 시 서버가 자동 재시작됩니다.

```
SEOUL_API_KEY=실시간키
SEOUL_OPENAPI_KEY=일반인증키
```

**실시간 API 하루 1,000회 제한** — 실시간 지하철 키는 하루 1,000회만 호출할 수 있습니다. 서버는 남은 호출 수를 남은 운행 시간(05~24시)에 고르게 나눠 쓰도록 실제 호출 간격을 자동 조절하고(아침엔 약 1분 간격), 그 사이에는 마지막 데이터를 재사용합니다. 여러 사람이 접속해도 같은 노선·역 데이터는 공유합니다. 한도를 다 쓰면 자정(KST)까지 공식 시간표/예상 정보로 표시됩니다. 서울 열린데이터광장의 **활용사례(갤러리)에 서비스를 등록해 승인받으면 호출 제한이 풀립니다**. 제한이 풀린 키라면 `SEOUL_API_DAILY_LIMIT=100000` 처럼 늘려 주세요.

공식 시간표가 없는 역·노선(서울시 데이터 미제공)은 자동으로 예상 시간표로 표시됩니다.

## GitHub Pages 배포 (화면) + Cloudflare Worker (API 중계)

GitHub Pages 는 정적 파일만 올릴 수 있어서, 서울시 API 키를 숨기고 대신 호출하는 부분은 **Cloudflare Worker**(무료)가 맡습니다.

```
휴대폰/PC 브라우저 ──▶ GitHub Pages (public/)            https://hyuny0219.github.io/subway_fighter/
                 └──▶ Cloudflare Worker (worker/)      https://subway-fighter-api.<계정>.workers.dev
                              └──▶ 서울 열린데이터광장 API (키는 Worker 비밀값으로만 보관)
```

### 1) Cloudflare Worker 배포 (PC에서 한 번)

```bash
cd worker
npx wrangler login                          # 브라우저에서 Cloudflare 로그인/가입
npx wrangler secret put SEOUL_API_KEY       # 실시간 지하철 키 붙여넣기
npx wrangler secret put SEOUL_OPENAPI_KEY   # 일반 인증키 붙여넣기
npx wrangler secret put SK_OPEN_API_KEY     # (선택) SK 칸 혼잡도 appKey
npx wrangler deploy                         # 끝나면 https://subway-fighter-api.<계정>.workers.dev 주소 출력
```

- 처음 `secret put` 할 때 Worker 가 아직 없으면 새로 만들지 물어봅니다 → `Y`.
- 하루 호출 수를 세는 KV 저장소(`USAGE`)는 첫 `deploy` 때 자동으로 만들어집니다(물어보면 `Y`).
- 확인: 출력된 주소 뒤에 `/api/status` 를 붙여 열면 `"realtime":true,"timetable":true` 가 나와야 합니다.
- 다른 주소(커스텀 도메인 등)에서 쓰려면 `worker/wrangler.toml` 의 `ALLOWED_ORIGINS` 에 추가하세요.

### 2) GitHub Pages 켜기

1. 저장소 **Settings › Pages › Build and deployment › Source** 를 **GitHub Actions** 로 선택
2. **Settings › Secrets and variables › Actions › Variables** 탭 › **New repository variable**
   - Name: `SUBWAY_API_BASE`
   - Value: 1)에서 받은 Worker 주소 (예: `https://subway-fighter-api.<계정>.workers.dev`)
3. **Actions › Deploy to GitHub Pages › Run workflow** (이후에는 `public/` 이 바뀌어 기본 브랜치에 올라가면 자동 배포)

배포되면 `https://hyuny0219.github.io/subway_fighter/` 에서 열립니다. Worker 없이 배포해도 노선도·예상 위치·예상 시간표는 동작합니다.

### 휴대폰에 앱처럼 설치

Pages 주소(HTTPS)를 휴대폰에서 열고
- Android(Chrome): 상단의 「앱 설치」 버튼 또는 메뉴 → 홈 화면에 추가
- iPhone(Safari): 공유 버튼 → 홈 화면에 추가

주소창 없이 전체 화면으로 열리고, 오프라인에서도 노선도와 예상 시간표를 볼 수 있습니다.

## 다른 배포 방법

- **같은 Wi-Fi에서 바로**: PC에서 `npm start` → 콘솔에 나오는 `http://192.168.x.x:3000` 을 휴대폰에서 열기 (HTTPS 가 아니어서 설치·오프라인 기능은 없음)
- **Node 서버 하나로**: Docker 로 아무 서버에나 (Render, Fly.io 등)
  ```bash
  docker build -t subway-fighter .
  docker run -p 3000:3000 -e SEOUL_API_KEY=... -e SEOUL_OPENAPI_KEY=... subway-fighter
  ```

## 주의

- 「공식」 표시가 없는 **예상 시간표와 예상 위치는 공식 정보가 아닙니다.** 노선별 첫차·막차·평균 배차 간격·역간 소요시간으로 계산한 근사치이며 급행·구간 운행은 반영되지 않습니다.
- 실시간 정보는 서울시 API가 제공하는 수도권 노선에만 해당합니다 (인천 1·2호선, 부산·대구·대전·광주는 예상 정보).
- 노선 데이터(`public/data.js`)는 2026년 기준으로 작성했으며, 신규 개통역은 반영이 늦을 수 있습니다.

## 구조

```
api/core.mjs       서울시 API 중계 로직 (호출 한도 관리, 공식 시간표) — Node 서버와 Worker 공용
server.js          로컬/자체 서버: 정적 파일 + /api/* (api/core.mjs 사용)
worker/            Cloudflare Worker: GitHub Pages 용 /api/* (api/core.mjs 사용)
.github/workflows/pages.yml  public/ → GitHub Pages 배포
public/config.js   API 중계 주소 (Pages 배포 시 SUBWAY_API_BASE 로 자동 설정)
public/data.js     노선·역·운행 정보
public/schedule.js 예상 시간표 / 열차 위치 계산
public/app.js      화면
public/route.js    길찾기 (경로 탐색 + 경유 + 시간표 기반 소요 시간)
public/netmap.js   전체 노선도 그리기 (SVG, 이동·확대, 역/노선 클릭)
public/schematic.js  공식 노선도 스타일 배치 — tools/build-schematic.js 가 역 좌표로 자동 계산
                   (실제 위치에서 시작 → 역 간격 고르게·도심 넓게·사각형 틀 안으로·0/45/90도로 정리)
public/coords.js   역 좌표 — tools/build-coords.js 가 tools/data/stations_kr.csv 로 생성
                   (공공데이터포털 「전국도시철도역사정보표준데이터」, 공공누리 제1유형)
public/congestion.js  칸별 혼잡도 단계·추정
public/sw.js       오프라인 캐시 (PWA)
public/manifest.webmanifest, public/icons/  홈 화면 설치용
test/run.js        데이터·계산 검증 (npm test)
```
