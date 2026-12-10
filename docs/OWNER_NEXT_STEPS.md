# Optional Owner Next Steps / 선택적 후속 설정 체크리스트

This document lists optional post-release steps if you later decide to connect a custom domain, enable mobile spend notifications, or publish the package to npm. AliasLedger works locally out of the box without any of these steps.

이 문서는 추후 커스텀 도메인 연동, 모바일 승인 알림, 또는 npm 배포를 원할 때 진행할 수 있는 선택적 체크리스트입니다. 아래 항목 없이도 로컬 환경에서 모든 기능을 바로 사용할 수 있습니다.

## 1. Custom catch-all domain with Cloudflare Email Routing (Optional)

**English**
- Add your domain to Cloudflare DNS and enable **Email Routing**.
- Verify your destination inbox address in Cloudflare Email Routing.
- Copy `templates/cloudflare-worker/wrangler.toml.example` to `wrangler.toml` and set `FORWARD_TO`.
- Optionally expose `aliasledger ui` via a private Cloudflare Tunnel, set `ALIASLEDGER_INGEST_URL`, and configure `ALIASLEDGER_INGEST_TOKEN` via `wrangler secret put`.
- Deploy with `npm run deploy` inside `templates/cloudflare-worker/` and assign the worker to the catch-all rule.
- Switch local mode with `aliasledger init --domain yourdomain.com --mode domain`.

**한국어**
- Cloudflare DNS에 도메인을 연결하고 **Email Routing**을 활성화합니다.
- 수신받을 본인 이메일 주소를 Cloudflare Email Routing에서 인증합니다.
- `templates/cloudflare-worker/wrangler.toml.example`을 `wrangler.toml`로 복사하고 `FORWARD_TO`를 입력합니다.
- 자동 수집까지 원할 경우 Cloudflare Tunnel로 `aliasledger ui`의 `/api/ingest`를 안전하게 연결하고, `ALIASLEDGER_INGEST_URL` 및 `wrangler secret put ALIASLEDGER_INGEST_TOKEN`을 설정합니다.
- `templates/cloudflare-worker/`에서 `npm run deploy`를 실행한 뒤 Catch-all 규칙에 해당 Worker를 지정합니다.
- 로컬에서 `aliasledger init --domain yourdomain.com --mode domain`을 실행합니다.

## 2. Telegram or Slack spend approval alerts (Optional)

**English**
- Create a Telegram bot via `@BotFather` and note the bot token and your chat ID (or create a Slack incoming webhook).
- Configure locally:
  ```bash
  aliasledger init --telegram-bot-token "<token>" --telegram-chat-id "<chat-id>"
  ```
- Test by requesting a spend approval above your auto-approve threshold.

**한국어**
- `@BotFather`로 텔레그램 봇을 생성해 토큰과 채팅 ID를 확보합니다 (또는 Slack Incoming Webhook 생성).
- 로컬에서 알림 설정을 등록합니다:
  ```bash
  aliasledger init --telegram-bot-token "<token>" --telegram-chat-id "<chat-id>"
  ```
- 자동 승인 기준 금액을 초과하는 결제 승인을 요청해 알림 수신을 확인합니다.

## 3. Publish to npm (Optional)

**English**
- Verify clean build and tests locally:
  ```bash
  npm run typecheck
  npm run build
  npm test
  ```
- Inspect tarball contents before publishing:
  ```bash
  npm pack --dry-run
  ```
- Log in with `npm login` and run `npm publish --access public`.

**한국어**
- 로컬에서 타입 검사, 빌드, 테스트가 모두 통과하는지 확인합니다.
- `npm pack --dry-run`으로 배포에 포함되는 파일 목록(`dist/`, `templates/`, `LICENSE`, `README.md`)을 점검합니다.
- `npm login` 후 `npm publish --access public`으로 배포합니다.
