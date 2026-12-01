# 터널 기반 IoT 자동 등록 개발 구현과 이 PC 검증

2026-12-01. 회사 개발 AWS 103930328445 및 개발 테스트 계정 model0002에 한정한다. 운영 AWS·운영 매장·머신 버전은 변경하지 않았다.

## 자동 등록 흐름

### 현재 인증 경로 우선순위

1. 유효한 활성 인증서·개인키가 config 계정과 일치하고 후보·폐기 대기가 없으면 로컬 파일을 재사용하여 MQTT에 직접 연결한다. 터널 등록 허가·로그인 API·새 키 생성 없이 진행한다.
2. 로그인 성공 후 저장된 machineToken이 있고 신규 등록·후보 검증이 필요하면 해당 토큰으로 등록·lifecycle API를 직접 호출한다. 로그인 완료 IPC는 계정 또는 토큰이 변경됐을 때 원격 등록 제어기를 갱신한다. 일반 정보 저장만으로 재접속하지 않는다.
3. 인증서와 machineToken이 모두 없는 기존 매장은 아래 터널 bootstrap 흐름을 사용한다. 기존 인증서 재사용 경로는 더 이상 터널 bootstrap을 요구하지 않는다.

로그인 토큰은 실제 서버에서 검증한다. 로컬에 토큰 문자열이 있다는 사실만으로 발급하지 않는다. 후보 인증서 검증·이전 인증서 정리가 남은 상태에서는 인증이 가능한 경로로 후속 처리를 완료한다.

1. 개발 머신이 자신의 config 계정으로 설치 ID와 CSR을 준비한다. 개인키는 머신에서 생성하고 외부로 전송하지 않는다.
2. 머신은 계정·설치 ID·CSR 해시·임의 nonce만 개발 등록 API의 bootstrap 기능에 제출한다. 계정 비밀번호와 machineToken은 요구하지 않는다.
3. 서버는 전환 허용 목록을 검사하고 계정별 설치 ID를 고정한다. 요청자가 지정한 URL이 아니라 `https://계정.nw-api.org/iot/enrollment-challenge`로만 5분짜리 등록 허가를 전달한다. 리다이렉트는 금지한다. 등록 요청을 보낸 쪽에 허가 토큰을 반환하지 않는다.
4. 머신은 현재 진행 중인 요청의 계정·설치 ID·CSR 해시·nonce가 모두 일치할 때만 허가를 수락한다.
5. 서버는 허가를 전달 완료로 기록한다. 인증서 발급 시 허가 ID·설치 ID·CSR 해시를 다시 확인하고 REDEEMED로 표시한다. 같은 CSR의 네트워크 재시도는 허용하되 다른 CSR이나 설치로 재사용하지 못한다.
6. 머신은 받은 인증서를 키와 대조하여 후보로 저장한다. 자기 Topic 구독과 상태 발행 PUBACK까지 확인한 뒤 활성 등록과 계정 매핑을 갱신한다. 이전 인증서가 같은 설치에 남아 있으면 검증 완료 후 기존 폐기 절차로 정리한다.
7. 등록 실패는 백그라운드 재시도 대상으로 남긴다. 현장 판매나 기존 터널을 차단하지 않는다. 유효한 기존 인증서는 재사용한다.

최초 검증은 model0002 허용 목록으로 진행했다. 이후 같은 날 사용자 요청으로 회사 개발 DB의 `model_user`에 실제 존재하는 모든 계정을 대상으로 확대했다. 현재 개발 Lambda의 `BOOTSTRAP_APPROVAL_MODE=registered-dev-accounts`가 적용되며 미등록 계정은 거부한다. test_user1처럼 밑줄이 있는 계정도 허용한다. 요청 계정·설치·CSR·nonce에 일치하는 터널 challenge와 기존 승인 설치 확인은 그대로 유지한다. PC 교체로 설치 ID가 달라지면 관리자가 승인 연결을 변경하는 절차가 필요하다.

개발 머신 `.env.development.local`에는 `MODEL_IOT_ENABLED=true`를 설정했다. 다음 개발 빌드에 포함된다. production 환경에서는 MQTT 개발 모듈이 비활성화되며 운영 설정은 변경하지 않았다. 개발·운영이 같은 Cloudflare 계정과 도메인을 사용하므로, 실제 운영 중인 계정과 같은 ID를 다른 테스트 PC에서 동시에 실행하지 않는다. 개발 DB 사용만으로 동일 도메인 충돌이 없어지는 것은 아니다.

## 구현 위치

