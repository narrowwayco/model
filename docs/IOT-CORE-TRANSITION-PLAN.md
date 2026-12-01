# AWS IoT Core 원격 통신 전환 — 확정 요구사항 및 구현 계획

기준일: 2026-11-27 / 회사 개발 로컬 머신 master `4668f94` (2.2.4)

## 1. 프로젝트 경계

이번 프로젝트는 Cloudflare Tunnel/포트포워딩을 대체할 **독립적인 원격 관리 통신 모듈** 구축이다. 전체 시스템 리팩토링이나 결제·제조 체계 변경이 아니다. 이 문서는 앞서 제시한 포괄적인 IoT 플랫폼 구상보다 우선하는 현재 구현 범위다.

```text
기존: 관리자웹 → 기존 API/권한 검사 → Lambda → 터널/포트포워딩 → HTTP 라우터 → 기존 Service
전환: 관리자웹 → 기존 API/권한 검사 → Lambda → IoT Core → MQTT Handler → 기존 Service

현장: 상품 선택 → 기존 결제 → 기존 로컬 HTTP/IPC → 기존 Service (MQTT 상태를 참조하지 않음)
```

- 기존 AWS API의 업무 계약, 관리자 인증·권한 체계는 유지한다. 원격 명령 전달 구현과 결과 조회의 호환 확장만 별도 검토한다.
- 상품 선택, 결제 모듈, 제조·시리얼 프로토콜, 주문·매출 저장 정책, 센서 타임아웃은 변경하지 않는다.
- MQTT는 머신 부팅·로그인·판매 가능 조건이 아니다. 원격 인증서가 없거나 만료되어도 원격 기능만 사용할 수 없어야 한다.
- 로컬 MQTT Broker, 오프라인 신규 주문·결제, 장비 플랫폼 전체 개편은 제외한다.
- 잠금장치는 향후 확장 대상이다. deviceId/storeId 및 capability 분리만 고려하고 현재 PoC에서 실제 잠금·결제 연동은 구현하지 않는다.
- 회사 개발에서만 구축·테스트한다. 운영 및 브루아 Lambda/홈페이지/DB는 변경하지 않는다.

## 2. 운영 정책 및 최종 검수 조건

| 장애 | 현장 판매 정책 | 원격 제어 |
| --- | --- | --- |
| 정상 | 가능 | 가능 |
| IoT Core 장애 / MQTT 접속 실패 / MQTT 포트 차단 | 기존 인터넷·결제·제조가 정상이면 가능 | 불가능, 원격 연결 불가 표시 |
| 매장 인터넷 단절 | 신규 주문·결제 지원 범위 밖 | 불가능 |
| 결제 모듈 장애 | 결제 불가능 | IoT 연결과 앱이 정상이면 진단 등 원격 통신 가능 |

표는 운영 요구사항이다. 기존 프로그램이 인터넷 단절을 어떤 시점에 감지·차단하는지는 별도 검증하며, 이번 전환을 이유로 새로운 오프라인 판매 정책을 넣지 않는다. 원격 연결 가능이 제조·재시작 등 모든 명령의 실행 허용을 뜻하지도 않는다.

**합격 조건:** IoT 연결만 완전히 차단하고 매장 인터넷·기존 결제·제조 API는 정상으로 둔 상태에서, 기존과 동일한 상품 선택·결제·제조·매출 처리 흐름이 동작해야 한다. 전체 인터넷 차단과 IoT 전용 차단은 다른 테스트로 수행한다.

이미 결제된 주문은 통신 실패 때문에 재결제·재제조하지 않는다. 주문·제조 결과 보존 능력은 기존 코드에서 검증하고, 부족하면 별도 영향 검토 및 승인 사항으로 올린다.

## 3. 실제 소스 분석 결과

