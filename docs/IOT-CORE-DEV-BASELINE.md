# IoT Core 개발 기준 소스

최신 범위·독립성 요구·소스 분석·구현 순서는 [IoT Core 전환 계획](IOT-CORE-TRANSITION-PLAN.md)을 따른다. 전면 리팩토링이 아니라 원격 통신 계층 교체이며 MQTT 장애는 현장 판매 조건에 포함하지 않는다.

현재 구현 진행과 완성품 설계·통합 검수표는 [프로젝트 종합 문서](../../model-iot-poc/docs/PROJECT-PLAN-AND-CHECKLIST.md)에서 관리한다.

- 준비일: 2026-11-27
- 경로: `C:/Users/perop/WebstormProjects/model`
- 현재 기준 브랜치: `master` (운영 최신으로 fast-forward 완료). `feature/iot-core-dev-20261127`도 동일 기준을 가리킴.
- 운영 최신 기준: 개인 저장소 `mwKim197/model` origin/master `4668f94`, 버전 2.2.4.
- 회사 원격 저장소: `narrowwayco/model`. 원격 master는 이번 준비 과정에서 변경하지 않음.
- 이전 회사 로컬 미커밋 작업은 운영 최신에 반영됐음을 대조한 뒤 stash 목록에서 제거. 복구용 Git bundle: `C:/Users/perop/WebstormProjects/deployment-backups/company-model-stash-before-cleanup-20261127.bundle`.
- 별도의 2026-10-26 stash는 다른 로그인 변경도 포함하므로 이번 중복 정리에서는 보존.
- `.env.development.local`은 개발 환경 식별값만 설정하며 Git에서 제외. AWS API 키는 추가하지 않음.
- `npm run start:dev` / `npm run build:dev` 사용. 개발 API는 `https://w3e145ynx4.execute-api.ap-northeast-2.amazonaws.com`.
- 운영 소스의 생산 환경 분기는 유지. `start:prod` 및 `build:prod`는 이번 개발 준비에서 사용하지 않음.
- 이 단계에서는 IoT Core 코드 추가, 인증서 발급, AWS 배포, 터널/DNS 변경, 실제 머신 실행을 수행하지 않음.
- 주의: 현행 앱 실행은 config/장비 포트/터널 등 외부 부작용이 있을 수 있음. IoT PoC는 별도 가상 장비부터 구성하고 실제 머신 연결 전 실행 환경을 격리할 것.
