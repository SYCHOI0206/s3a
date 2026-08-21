# GitHub Pages + 휴대폰 설치 절차

## 1. GitHub 저장소 만들기

1. GitHub에서 새 저장소를 만듭니다. 예: `s3a-lot-desk`.
2. 이 패키지 폴더 안의 파일들을 저장소 **최상위(root)** 에 올립니다.
   - `index.html`
   - `s3a-core.js`
   - `manifest.webmanifest`
   - `sw.js`
   - `icons/`
   - 나머지 문서 파일
3. 운용 백업 JSON이나 거래 CSV는 올리지 마세요.

## 2. GitHub Pages 켜기

1. 저장소 `Settings`로 이동합니다.
2. `Pages`를 엽니다.
3. `Build and deployment`에서 **Deploy from a branch**를 선택합니다.
4. Branch는 `main`, Folder는 `/ (root)`로 선택하고 저장합니다.
5. 배포가 완료되면 아래 형식의 주소가 생성됩니다.
   - `https://사용자명.github.io/s3a-lot-desk/`

PWA는 HTTPS가 필요하며 GitHub Pages 주소는 HTTPS라 설치용으로 적합합니다.

## 3. Android 설치

1. Chrome으로 GitHub Pages 주소를 엽니다.
2. 앱 상단의 `앱 설치` 버튼을 누르거나 Chrome 메뉴의 `앱 설치` / `홈 화면에 추가`를 선택합니다.
3. 설치 후 일반 앱처럼 홈 화면에서 실행합니다.

## 4. iPhone 설치

1. **Safari**로 GitHub Pages 주소를 엽니다.
2. Safari의 공유 버튼을 누릅니다.
3. `홈 화면에 추가`를 선택합니다.
4. 홈 화면의 S3A 아이콘으로 실행합니다.

## 5. 현재 계산기 기록을 휴대폰으로 옮기기

기존 v1.0 계산기:
1. `설정` → `JSON 백업`.
2. 생성된 JSON을 휴대폰으로 보냅니다.

새 PWA:
1. `설정` → `JSON 복원`.
2. 기존 백업 파일을 선택합니다.

v1.1은 기존 v1.0 백업 구조와 호환됩니다.

## 6. PC ↔ 휴대폰 연계 방법

각 브라우저의 localStorage는 서로 독립적입니다. 따라서 현재 버전의 안전한 연계 방법은 다음입니다.

1. 거래를 확정한 **주 기기**에서 `휴대폰으로 공유` 또는 `JSON 저장`을 실행합니다.
2. 다른 기기에서 그 JSON을 `JSON 복원`합니다.
3. 두 기기에서 동시에 서로 다른 거래를 확정하지 않는 것이 좋습니다. 운용 장부의 기준 기기를 하나 정하세요.

### 권장 운용

- 휴대폰을 주 운용기기로 사용
- PC는 조회/백업용
- 중요한 거래 확정 뒤 JSON 백업
- 증권사 실제 SOXL 보유수량을 설정에 입력해 가상 로트 총수량과 매일 대조

## 7. 업데이트

같은 GitHub 저장소의 파일을 새 버전으로 교체하면 서비스 워커가 새 파일을 받아옵니다. **같은 GitHub Pages 주소를 유지하면 localStorage의 운용 장부는 그대로 유지**됩니다. 그래도 업데이트 전 JSON 백업을 권장합니다.