| 파일/경로 | 확인한 현재 동작 | 전환 설계에 주는 제약 |
| --- | --- | --- |
| `src/main.js` | UPnP 설정 → 로컬 서버 → 창 생성. did-finish-load에서 터널 설정 후 머신 등록 호출. 시리얼 폴링/매출 재전송 시작도 포함 | 기존 부팅 흐름을 MQTT 연결 완료로 감싸지 않음. 원격 시작·등록을 터널 성공과 분리하는 최소 변경은 사전 검토 |
| `src/services/portForwarding.js` | UPnP 매핑·55분 갱신. Promise를 반환하지 않음 | main의 await 문법만 보고 부팅이 매핑 완료를 기다린다고 단정하지 않음. 제거는 최종 전환 단계이며 현재는 유지 |
| `src/cloudflare/cloudflared.js` | 토큰 요청, 프로세스 시작/종료, 주기적 health 확인 | 병행기간 유지. MQTT 장애를 이유로 터널 생성·삭제를 자동 반복하지 않음 |
| `src/server.js`, `src/renderer/api/orderApi.js`, `menuApi.js` | 로컬 3142가 현장 주문·세척·장비 설정에도 사용됨. 결제 데몬은 별도 로컬 포트 | **터널 제거와 로컬 HTTP 서버 제거는 다름. 서버/로컬 요청/결제 데몬 유지**. 0.0.0.0 바인딩 변경도 별도 검토 |
| `src/serial/portProcesses/Connect.js` | `/start-order`는 매출 저장/재전송 준비·재고 요청·제조를 수행. `/admin-order`는 폴링 제어와 제조 수행 | 원격 제조를 현장 결제 주문으로 잘못 매핑하지 않음. 기존 원격 핸들러의 선후처리 보존 |
| `src/serial/portProcesses/Admin.js` | recipe 검증, 폴링 중지, admin*Order 호출, finally에서 폴링 복구 | MQTT에서 Service만 호출하고 검증·폴링 복구를 빠뜨리면 안 됨 |
| `src/serial/portProcesses/Cup.js`, `Ice.js`, `Order.js` | 일부 동작은 Service가 아니라 라우터에서 시리얼 write/모듈을 직접 호출 | 모든 HTTP가 이미 Service로 분리됐다는 가정은 틀림. 필요한 원격 동작만 최소 추출하고 기존 경로 동등성 검사 |
| `src/services/serialOrderManager.js` | 기존 제조·세척/센서 대기 로직. startOrder finally에서 completed 이벤트 발생. extractorHome은 오류를 로그 후 삼킴. 모듈 하단 processQueue() 직접 호출도 존재 | completed 이벤트나 Promise resolve만으로 물리 동작 성공 판정 금지. import 부작용 점검 필요. 오류 정책 변경은 별도 승인 |
| `src/services/orderSalesSync.js` | 저장 실패 시 `pending-order-sales.json` 보관, 재시도 워커 및 orderId 사용 | 매출 저장 재전송은 확인됨. 결제 완료 후 모든 제조 단계·재부팅 복구까지 보장하는 장치라고 확대 해석하지 않음 |
| 관리자웹 `src/ts/page/deviceManage.ts` | 일부 경로는 registry의 isOnline/availableUrl로 사전 판단. 명령은 기존 model_machine_controll API 사용 | MQTT 장비가 availableUrl 없이도 제어 가능하도록 원격 UI 호환 분기 필요. 판매 UI가 아닌 관리자 원격 UI 범위 |
| 기존 model_machine_controll / model_machine_sqs | 관리자 명령을 큐로 전달하고 HTTP 실행 결과를 기다림 | 기존 API·권한 유지, 장비별 전송 경로 선택. MQTT 발행 후 물리 완료까지 Lambda를 동기로 붙잡지 않음 |

소스 열람만 수행했다. Service import, 앱 실행, 시리얼·결제·터널 호출은 실행하지 않았다. 현재 코드에 모든 현장/원격 경로를 포괄하는 충돌 방지 장치가 있다고 확정하지 않는다.

## 4. 독립성 설계

### 4.1 첫 PoC

- 별도 `model-iot-poc` 프로젝트에서 검증하고 실제 `model` 프로젝트로 통합한다. 현재 구현·검증 내역은 IOT-AUTO-ENROLLMENT-DEV-20261201.md를 따른다.
- 일반 Node.js 프로그램이며 Electron/serialOrderManager/COM 포트/기존 모델 프로세스를 import하거나 호출하지 않는다.
- 가상 GET_STATUS 및 REFRESH_ORDER부터 검증. 가상 세척·제조는 지연·실패·중복 처리 검증용이며 하드웨어와 무관하다.