- 머신 `src/iot/automaticEnrollment.js`, `controller.js`, `credentialStore.mjs`, `enrollmentManager.mjs`: PoC에서 검증한 키 저장과 활성·폐기 절차를 개발 머신으로 옮겼다.
- 머신 `server.js`: 기존 경로를 유지하고 등록 challenge 경로만 추가했다.
- 머신 `main.js`: 개발 IoT 선택 설정이 켜졌을 때 자동 등록과 MQTT를 백그라운드 시작한다.
- 개발 등록 Lambda `model_iot_provision_dev`: bootstrap 기능과 CSR에 묶인 등록 허가 검증 추가.
- 개발 lifecycle Lambda `model_iot_lifecycle_dev`: 설치에 묶인 bootstrap 허가와 키 소유 증명으로 활성·폐기 처리.
- 개발 배포 백업: `deployment-backups/iot-bootstrap-dev-20261201-114210`. 함수 환경의 기존 값은 보존하고 등록 허용 계정 설정만 추가했다.

## 이 PC에서 확인한 결과

실제 머신의 main.js는 시리얼·결제 모듈을 초기화하므로, `scripts/iot-desktop-check.cjs`를 사용해 동일 IoT 제어 모듈과 공통 원격 함수를 실제 Electron 창에 연결했다. 가상 제조가 아니라 실제 창 새로고침이지만 전체 머신 통합 검수는 아니다.

- 테스트 계정: model0002. 기존 model0000·model0001 가상장비 키는 복사하거나 변경하지 않았다.
- 테스트 config 및 키 저장: `%APPDATA%/model-iot-machine-dev-check/`. 일반 머신 `%APPDATA%/model/config.json`과 분리했다.
- 테스트 실행으로 model0002 개발용 Cloudflare 원격 터널과 DNS가 생성됐다. 테스트 창을 닫으면 이 테스트가 시작한 커넥터만 종료하고 Cloudflare 리소스는 남긴다.
- 2026-12-01 11:44 KST: 터널 challenge 자동 수신 → 신규 키·인증서 저장 → MQTT CONNECTED → 인증서 ACTIVE·DB 계정 연결 완료.
- 장비 ID: poc-2e22c0cf628d67bdeeb4cb4014f7ec0f.
- 상태 조회 requestId: 2fee3332-d715-4bcd-828a-ad6467ee49ae. 앱 버전 2.2.4와 uptime 응답 확인.
- 새로고침 requestId: 393f9107-3a50-4e1a-81a6-41f0f9126ad1. 실제 Electron 페이지 로딩 횟수 1→2, 동일 ID 재전송 후 2 유지.
- 응답 simulated=false. 검증 호출은 회사 개발 IAM 서명 경로이며 관리자웹 사용자 로그인 테스트와 구분한다.
- 자동 테스트 최종 결과: 머신 공통 제어·challenge 테스트 9개, PoC·서버 테스트 61개 통과.
- 테스트 앱을 정상 종료한 후에도 인증서 ba3234b9ef6473d166eda506b0cf4f34bcb47d0ba3841608272ba616036fe261과 개인키 파일은 보존되며 AWS 인증서 ACTIVE 상태를 확인했다. 재실행 연결 검수는 아래 항목과 구분한다.

## 이어서 확인할 것

- [x] 개발 빌드 실행 파일로 터널 시작 없이 기존 인증서·개인키 재사용과 MQTT 연결을 확인했다.
- [ ] 개발 관리자웹에서 model0002를 선택하고 새로고침 버튼 검증.
- [ ] 실장비에서 전체 머신 부팅·결제·제조와 MQTT 장애 독립성 검수.
- [x] 개발 DB에 존재하는 전체 계정으로 자동 등록 범위 확대. 신규 계정도 별도 허용 목록 수정 없이 대상이 된다.
- [ ] 관리자 승인 UI와 온라인 상태 표시 보완.
- [ ] 2.2.5 버전 기반 machineToken 제한 충돌 정리. 현재 버전·기존 매출·마일리지 코드는 그대로다.
- [ ] 안정성 검수 후 운영 배포 별도 승인. 현재 운영 자동 전환과 터널 제거는 하지 않는다.

## 개발 빌드 검증 기록

