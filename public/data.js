/*
 * 대한민국 도시철도 노선 데이터
 *  - segments: 운행 계통(본선/지선). 역 이름은 공백으로 구분, 순서는 "하행" 방향.
 *  - loop: 순환선이면 true (첫 역이 마지막에 한 번 더 나옴)
 *  - api: 서울 열린데이터광장 실시간 위치 API에서 쓰는 노선명 (없으면 실시간 미지원 → 시뮬레이션)
 *  - subwayId: 서울 실시간 도착 API의 노선 ID
 *  - cars: 열차 1편성 칸 수 (대표값)
 *  - op: 운행 정보(예상 시간표 생성용) — 첫차/막차(분 단위 HH:MM), 역간 평균 소요(분), 배차 간격(분)
 *
 * 운행 정보는 실제 운영사 공식 시간표가 아닌 평균값 기반 근사치입니다.
 */
(function () {
  const S = (s) => s.trim().split(/\s+/);

  const DEFAULT_OP = {
    first: '05:30',
    last: '24:00',
    perStation: 2,
    headway: { peak: 4, day: 7, night: 10, sat: 8, sun: 9 },
  };

  const CITIES = [
    {
      id: 'capital',
      name: '수도권',
      lines: [
        {
          id: 's1', cars: 10, name: '1호선', short: '1', color: '#0052A4', api: '1호선', subwayId: '1001',
          op: { first: '05:15', last: '24:10', perStation: 2.4, headway: { peak: 4, day: 8, night: 12, sat: 9, sun: 10 } },
          segments: [
            { name: '경원·경인선 (연천–인천)', stations: S(`연천 전곡 청산 소요산 동두천 보산 동두천중앙 지행 덕정 덕계 양주 녹양 가능 의정부 회룡 망월사 도봉산 도봉 방학 창동 녹천 월계 광운대 석계 신이문 외대앞 회기 청량리 제기동 신설동 동묘앞 동대문 종로5가 종로3가 종각 시청 서울역 남영 용산 노량진 대방 신길 영등포 신도림 구로 구일 개봉 오류동 온수 역곡 소사 부천 중동 송내 부개 부평 백운 동암 간석 주안 도화 제물포 도원 동인천 인천`) },
            { name: '경부·장항선 (구로–신창)', stations: S(`구로 가산디지털단지 독산 금천구청 석수 관악 안양 명학 금정 군포 당정 의왕 성균관대 화서 수원 세류 병점 세마 오산대 오산 진위 송탄 서정리 평택지제 평택 성환 직산 두정 천안 봉명 쌍용 아산 배방 온양온천 신창`) },
            { name: '병점기지선 (병점–서동탄)', stations: S(`병점 서동탄`), op: { headway: { peak: 20, day: 30, night: 40, sat: 30, sun: 30 } } },
            { name: '광명셔틀 (금천구청–광명)', stations: S(`금천구청 광명`), op: { headway: { peak: 20, day: 40, night: 60, sat: 40, sun: 40 } } },
          ],
        },
        {
          id: 's2', cars: 10, name: '2호선', short: '2', color: '#00A84D', api: '2호선', subwayId: '1002',
          op: { first: '05:30', last: '24:30', perStation: 2.1, headway: { peak: 2.5, day: 5, night: 8, sat: 6, sun: 7 } },
          segments: [
            { name: '본선 (순환)', loop: true, stations: S(`시청 을지로입구 을지로3가 을지로4가 동대문역사문화공원 신당 상왕십리 왕십리 한양대 뚝섬 성수 건대입구 구의 강변 잠실나루 잠실 잠실새내 종합운동장 삼성 선릉 역삼 강남 교대 서초 방배 사당 낙성대 서울대입구 봉천 신림 신대방 구로디지털단지 대림 신도림 문래 영등포구청 당산 합정 홍대입구 신촌 이대 아현 충정로 시청`) },
            { name: '성수지선 (성수–신설동)', stations: S(`성수 용답 신답 용두 신설동`), op: { headway: { peak: 6, day: 10, night: 12, sat: 10, sun: 10 } } },
            { name: '신정지선 (신도림–까치산)', stations: S(`신도림 도림천 양천구청 신정네거리 까치산`), op: { headway: { peak: 6, day: 10, night: 12, sat: 10, sun: 10 } } },
          ],
        },
        {
          id: 's3', cars: 10, name: '3호선', short: '3', color: '#EF7C1C', api: '3호선', subwayId: '1003',
          op: { perStation: 2.2, headway: { peak: 3.5, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '대화–오금', stations: S(`대화 주엽 정발산 마두 백석 대곡 화정 원당 원흥 삼송 지축 구파발 연신내 불광 녹번 홍제 무악재 독립문 경복궁 안국 종로3가 을지로3가 충무로 동대입구 약수 금호 옥수 압구정 신사 잠원 고속터미널 교대 남부터미널 양재 매봉 도곡 대치 학여울 대청 일원 수서 가락시장 경찰병원 오금`) }],
        },
        {
          id: 's4', cars: 10, name: '4호선', short: '4', color: '#00A5DE', api: '4호선', subwayId: '1004',
          op: { perStation: 2.2, headway: { peak: 3.5, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '진접–오이도', stations: S(`진접 오남 별내별가람 불암산 상계 노원 창동 쌍문 수유 미아 미아사거리 길음 성신여대입구 한성대입구 혜화 동대문 동대문역사문화공원 충무로 명동 회현 서울역 숙대입구 삼각지 신용산 이촌 동작 이수 사당 남태령 선바위 경마공원 대공원 과천 정부과천청사 인덕원 평촌 범계 금정 산본 수리산 대야미 반월 상록수 한대앞 중앙 고잔 초지 안산 능길 정왕 오이도`) }],
        },
        {
          id: 's5', cars: 8, name: '5호선', short: '5', color: '#996CAC', api: '5호선', subwayId: '1005',
          op: { perStation: 2.1, headway: { peak: 3, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [
            { name: '방화–하남검단산', stations: S(`방화 개화산 김포공항 송정 마곡 발산 우장산 화곡 까치산 신정 목동 오목교 양평 영등포구청 영등포시장 신길 여의도 여의나루 마포 공덕 애오개 충정로 서대문 광화문 종로3가 을지로4가 동대문역사문화공원 청구 신금호 행당 왕십리 마장 답십리 장한평 군자 아차산 광나루 천호 강동 길동 굽은다리 명일 고덕 상일동 강일 미사 하남풍산 하남시청 하남검단산`) },
            { name: '마천지선 (강동–마천)', stations: S(`강동 둔촌동 올림픽공원 방이 오금 개롱 거여 마천`), op: { headway: { peak: 6, day: 12, night: 15, sat: 12, sun: 12 } } },
          ],
        },
        {
          id: 's6', cars: 8, name: '6호선', short: '6', color: '#CD7C2F', api: '6호선', subwayId: '1006',
          op: { perStation: 2, headway: { peak: 4, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '응암순환–신내', stations: S(`역촌 불광 독바위 연신내 구산 응암 새절 증산 디지털미디어시티 월드컵경기장 마포구청 망원 합정 상수 광흥창 대흥 공덕 효창공원앞 삼각지 녹사평 이태원 한강진 버티고개 약수 청구 신당 동묘앞 창신 보문 안암 고려대 월곡 상월곡 돌곶이 석계 태릉입구 화랑대 봉화산 신내`) }],
        },
        {
          id: 's7', cars: 8, name: '7호선', short: '7', color: '#747F00', api: '7호선', subwayId: '1007',
          op: { perStation: 2.1, headway: { peak: 3, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '장암–석남', stations: S(`장암 도봉산 수락산 마들 노원 중계 하계 공릉 태릉입구 먹골 중화 상봉 면목 사가정 용마산 중곡 군자 어린이대공원 건대입구 자양 청담 강남구청 학동 논현 반포 고속터미널 내방 이수 남성 숭실대입구 상도 장승배기 신대방삼거리 보라매 신풍 대림 남구로 가산디지털단지 철산 광명사거리 천왕 온수 까치울 부천종합운동장 춘의 신중동 부천시청 상동 삼산체육관 굴포천 부평구청 산곡 석남`) }],
        },
        {
          id: 's8', cars: 6, name: '8호선', short: '8', color: '#E6186C', api: '8호선', subwayId: '1008',
          op: { perStation: 2, headway: { peak: 4, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '별내–모란', stations: S(`별내 다산 동구릉 구리 장자호수공원 암사역사공원 암사 천호 강동구청 몽촌토성 잠실 석촌 송파 가락시장 문정 장지 복정 남위례 산성 남한산성입구 단대오거리 신흥 수진 모란`) }],
        },
        {
          id: 's9', cars: 6, name: '9호선', short: '9', color: '#BDB092', api: '9호선', subwayId: '1009',
          op: { perStation: 1.9, headway: { peak: 3.5, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '개화–중앙보훈병원', stations: S(`개화 김포공항 공항시장 신방화 마곡나루 양천향교 가양 증미 등촌 염창 신목동 선유도 당산 국회의사당 여의도 샛강 노량진 노들 흑석 동작 구반포 신반포 고속터미널 사평 신논현 언주 선정릉 삼성중앙 봉은사 종합운동장 삼전 석촌고분 석촌 송파나루 한성백제 올림픽공원 둔촌오륜 중앙보훈병원`) }],
        },
        {
          id: 'gj', cars: 8, name: '경의·중앙선', short: '경의', color: '#77C4A3', api: '경의중앙선', subwayId: '1063',
          op: { first: '05:20', last: '24:00', perStation: 3, headway: { peak: 10, day: 15, night: 20, sat: 15, sun: 18 } },
          segments: [
            { name: '문산–지평', stations: S(`문산 파주 월롱 금촌 금릉 운정 야당 탄현 일산 풍산 백마 곡산 대곡 능곡 행신 강매 한국항공대 수색 디지털미디어시티 가좌 홍대입구 서강대 공덕 효창공원앞 용산 이촌 서빙고 한남 옥수 응봉 왕십리 청량리 회기 중랑 상봉 망우 양원 구리 도농 양정 덕소 도심 팔당 운길산 양수 신원 국수 아신 오빈 양평(경의중앙) 원덕 용문 지평`) },
            { name: '서울역 지선 (가좌–서울역)', stations: S(`가좌 신촌(경의중앙) 서울역`), op: { headway: { peak: 20, day: 30, night: 40, sat: 30, sun: 30 } } },
          ],
        },
        {
          id: 'ar', cars: 6, name: '공항철도', short: '공항', color: '#0090D2', api: '공항철도', subwayId: '1065',
          op: { first: '05:20', last: '23:50', perStation: 4, headway: { peak: 6, day: 10, night: 15, sat: 10, sun: 10 } },
          segments: [{ name: '서울역–인천공항2터미널', stations: S(`서울역 공덕 홍대입구 디지털미디어시티 마곡나루 김포공항 계양 검암 청라국제도시 영종 운서 공항화물청사 인천공항1터미널 인천공항2터미널`) }],
        },
        {
          id: 'gc', cars: 8, name: '경춘선', short: '경춘', color: '#0C8E72', api: '경춘선', subwayId: '1067',
          op: { first: '05:10', last: '23:40', perStation: 3.5, headway: { peak: 15, day: 20, night: 30, sat: 20, sun: 20 } },
          segments: [{ name: '청량리–춘천', stations: S(`청량리 회기 중랑 상봉 망우 신내 갈매 별내 퇴계원 사릉 금곡 평내호평 천마산 마석 대성리 청평 상천 가평 굴봉산 백양리 강촌 김유정 남춘천 춘천`) }],
        },
        {
          id: 'sb', cars: 6, name: '수인·분당선', short: '수인', color: '#FABE00', api: '수인분당선', subwayId: '1075',
          op: { first: '05:20', last: '24:00', perStation: 2.3, headway: { peak: 5, day: 9, night: 12, sat: 10, sun: 11 } },
          segments: [{ name: '청량리–인천', stations: S(`청량리 왕십리 서울숲 압구정로데오 강남구청 선정릉 선릉 한티 도곡 구룡 개포동 대모산입구 수서 복정 가천대 태평 모란 야탑 이매 서현 수내 정자 미금 오리 죽전 보정 구성 신갈 기흥 상갈 청명 영통 망포 매탄권선 수원시청 매교 수원 고색 오목천 어천 야목 사리 한대앞 중앙 고잔 초지 안산 능길 정왕 오이도 달월 월곶 소래포구 인천논현 호구포 남동인더스파크 원인재 연수 송도 인하대 숭의 신포 인천`) }],
        },
        {
          id: 'sbd', cars: 6, name: '신분당선', short: '신분당', color: '#D4003B', api: '신분당선', subwayId: '1077',
          op: { first: '05:30', last: '24:00', perStation: 2.5, headway: { peak: 4, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '신사–광교', stations: S(`신사 논현 신논현 강남 양재 양재시민의숲 청계산입구 판교 정자 미금 동천 수지구청 성복 상현 광교중앙 광교`) }],
        },
        {
          id: 'ui', cars: 2, name: '우이신설선', short: '우이', color: '#B0CE18', api: '우이신설선', subwayId: '1092',
          op: { perStation: 1.7, headway: { peak: 3.5, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '북한산우이–신설동', stations: S(`북한산우이 솔밭공원 4.19민주묘지 가오리 화계 삼양 삼양사거리 솔샘 북한산보국문 정릉 성신여대입구 보문 신설동`) }],
        },
        {
          id: 'sh', cars: 4, name: '서해선', short: '서해', color: '#81A914', api: '서해선', subwayId: '1093',
          op: { perStation: 3, headway: { peak: 10, day: 20, night: 25, sat: 20, sun: 20 } },
          segments: [{ name: '일산–원시', stations: S(`일산 풍산 백마 곡산 대곡 능곡 김포공항 원종 부천종합운동장 소사 소새울 시흥대야 신천 신현 시흥시청 시흥능곡 달미 선부 초지 시우 원시`) }],
        },
        {
          id: 'sl', cars: 3, name: '신림선', short: '신림', color: '#6789CA', api: '신림선', subwayId: '1094',
          op: { perStation: 1.8, headway: { peak: 4, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '샛강–관악산', stations: S(`샛강 대방 서울지방병무청 보라매 보라매공원 보라매병원 당곡 신림 서원 서울대벤처타운 관악산`) }],
        },
        {
          id: 'gtxa', cars: 8, name: 'GTX-A', short: 'A', color: '#9A6292', api: 'GTX-A', subwayId: '1032',
          op: { first: '05:30', last: '24:00', perStation: 5, headway: { peak: 10, day: 17, night: 20, sat: 17, sun: 17 } },
          segments: [
            { name: '운정중앙–서울역', stations: S(`운정중앙 킨텍스 대곡 연신내 서울역`) },
            { name: '수서–동탄', stations: S(`수서 성남 구성 동탄`) },
          ],
        },
        {
          id: 'ic1', cars: 8, name: '인천 1호선', short: '인1', color: '#7CA8D5',
          op: { perStation: 2, headway: { peak: 5, day: 8, night: 10, sat: 9, sun: 9 } },
          segments: [{ name: '계양–송도달빛축제공원', stations: S(`계양 귤현 박촌 임학 계산 경인교대입구 작전 갈산 부평구청 부평시장 부평 동수 부평삼거리 간석오거리 인천시청 예술회관 인천터미널 문학경기장 선학 신연수 원인재 동춘 동막 캠퍼스타운 테크노파크 지식정보단지 인천대입구 센트럴파크 국제업무지구 송도달빛축제공원`) }],
        },
        {
          id: 'ic2', cars: 2, name: '인천 2호선', short: '인2', color: '#ED8B00',
          op: { perStation: 1.9, headway: { peak: 3, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '검단오류–운연', stations: S(`검단오류 왕길 검단사거리 마전 완정 독정 검암 검바위 아시아드경기장 서구청 가정 가정중앙시장 석남 서부여성회관 인천가좌 가재울 주안국가산단 주안 시민공원 석바위시장 인천시청 석천사거리 모래내시장 만수 남동구청 인천대공원 운연`) }],
        },
      ],
    },
    {
      id: 'busan',
      name: '부산',
      lines: [
        {
          id: 'b1', cars: 8, name: '부산 1호선', short: '1', color: '#F06A00',
          op: { perStation: 2, headway: { peak: 4, day: 6, night: 10, sat: 7, sun: 8 } },
          segments: [{ name: '다대포해수욕장–노포', stations: S(`다대포해수욕장 다대포항 낫개 신장림 장림 동매 신평 하단 당리 사하 괴정 대티 서대신 동대신 토성 자갈치 남포 중앙 부산역 초량 부산진 좌천 범일 범내골 서면 부전 양정 시청 연산 교대 동래 명륜 온천장 부산대 장전 구서 두실 남산 범어사 노포`) }],
        },
        {
          id: 'b2', cars: 6, name: '부산 2호선', short: '2', color: '#81BF48',
          op: { perStation: 2, headway: { peak: 4.5, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '장산–양산', stations: S(`장산 중동 해운대 동백 벡스코 센텀시티 민락 수영 광안 금련산 남천 경성대·부경대 대연 못골 지게골 문현 국제금융센터·부산은행 전포 서면 부암 가야 동의대 개금 냉정 주례 감전 사상 덕포 모덕 모라 구남 구명 덕천 수정 화명 율리 동원 금곡 호포 증산 부산대양산캠퍼스 남양산 양산`) }],
        },
        {
          id: 'b3', cars: 6, name: '부산 3호선', short: '3', color: '#BB8C00',
          op: { perStation: 2, headway: { peak: 5, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '수영–대저', stations: S(`수영 망미 배산 물만골 연산 거제 종합운동장 사직 미남 만덕 남산정 숙등 덕천 구포 강서구청 체육공원 대저`) }],
        },
        {
          id: 'b4', cars: 6, name: '부산 4호선', short: '4', color: '#217DCB',
          op: { perStation: 1.8, headway: { peak: 5, day: 8, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '미남–안평', stations: S(`미남 동래 수안 낙민 충렬사 명장 서동 금사 반여농산물시장 석대 영산대 윗반송 고촌 안평`) }],
        },
      ],
    },
    {
      id: 'daegu',
      name: '대구',
      lines: [
        {
          id: 'd1', cars: 6, name: '대구 1호선', short: '1', color: '#D93F5C',
          op: { perStation: 2, headway: { peak: 4.5, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '설화명곡–하양', stations: S(`설화명곡 화원 대곡 진천 월배 상인 월촌 송현 서부정류장 대명 안지랑 현충로 영대병원 교대 명덕 반월당 중앙로 대구역 칠성시장 신천 동대구역 동구청 아양교 동촌 해안 방촌 용계 율하 신기 반야월 각산 안심 대구한의대병원 부호 하양`) }],
        },
        {
          id: 'd2', cars: 6, name: '대구 2호선', short: '2', color: '#00AA80',
          op: { perStation: 2, headway: { peak: 4.5, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '문양–영남대', stations: S(`문양 다사 대실 강창 계명대 성서산업단지 이곡 용산 죽전 감삼 두류 내당 반고개 청라언덕 반월당 경대병원 대구은행 범어 수성구청 만촌 담티 연호 수성알파시티 고산 신매 사월 정평 임당 영남대`) }],
        },
        {
          id: 'd3', cars: 3, name: '대구 3호선', short: '3', color: '#FFB100',
          op: { perStation: 1.8, headway: { peak: 5, day: 7, night: 10, sat: 8, sun: 9 } },
          segments: [{ name: '칠곡경대병원–용지', stations: S(`칠곡경대병원 학정 팔거 동천 칠곡운암 구암 태전 매천 매천시장 팔달 공단 만평 팔달시장 원대 북구청 달성공원 서문시장 청라언덕 남산 명덕 건들바위 대봉교 수성시장 수성구민운동장 어린이세상 황금 수성못 지산 범물 용지`) }],
        },
      ],
    },
    {
      id: 'daejeon',
      name: '대전',
      lines: [
        {
          id: 'dj1', cars: 4, name: '대전 1호선', short: '1', color: '#007448',
          op: { perStation: 2, headway: { peak: 5, day: 8, night: 12, sat: 9, sun: 10 } },
          segments: [{ name: '판암–반석', stations: S(`판암 신흥 대동 대전역 중앙로 중구청 서대전네거리 오룡 용문 탄방 시청 정부청사 갈마 월평 갑천 유성온천 구암 현충원 월드컵경기장 노은 지족 반석`) }],
        },
      ],
    },
    {
      id: 'gwangju',
      name: '광주',
      lines: [
        {
          id: 'gw1', cars: 4, name: '광주 1호선', short: '1', color: '#009088',
          op: { perStation: 2, headway: { peak: 5, day: 8, night: 12, sat: 9, sun: 10 } },
          segments: [{ name: '녹동–평동', stations: S(`녹동 소태 학동증심사입구 남광주 문화전당 금남로4가 금남로5가 양동시장 돌고개 농성 화정 쌍촌 운천 상무 김대중컨벤션센터 공항 송정공원 광주송정 도산 평동`) }],
        },
      ],
    },
  ];

  // 기본 운행정보 병합
  for (const city of CITIES) {
    for (const line of city.lines) {
      line.city = city.id;
      line.op = Object.assign({}, DEFAULT_OP, line.op || {});
      line.op.headway = Object.assign({}, DEFAULT_OP.headway, (line.op && line.op.headway) || {});
      line.segments.forEach((seg, i) => {
        seg.index = i;
        seg.op = Object.assign({}, line.op, seg.op || {});
        seg.op.headway = Object.assign({}, line.op.headway, (seg.op && seg.op.headway) || {});
      });
    }
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.SUBWAY_DATA = { CITIES };
  if (typeof module !== 'undefined') module.exports = { CITIES };
})();