### 4.2 실제 머신 연결

- MQTT 네트워크 클라이언트는 별도 자식 프로세스로 격리하는 설계를 우선한다. 메인 프로세스에는 범위가 제한된 IPC와 기존 Service 어댑터만 둔다. Electron 패키징·지원 SDK를 PoC 후 검토해 실행 방식 확정.
- MQTT 인증·DNS·네트워크·인증서 오류, 프로세스 종료는 원격 기능 오류로 처리한다. 창 닫기·앱 재시작·시리얼 재시작·판매 금지로 전파하지 않는다.
- 앱/창/IPC/기존 필수 서비스 초기화를 먼저 완료하고 원격 모듈 시작은 비차단으로 요청한다. connect promise를 부팅 필수 체인에서 await하지 않는다. 초기 require/설정 파싱 오류도 잡을 수 있도록 지연 로딩한다.
- 재연결은 지수 backoff+jitter, 단일 연결 시도, 중복 타이머 차단, DNS/connect 타임아웃을 적용한다. 상태 큐·로그·재전송은 크기/횟수/보존기한을 제한한다.
- MQTT 재연결 시 최신 관측 상태/버전/세션 정보를 보고한다. 과거 상태 이벤트로 온라인 상태가 덮이지 않도록 한다. 연결됨과 장비 동작 가능은 분리한다.
- 종료 시 연결 정리는 제한 시간 내 best effort로 수행한다. 종료 지연이나 재연결 폭주가 앱 종료/기존 주문 처리를 가로막지 않게 한다.
- 별도 원격 설정·인증서 경로 사용. MQTT 구동을 위해 기존 user.machineToken이나 판매 로그인 정책을 변경하지 않는다. 인증서/개인키는 Git·ZIP·로그에 포함하지 않는다.

## 5. 네트워크 검증 및 인증

검증 후보는 다음 세 가지이며 **기본값·Fallback은 아직 확정하지 않는다.**

| 방식 | 인증/필수 조건 | 검증 |
| --- | --- | --- |
| MQTT TLS 8883 | 장비별 X.509 인증서/개인키, 서버 인증서 검증 | 기본 TLS/mTLS, 매장 방화벽 |
| MQTT TLS 443 | X.509, ALPN `x-amzn-mqtt-ca` | ALPN 협상·실제 매장 통과 여부 |
| MQTT WSS 443 | 별도 인증 설계 필요. X.509를 그대로 적용한다고 가정하지 않음 | 인증 부트스트랩·갱신·연결 유지 검토 후 선택 |

- 개발 PC → 휴대폰 핫스팟 → 실제 매장 순서. 443이라는 이유만으로 모든 방화벽에서 통과한다고 보장하지 않는다.
- 인증 실패·만료는 포트 문제로 오인해 반복 전환하지 않는다. 전환은 단일 연결로 수행하고 이전 연결/구독을 정리한다.
- 장비별 clientId·인증서·허용 topic을 묶고 자신의 명령만 구독/자신의 결과만 발행하게 한다. 매장 계정만으로 임의 장비 인증서를 발급하는 방식은 도입하지 않는다.
- 최초 장비 등록·인증서 발급/교체/폐기 절차는 별도 설계 검토 대상. 관리자 권한 체계는 재사용한다.

