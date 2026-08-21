# S3A Mobile PWA v1.1 재검증 보고서

검증일: 2026-08-20

## 결론

**전략 코어 재검증 통과.** v1.1은 PWA 설치, 오프라인 캐시, 모바일 백업 공유, 증권사 수량 대조 UI를 추가했으며 S3A 매매 규칙은 변경하지 않았습니다.

## 독립 엔진 전체기간 교차검증

데이터:
- SOXL: 2010-03-11 ~ 2026-07-17
- SOXX 보조지표 사용
- 초기자본: $10,000
- 정수주 floor

### 비용 0

- 최종 평가액: **$4,066,747.26**
- CAGR: **44.4040469%**
- MDD: **-28.6747845%**
- Calmar: **1.54853986**
- 신규매수: **4,088**
- 청산 로트: **4,086**
- TP / D+7 / TREND: **2,802 / 546 / 738**
- 종료 열린 로트: **2**
- no_cash / underfilled / cash_limited / LOC reject: **0 / 2,071 / 152 / 24**
- 최대 동시 열린 로트: **7**

### 편도 5bp

- 최종 평가액: **$3,210,447.63**
- CAGR: **42.3309816%**
- MDD: **-30.1284960%**
- Calmar: **1.40501476**

## 깊은 교차검증

독립 Python 기준엔진과 PWA JavaScript 코어를 0bp 및 5bp 두 환경에서 비교했습니다.

- 일별 상태: **4,113 / 4,113 행 일치** × 2개 비용 시나리오
  - 날짜
  - 종가
  - cash
  - shares
  - equity
  - targetPrincipal
  - openLots
  - blockNo / blockDay
- 거래 이벤트: **8,174 / 8,174 건 일치** × 2개 비용 시나리오
  - 날짜
  - BUY / SELL
  - lotId
  - 수량
  - 체결가격
  - 청산사유
  - blockNo
- JavaScript 단위테스트: **20 / 20 PASS**
- HTML DOM 참조 누락: **0**
- HTML 중복 ID: **0**
- JavaScript / Service Worker 문법검사: **PASS**
- Manifest JSON 파싱: **PASS**

## 핵심 규칙 재확인

- SOXL 전일 종가 >= SMA200: 기준원금/10, LOC +25%
- SOXL 전일 종가 < SMA200: 위 금액의 50%, LOC +15%
- 전일 IBS <= 0.25: 신규 로트 TP +3.0%; 그 외 +2.5%
- TP는 목표가 지정가가 아니라 오늘 종가가 TP 이상이면 오늘 종가 청산
- D+7 거래일 강제청산
- TREND = 전일 SOXX 종가 < SOXX SMA50 **AND** 전일 SOXL 종가 <= 개별 로트 진입가 × 0.94
- TP > D+7 > TREND 사유 우선순위
- 매도일 신규매수 가능
- 신규매수 수량은 당일 매도대금을 선사용하지 않고 start_cash 기준
- 10거래일 복리회차, B(N) 양의 순확정손익 70%를 B(N+2) 첫날 기준원금에 추가

## 코드 식별자

- 전략: S3A v1.0 ruleset
- 앱: S3A Lot Desk Mobile PWA v1.1
- s3a-core.js SHA-256: `e1c8372da63b1a2634fe09925694695a0aae4a744b6b89953d55dc13f1bf45d4`

