# instant-quiz-mcp

학습 이미지를 Gemini로 읽어 Markdown 요약을 만들고, 요약에서 출제용 논리 조각을 추출한 뒤, 실행 시점마다 새 조합으로 객관식·OX·주관식 문제를 생성하는 Node.js MCP 서버야.

## 구성

- `summarize_study_image`: 이미지 → 근거 중심 학습 요약
- `extract_logic_structure`: 요약 → `cause_effect`, `comparison`, `classification`, `sequence`, `exception` 논리 조각
- `generate_instant_quiz`: 논리 조각 → 즉석 퀴즈
- `create_quiz_from_image`: 위 세 단계를 순서대로 실행

문제 생성은 저장된 문제 풀에서 꺼내는 방식이 아니야. 요청마다 새 seed와 논리 조각·질문 각도·문제 유형 조합을 만들고 Gemini가 문항을 작성해. 세션별 최근 조합 이력은 서버 프로세스 메모리에만 보관돼. 서버를 재시작하면 이 이력은 초기화돼.

## 요구 환경

- Node.js 20 이상
- Gemini API 키
- MCP 클라이언트 (예: Claude Desktop, Claude Code 등)

## GitHub Codespaces에서 스마트폰으로 실행

1. GitHub에서 별도 저장소 `instant-quiz-mcp`를 만든다. 기존 게임 저장소나 `Axiom-engine`을 대상으로 하지 않는다.
2. 이 프로젝트 파일을 새 저장소에 올린다.
3. 저장소의 **Code → Codespaces → Create codespace on main**을 누른다. `.devcontainer/devcontainer.json`이 Node.js 22 환경과 `npm install`을 자동 준비한다.
4. Codespaces 터미널에서 아래 명령으로 키를 등록하고 테스트한다.

```bash
cp .env.example .env
nano .env
npm test
npm start
```

## 설치 및 실행

```bash
npm install
cp .env.example .env
```

`.env` 파일의 `GEMINI_API_KEY`에 본인의 Gemini API 키를 입력해.

```bash
npm test
npm run check
npm start
```

MCP 서버는 stdio로 통신하므로 터미널에서 실행한 뒤 임의의 내용을 stdout에 출력하지 않아. 시작 및 오류 로그는 stderr로 출력해.

## MCP 클라이언트 연결 예시

Claude Desktop 등의 MCP 설정 파일에 아래 형태로 등록해. `cwd`는 이 프로젝트의 절대 경로로 바꿔야 해.

```json
{
  "mcpServers": {
    "instant-quiz": {
      "command": "node",
      "args": ["/absolute/path/to/instant-quiz-mcp/index.js"],
      "cwd": "/absolute/path/to/instant-quiz-mcp",
      "env": {
        "GEMINI_API_KEY": "YOUR_GEMINI_API_KEY",
        "GEMINI_MODEL": "gemini-2.5-flash"
      }
    }
  }
}
```

환경변수를 MCP 클라이언트에서 전달하지 않는 경우, 프로젝트 루트의 `.env` 파일을 사용할 수 있어.

## 도구 입력 예시

### `summarize_study_image`

```json
{
  "imageBase64": "<base64 image data>",
  "mimeType": "image/jpeg",
  "subjectHint": "생물학"
}
```

### `extract_logic_structure`

```json
{
  "studySummary": "## 세포 호흡\n포도당은 산소가 있을 때 ..."
}
```

### `generate_instant_quiz`

```json
{
  "logicFragments": [
    {
      "id": "L1",
      "type": "cause_effect",
      "summary": "산소가 충분하면 포도당의 완전 분해가 진행된다.",
      "trap_hint": "산소와 이산화탄소의 역할을 혼동하지 않도록 한다."
    }
  ],
  "questionCount": 5,
  "allowedTypes": ["mcq", "ox", "short_answer"],
  "sessionId": "biology-session-1"
}
```

### `create_quiz_from_image`

이미지 입력에 `questionCount`, `allowedTypes`, `sessionId`를 추가하면 돼. 기본 문항 수는 5개고, 기본 허용 유형은 세 종류 전체야.

## 출력 규칙

- 객관식: `options`에 서로 다른 보기 4개, `answer`는 그중 하나와 정확히 일치
- OX: `options`는 빈 배열, `answer`는 `O` 또는 `X`
- 주관식: `options`는 빈 배열, `keywords`는 필수 채점 키워드 배열
- 모든 문항에 `number`, `type`, `angle`, `logic_id`, `question`, `answer`, `explanation` 포함
- 전체 결과에 `seed_id` 포함

## 중복 회피와 한계

중복 회피 키는 `logicFragment.id + angle + type`이고, `sessionId` 단위로 최근 60개 조합을 보관해. 가능한 새 조합을 먼저 선택하고, 조합 공간을 모두 사용한 경우에만 기존 조합을 재사용해. 이 기록은 메모리 기반이라 서버 재시작·다중 인스턴스 간에는 공유되지 않아.

Gemini 모델 출력은 확률적이므로 완전히 동일한 문항이 절대 나오지 않는다고 보장할 수는 없어. 이 구현은 조합 중복을 우선 회피하고, 결과 구조와 객관식 보기·정답 형식을 검증해.

## 보안

- `.env`와 `node_modules`는 Git에서 제외돼.
- API 키를 소스 코드나 GitHub 저장소에 직접 넣지 마.
- 학습 이미지와 요약 내용은 Gemini API로 전송돼. 민감한 자료를 넣기 전에 데이터 처리 정책을 확인해.
- stdio 프로토콜 보호를 위해 서버 로그는 `console.error()`만 사용해.