공식 확인: [AWS 연결/인증·ALPN](https://docs.aws.amazon.com/iot/latest/developerguide/protocols.html), [MQTT QoS·세션·만료](https://docs.aws.amazon.com/iot/latest/developerguide/mqtt.html).

## 6. 명령 규격과 실행 안전성

- 명령: version, requestId, deviceId, command, issuedAt, expiresAt, payload. deviceId와 매장 ID를 구분한다.
- 상태: PENDING / PUBLISHED / ACCEPTED / PROCESSING / SUCCESS / FAILED / EXPIRED / REJECTED / RESULT_UNKNOWN. MQTT publish 성공/PUBACK는 장비 실행 성공이 아니다.
- 서버는 요청·대상·관리자 권한·capability 검증 후 기록/발행. 응답에는 requestId, deviceId, 세션·이벤트 순서 정보, 결과 단계를 포함한다.
- 장비는 실행 전 만료·스키마·대상·허용 명령·중복·실행 가능 상태를 검증한다. 실패하면 Service를 호출하지 않는다. 장비 시계 불확실 시 위험 명령은 보수적으로 거부하며 시간 신뢰 기준은 PoC에서 검증한다.
- 제조/세척/잠금 해제에 retain 금지. MQTT 세션 재전송·만료 정책을 명시하고, 재연결 때 오래된 명령을 실행하지 않는다.
- requestId 실행 기록과 응답 outbox는 원격 전용 파일로 보존. 재부팅 직전/직후 실행 여부가 불분명한 명령은 RESULT_UNKNOWN으로 남기고 자동 재실행하지 않는다. PCB와 원자 트랜잭션이 없으므로 파일 기록만으로 정확히 한 번의 물리 동작을 보장한다고 주장하지 않는다.
- 유효기간은 실행 시작 허용시간이다. 제조 완료 대기시간과 구분한다. 응답 지연을 장비 동작 실패로 확정하거나 자동 재제조하지 않는다. 이미 시작한 제조를 MQTT timeout 때문에 강제 중단하지 않는다.
- 위험 명령은 직렬화하되 상태조회·수신 확인·결과 보고는 장시간 제조 응답 때문에 불필요하게 막지 않는다.
- 충돌 방지는 원격 명령끼리뿐 아니라 현장 주문·자동세척과도 맞아야 한다. 기존 상태 관측/입구를 재사용하고 상태 불명·바쁨일 때 원격 동작만 거부한다. 순간 체크만으로 경쟁 상태가 해결됐다고 보지 않는다.
- 모든 입구를 보호하려면 현장 입구의 최소 공통 가드가 필요할 수 있다. 이는 핵심 로직 변경으로 임의 적용하지 않고 **실제 제조·세척 연동 전 별도 검토/승인 게이트**로 둔다.

## 7. 실제 원격 기능 매핑과 반영 경계

| MQTT 명령 후보 | 실제 HTTP/기존 구현 | 적용 방침 |
| --- | --- | --- |
| GET_STATUS | /health, /status, /version, serialPolling 관측값 | 우선 도입. 원격 연결과 하드웨어 상태 분리 |
| REFRESH_ORDER | Connect.js /order-refresh, getMainWindow().reload() | 창/제조 상태 확인 후 최소 공통 함수 추출 검토 |
| ADMIN_ORDER | Connect.js /admin-order → startOrder | 결제·매출 저장이 붙은 /start-order와 구분. 폴링 처리 보존 |
| WASH | Connect.js /admin-use-wash → adminUseWash | 기존 요청 본문 data 구조 보존. 기존 자동세척 스케줄 변경 금지 |
| DRINK_ORDER / ICE_ORDER / CUP_ORDER | Admin.js → adminDrinkOrder/adminIceOrder/adminCupOrder(recipe) | recipe 검증·폴링 finally 복구 보존 |
| USE_PLASTIC_CUP / USE_PAPER_CUP | Cup.js → serialCommCom4.writeCommand | 직접 호출 부분의 얇은 어댑터 필요. 시리얼 명령 변경 금지 |
| EXTRACTOR_HOME / PREHEAT | extractorHome / coffeePreheating | 오류 삼킴·실제 완료 판정 검토 후 도입 |
| RESTART_APP / SHUTDOWN_APP / RESTART_PC | Connect.js의 Electron app/OS exec | 수신·의도 기록과 실제 종료/재연결 확인 분리. 응답 전 종료 문제 별도 검토 |
| UPDATE_APP | server.js /electon-update → updater | 접수와 업데이트 설치 완료는 별개. 기존 GitHub 업데이트 경로 재사용 |
| 로그 다운로드 | /logs, /logs/:filename | 대용량 파일은 MQTT 본문으로 전송하지 않음. 파일 업로드/제한 URL 방식은 별도 영향 검토. 대체 경로 확보 전 터널 제거 금지 |
| 원격 토큰 등록 | /machine-token-enrollment | 매출/마일리지 토큰 체계 유지. MQTT 전달로 바꿀 때 기존 검증·config 쓰기 재사용 검토 |
| 원격 화면 장바구니/결제 유도 | /order/add-item, /order/start-payment | 렌더러 IPC 호출. 결제 영향이 있어 초기 allowlist에서 제외, 별도 검토 |
| GET_USER/GET_MENU/GET_ORDERS/GET_SALES/SYNC_USER | 첨부 초안의 HTTP 경로 상당수는 현재 라우터에서 확인되지 않음 | 실제 preload/기존 AWS API 기능과 대조 후 필요 범위만 확정. 없어졌던 로그인/생성 API를 부활시키지 않음 |

MQTT Handler가 localhost HTTP를 다시 호출하는 구조를 최종안으로 채택하지 않는다. 기존 Service 또는 최소 추출한 공통 원격 함수를 호출한다. HTTP 경로는 유지하되, 같은 선후처리·결과 의미를 공유하도록 작은 단위로 검토한다.

## 8. 예정 파일과 영향도

아래는 설계상 예정 목록이며 이번 문서 작업에서 구현 파일을 만들거나 변경하지 않았다.

| 범위 | 신규/수정 후보 | 영향과 사전 검토 |
| --- | --- | --- |
| 독립 PoC | model-iot-poc/package.json, src/{client,simulator,protocol,journal,scenarios}, tests, 인증서 제외 설정 | 기존 머신 import 금지, 가상 동작만. 먼저 구현 가능 |
| 머신 MQTT | src/iot/{config,clientProcess,supervisor,dispatcher,validator,journal,outbox,status}.js | bounded IPC, SDK 초기화 실패 격리, 재연결/메모리·CPU 제한 |
| 기존 로직 어댑터 | src/services/remoteCommandService.js, src/iot/commandHandlers.js | 검증/폴링/호출 순서/오류 의미를 보존. 실제 Service 연결 전 검토 |
| 부팅·종료 | src/main.js | 최중요: 비차단 시작, 원격 실패와 핵심 초기화 분리, 기존 타이머/등록 분리 영향 검토 |
| HTTP 최소 추출 | Connect.js, Admin.js, Cup.js, server.js | 실제 매핑에 필요한 부분만. 로컬 경로·응답·제조 동작은 유지. 일괄 리팩토링 금지 |
| 배포 설정 | package.json, lockfile, electron-builder.config.js, .gitignore | SDK 의존성·child 실행/패키징·키 유출 방지. 앱 버전/발행/환경 분기 임의 변경 금지 |
| 개발 백엔드 | 별도 명령 발행/결과 처리·상태 수집 모듈, model_machine_controll의 경로 선택 | 기존 권한 재사용. 새 장비·명령 저장소는 업무 DB와 분리. IoT 장애 시 판매 API는 영향 없음 |
| 개발 관리자웹 | deviceManage.ts 및 직접 URL 의존 원격/로그 화면 | availableUrl 필수 조건을 transport별로 분기. 기존 API 필드/권한 호환 유지, 브루아 제외 |
| 최종 레거시 정리 | cloudflared.js, portForwarding.js, 설치 리소스/관련 Lambda | 초기 단계 수정/삭제 없음. 매장별 전환 검수·롤백 확인 뒤 별도 승인 |
| 현장 로직 | order.js, 결제 API, serialOrderManager.js, 시리얼 모듈, orderSalesSync.js | 원칙상 변경 제외. 충돌 가드/완료 판정 때문에 변경이 필요하면 별도 제안 후 승인 |

## 9. 단계별 구현·검증·승인 게이트

1. **독립 PoC 구현:** 로컬 가상 장비, 스키마/만료/멱등성/outbox 단위 테스트. 실제 장비/앱 실행 없음.
2. **회사 개발 IoT 구성:** 테스트 Thing/인증서/장비별 정책, 개발 API→발행→응답 Rule→DB. AWS 변경 대상·비용·인증서 보관 위치를 사전 확인.
3. **네트워크:** 8883와 443 ALPN, 필요 시 별도 인증 WSS. 핫스팟/매장 연결 결과로 기본/Fallback 결정.
4. **장애:** 인터넷 단절/회복, 인증서 오류, 잘못된 endpoint, 중복 clientId, DNS 실패, broker 연결 강제 종료, 지연/중복/역순 이벤트, 큐/로그 용량 제한 검증.
5. **머신 연동 사전 리뷰:** 부팅 경로·import 부작용·Service 어댑터·충돌 방지·성공 의미·종료 명령 검수. 영향 있는 변경은 여기서 사용자 확인 후 적용.
6. **조회/새로고침 연동:** MQTT 상태와 무관하게 앱 부팅/기존 화면 동작 검증. 실제 새로고침은 장비 확인 후 실행.
7. **실장비 제조·세척:** 별도 승인·시험 환경에서만. MQTT를 끊어도 기존 현장 결제/제조 정상인지 검증. 컵/PCB 120초 등 기존 제한 유지.
8. **병행 운영:** 장비별 remoteTransport=legacy/mqtt 지정, 명령은 한 경로로만 발행. 양방향 동시 방송 금지. HTTP 타임아웃 시 MQTT로 자동 재전송 금지. legacy에 공통 requestId가 없을 수 있어 장비별 경로 선택이 우선.
9. **터널 제거:** 로그 다운로드·토큰 등록 등 잔존 의존을 포함한 기능 검수, 장애 복구·롤백 검증 후 순차 제거. 운영 일괄 DNS 변경/회사 계정 이전은 별도 프로젝트 승인으로 진행.

### 필수 검수 시나리오

- MQTT 비활성/설정 누락/인증서 만료/8883·443 모두 차단/IoT endpoint만 차단/연결 프로세스 강제 종료 → 앱 부팅·현장 판매 정상.
- 전체 인터넷 단절 → 신규 오프라인 판매 미구현 유지, 이미 결제된 건의 상태·매출 보존 확인.
- 결제 직후 IoT만 단절 → 기존 제조 완료와 매출 저장/재전송에 MQTT 의존 없음.
- 제조 중 WASH/재시작/업데이트 → 충돌하는 원격 동작 거부, 현장 작업 우선. 결과 모호 시 자동 재제조 없음.
- 같은 requestId 중복/재부팅/만료 후 재접속 → 중복·오래된 동작 실행 없음, 모호한 실행은 결과 미확인 보존.
- 장시간 제조 응답 지연 → 수신 확인/조회 가능, 원격 완료를 health나 finally completed로 오판하지 않음.
- 재연결 폭주/로그 디스크 오류/원격 outbox 가득 참 → 원격 기능만 제한, 결제·제조·기존 매출 큐를 손상하지 않음.
- 기존 HTTP와 MQTT 각각 동일 입력 → 동일 Service·선후처리, 중복 방송 없음.

## 10. 이번 반영 결과

- [x] 추가 요구사항을 상위 설계 원칙으로 반영
- [x] 운영 최신 회사 개발 소스의 부팅·HTTP·Service·로컬 판매 의존 분석
- [x] 변경 후보와 기존 운영 기능 영향/검토 게이트 분리
- [x] 포트·핫스팟·매장 네트워크·단절·판매 독립성 검수 순서 반영
- [ ] 독립 PoC 구현
- 진행 기록 (2026-11-27): 별도 `../model-iot-poc`에 AWS 없는 로컬 가상 장비·브라우저/CLI·기록 보존 구현. 중복/만료/재시작 등 단위 테스트 9개 및 HTTP 접수/중복 차단/결과 조회 스모크 통과. MQTT 어댑터·응답 outbox·실제 재연결 검증은 아직 미구현이며 이 단계의 완료로 간주하지 않음. 접근 방법은 `../model-iot-poc/README.md` 참고.
- [ ] IoT 개발 리소스 구축/인증서 및 비용 설계 확인
- [ ] 실제 머신 연동 설계 승인 및 구현
- [ ] 개발 실장비 검수/병행 운영
- [ ] 운영 전환 및 터널 제거 별도 승인

이번 변경은 이 문서와 기준 문서 링크뿐이다. 머신·관리자웹·Lambda 런타임 코드, DB, AWS IoT 리소스는 변경하지 않았다.
