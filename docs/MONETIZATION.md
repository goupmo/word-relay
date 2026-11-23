# 수익화 구조

모든 수익 기능은 **설정 전에는 꺼져 있습니다.** 값을 채우면 그때 켜져요.

| 수익원 | 위치 | 켜는 법 | 상태 |
|---|---|---|---|
| 배너 광고 (카카오 애드핏) | 홈 / 대기실 / 라운드 결과 화면 (게임 중에는 절대 안 뜸) | `public/config.js` 의 `adfitUnitId` | 코드 완료, 단위 ID 필요 |
| 광고 제거 (1회 결제, Google Play 결제) | 홈 화면 버튼 (Play 앱 안에서만 보임) | 아래 "광고 제거 켜기" | 코드·서버 검증 완료, 계정 설정 필요 |
| 개발자 후원 링크 | 홈 화면 버튼 | `public/config.js` 의 `donateUrl` | 코드 완료, 링크 필요 |

## 1. 배너 광고 (애드핏)
1. https://adfit.kakao.com 에서 매체(웹사이트 `word-relay.onrender.com`)와 광고단위(320x100)를 만들고 심사를 받습니다.
2. 광고단위 ID(`DAN-...`)를 `adfitUnitId` 에 넣고 커밋·배포합니다.
3. Play Console > 앱 콘텐츠 > **광고** 선언을 "예"로 바꿉니다. (이 앱은 현재 "아니요")
4. 개인정보처리방침에는 이미 광고 안내가 들어 있습니다.

## 2. 광고 제거 켜기 (순서대로)
1. Play Console 에서 결제 프로필(판매자 계정)을 연결합니다. (통신판매업 번호 입력은 이미 완료)
2. 수익 창출 > 제품 > **인앱 상품**에서 일회성 상품을 만듭니다. 상품 ID 예: `remove_ads`, 가격 예: 2,000원.
3. Google Cloud 에서 서비스 계정을 만들고 키(JSON)를 받습니다. Play Console > 설정 > API 액세스에서 그 서비스 계정에 **주문 및 구독 관리** 권한을 줍니다.
4. Render > Environment 에 세 값을 넣습니다.
   - `PLAY_SERVICE_ACCOUNT_JSON` = 키 파일 내용 전체
   - `PLAY_PACKAGE_NAME` = `com.uniquetreasure.wordrelay`
   - `PLAY_AD_FREE_SKU` = 2번의 상품 ID
5. `android/twa-manifest.json` 의 `"features": {}` 를 `"features": { "playBilling": { "enabled": true } }` 로 바꾸고 안드로이드 빌드를 다시 돌려 새 버전을 올립니다. (`gh workflow run android.yml --repo goupmo/word-relay`)
6. 라이선스 테스터 계정으로 구매·복원을 시험합니다.

- 서버가 구매를 검증하고 **확인(acknowledge)** 합니다. 3일 안에 확인하지 않으면 Google 이 자동 환불해요.
- 서버 설정(4번)이 없으면 버튼이 아예 안 보여서, 결제만 되고 검증이 안 되는 일은 없습니다.
- 결제는 Play 스토어로 설치한 앱에서만 됩니다. 웹 브라우저·PWA 에서는 버튼이 안 보여요.

## 3. 후원 링크
토스/카카오페이 송금 링크 등을 `donateUrl` 에 넣으면 홈 화면에 "개발자 응원하기" 버튼이 생깁니다.

## 정책 주의
- Google Play: 앱에서 디지털 상품(광고 제거 등)을 팔 땐 Play 결제를 써야 합니다. 후원 링크는 "기능을 사는 것"이 아닌 자발적 후원일 때만 두세요.
- 광고 클릭을 유도하는 문구는 넣지 않습니다. 광고는 게임 화면에 두지 않습니다.
