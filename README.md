# S3A Lot Desk Mobile PWA v1.1

종사종팔 **S3A (S3 Aggressive Pure)** 운용 계산기를 GitHub Pages에 올려 휴대폰 홈 화면에 설치할 수 있도록 만든 PWA 버전입니다.

## 핵심 기능

- SOXL 전일 종가 vs **SOXL SMA200**으로 신규매수 100% / 50% 및 LOC +25% / +15% 계산
- 전일 SOXL IBS로 신규 로트 TP +2.5% / +3.0% 확정
- 로트별 독립 TP, D+7, **SOXX SMA50 + 로트 -6% TREND 조기청산**
- 당일 매도대금 선사용 금지
- 10거래일 회차, 순확정이익 70%를 B(N+2) 시작에 반영
- 가상 로트 장부, 거래/일별 CSV, JSON 백업/복원
- 증권사 실제 SOXL 수량과 가상 로트 수량 대조
- PWA 설치 및 오프라인 실행
- 휴대폰 Web Share를 이용한 JSON 백업 공유

## GitHub Pages 배포

자세한 절차는 `GITHUB_SETUP_KO.md`를 보세요. 가장 간단한 방법은 이 폴더의 **내용물 전체를 저장소 루트**에 올리고 GitHub의 `Settings > Pages`에서 `main / root`를 선택하는 것입니다.

## 중요한 데이터 보안

GitHub Pages의 앱 코드는 정적 파일입니다. **실제 계좌 상태와 가상 로트 장부는 브라우저 localStorage에만 저장**됩니다. `S3A_backup_*.json` 같은 운용 백업을 공개 저장소에 커밋하지 마세요. `.gitignore`에도 차단 규칙을 넣었습니다.

GitHub Pages만으로는 여러 기기의 localStorage를 자동 동기화할 수 없습니다. v1.1은 `휴대폰으로 공유` → 다른 기기에서 `JSON 복원` 방식으로 안전하게 이어서 운용합니다. 실시간 자동 동기화가 필요하면 별도 인증형 백엔드를 붙여야 합니다.

## 검증

`VERIFICATION.md`에 재검증 결과를 기록했습니다. v1.1의 전략 코어는 v1.0 검증 코어와 전략 로직이 동일하며 PWA/모바일 기능만 추가했습니다.
