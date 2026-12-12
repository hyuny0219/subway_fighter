/*
 * API 중계 서버 주소.
 *  - 비워 두면 같은 주소의 /api 를 사용 (npm start 로 로컬 실행할 때)
 *  - GitHub Pages 배포 시에는 Cloudflare Worker 주소 (예: https://subway-fighter-api.이름.workers.dev)
 *    → 저장소 Settings › Secrets and variables › Actions › Variables 의 SUBWAY_API_BASE 로 설정하면
 *      배포 워크플로가 이 파일을 자동으로 바꿔 씁니다.
 */
window.SUBWAY_API_BASE = window.SUBWAY_API_BASE || '';