- 개발 NSIS 설치본: `dist/model-dev-setup-2.2.4.exe`. 버전은 기존 2.2.4를 유지한 개발 테스트 빌드이며 2.2.5 운영 릴리스가 아니다. GitHub 업로드 없이 `--publish never`로 생성했다.
- 설치 마법사로 본 프로그램을 덮어쓰지 않고 빌드 산출물 `dist/win-unpacked/model.exe --iot-desktop-check --iot-no-tunnel`을 실행했다. 개발 환경에서만 허용되는 조기 진입 경로로, main.js의 장비·결제 초기화보다 먼저 분기한다.
- 실제 Electron 창과 공통 IoT 모듈을 사용하되 테스트 config·키는 별도 폴더에 유지한다. full-machine 설치·결제·제조 검수가 완료된 것은 아니다.
- `tunnelStarted=false`, `route=EXISTING_CERTIFICATE`, `MQTT CONNECTED` 확인. 인증서 ba3234b9ef6473d166eda506b0cf4f34bcb47d0ba3841608272ba616036fe261과 등록 ID 83b19cbc-b4b5-4dbc-b7f5-d85665141bf4를 재사용했다.
- MQTT 상태 조회 6150dc39-bce7-415c-bf39-fcfbaca74812, 새로고침 af9e4403-27d5-4a96-9654-04b61677a8fc 성공. 페이지 로딩 1→2, 동일 요청 재전송 후 2 유지. 테스트 중 연결 대기 후 재연결 정상 상태도 다시 조회했다.
- 머신 자동 테스트 12개 통과: 유효 인증서 재사용 시 네트워크 인증 요청 없음, 로그인 토큰 경로에서 bootstrap 호출 없음, legacy 경로의 bootstrap 우선 호출 포함.
- 이후 독립 Electron 로그인 폼에서 사용자가 실제 개발 계정으로 로그인했다. model0000 로그인 시 터널 미시작 상태에서 MACHINE_TOKEN 경로, 새 인증서 ACTIVE, MQTT CONNECTED 및 DB 계정 활성 연결을 확인했다. 이전 model0002 인증서는 REVOKED, 해당 로컬 키 폴더 삭제를 확인했다. 사용자가 계정 전환을 추가 확인했으며 이후 조회에서 model0002의 MACHINE_TOKEN·ACTIVE·CONNECTED와 폐기 대기 0건을 확인했다.

### 개발 테스트 GUI 출력 오류 수정과 반복 검증

독립 테스트 창에 개발 머신 로그인 폼을 추가했다. `--iot-no-tunnel` 실행 상태에서 실제 개발 로그인 API를 호출하고, 성공한 계정 정보와 machineToken만 별도 config에 저장한다. 비밀번호 및 서버 응답의 password/passwordHash는 저장하지 않으며 토큰을 브라우저 응답에 포함하지 않는다. 실패한 로그인은 기존 config·연결을 바꾸지 않는다. 로그인 변경은 공통 controller.accountChanged로 처리한다. localhost Host·동일 Origin 확인, 입력 크기 제한과 로그인 재시도 제한을 적용했다.

로그인 폼은 독립 Electron에서 사용자 입력으로 검증했다. 비밀번호를 임의 추출하거나 자동 대입하지 않았다. 머신 자동 테스트는 로그인 검증 포함 16개 통과했다. 2026-12-01 12:25 KST, 일반 머신용 개발 NSIS 설치본을 최신 로그인·계정 전환 변경까지 포함해 재빌드 완료했다. 주요 구현 파일 7개의 원본·패키지 해시 일치 및 패키지 안의 테스트 16개 통과를 확인했다. 개발 빌드의 일반 실행은 `%APPDATA%/model/config.json` 및 `model/iot`를 사용하고, `--iot-desktop-check`를 명시한 독립 테스트만 별도 테스트 폴더를 사용한다. 실제 머신 설치 전에 독립 테스트 창을 닫아 3142 포트를 해제한다. 테스트 config나 키를 실제 머신 폴더로 복사하지 않는다. 설치 마법사는 자동 실행하지 않았고 운영·GitHub 업로드는 하지 않았다.

개발 실행 파일을 터미널 도구에서 시작하면 창이 터미널 출력 통로보다 오래 살아남는다. 테스트 스크립트의 did-finish-load에서 console.log를 쓰면서 EPIPE 예외가 발생했고, Electron 오류 팝업이 떠 있는 동안 로컬 상태 조회도 시간 초과됐다. 포트 충돌이 아니라 테스트 진단 출력 오류였다.

`scripts/iot-desktop-check.cjs`의 console 출력을 모두 `%APPDATA%/model-iot-machine-dev-check/desktop-check.log` 파일 기록으로 교체했다. 파일 기록 실패도 원격 처리를 중단시키지 않도록 처리했다. 개발 실행 파일과 설치본을 다시 빌드했다.

2026-12-01 12:13 KST, 수정된 빌드 실행 파일로 3회 연속 실제 MQTT 상태 조회·창 새로고침·동일 ID 재전송 검증을 통과했다. 매 회차 종료 시 MQTT CONNECTED, 터널 미시작을 확인했다. 로딩 횟수는 1→2→3→4이며 동일 요청 재전송으로 늘어나지 않았다. 첫 새로고침 aa00bc46-8318-4a09-89dc-af6064279367, 마지막 새로고침 87413ce6-48af-4e61-8971-7767b4140943. 오류 팝업과 5초 로컬 조회 시간 초과는 재현되지 않았다. 머신 자동 테스트는 GUI 출력 회귀 검사 포함 13개 통과했다.
