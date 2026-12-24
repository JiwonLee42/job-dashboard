# 💧 커리어보드

공고를 붙여넣으면 마감과 서류, 결과까지 한곳에서 관리하는 취업 준비 앱입니다.

<p align="center"><img src="docs/images/v4/00_cover.png" alt="커리어보드" width="100%"></p>

## 📚 목차

1. [프로젝트 소개](#-프로젝트-소개)
2. [주요 화면](#-주요-화면)
3. [시작하기](#-시작하기)
4. [AI 연결](#-ai-연결)
5. [기술 스택](#-기술-스택)
6. [구조](#-구조)
7. [개인정보](#-개인정보)

## ✨ 프로젝트 소개

지원하는 곳이 늘면 마감, 낸 파일, 결과가 여기저기 흩어집니다. 커리어보드는 그걸 한 화면에 모읍니다.

- **공고 넣기**: 링크나 본문을 붙여넣으면 회사, 직무, 마감일을 채워 등록
- **마감 관리**: 주 단위 일정과 마감 알림
- **서류 버전**: 저장과 되돌리기, 어느 파일이 서류를 통과했는지 확인
- **결과 기록**: 서류, 코딩테스트, 면접, 최종합격까지
- **자소서**: 내가 쓴 문단을 골라 순서를 정하고, 원하면 AI가 이어 주기

## 🖥 주요 화면

<h3 align="center">현황</h3>
<p align="center"><img src="docs/images/v4/01_overview.png" alt="현황" width="85%"></p>

<h3 align="center">공고</h3>
<p align="center"><img src="docs/images/v4/02_postings.png" alt="공고" width="85%"></p>

<h3 align="center">공고 상세</h3>
<p align="center"><img src="docs/images/v4/03_detail.png" alt="공고 상세" width="85%"></p>

<h3 align="center">서류</h3>
<p align="center"><img src="docs/images/v4/04_documents.png" alt="서류" width="85%"></p>

<h3 align="center">리포트</h3>
<p align="center"><img src="docs/images/v4/05_report.png" alt="리포트" width="85%"></p>

## 🚀 시작하기

### 받아서 바로 쓰기

- [macOS (Apple Silicon)](https://github.com/JiwonLee42/job-dashboard/releases/latest/download/job-dashboard-mac.zip)
- [Windows](https://github.com/JiwonLee42/job-dashboard/releases/latest/download/job-dashboard-windows.zip)

서명하지 않은 앱이라 처음 열 때 맥은 `시스템 설정 > 개인정보 보호 및 보안`에서 `그래도 열기`, 윈도우는 `추가 정보 > 실행`을 눌러야 합니다.

### macOS 앱

```bash
python3 -m venv .venv && .venv/bin/pip install pywebview pyinstaller
./build_app.sh        # dist/job-dashboard.app
```

처음 열면 `문서/커리어보드` 폴더를 새로 만들거나 기존 폴더를 고릅니다. 설정과 기록은 `~/Library/Application Support/job-dashboard/`에 저장됩니다. 

### Windows 앱

윈도우 PC에서 빌드합니다. 화면 표시에 WebView2가 필요합니다(Windows 11에는 기본 설치).

```bash
pip install pywebview pyinstaller pillow
pyinstaller --noconfirm --windowed --name job-dashboard --icon assets/icon.png --add-data "static:static" app.py
```

설정과 기록은 `%APPDATA%\\job-dashboard\\`에 저장됩니다.

### 데모로 먼저 보기

지어낸 회사 데이터로 열어 볼 수 있습니다.

```bash
python3 demo/make_demo.py
python3 serve.py --port 4192 --md demo/vault/취준/00_마스터_현황/대시보드.md --root demo/vault/취준 --data-dir demo/.data
```

<http://127.0.0.1:4192>

## 🤖 AI 연결

설정에서 고릅니다.

| 방식 | 하는 일 |
|---|---|
| Claude Code | 직무분석과 지원전략 문서까지 작성. 문서 폴더에 `job-application-intake` 스킬이 필요 |
| Codex | 공고에서 회사, 직무, 마감일 추출과 자소서 문단 잇기 |
| API | OpenAI, Anthropic, Gemini, DeepSeek, Ollama 등. 키는 내 컴퓨터에만 저장 |
| 기본 제공 | AI 연결 없이 하루 3번 무료 분석. 공고 내용만 분석 서버로 전송 |
| AI 없이 | 공고 페이지의 구조화 데이터와 날짜 패턴으로 추출 |

에이전트가 같은 데이터를 읽고 쓰는 MCP 서버(`mcp_server.py`)도 있습니다. 등록 명령은 설정 화면에 나옵니다.

## 🛠 기술 스택

| 구분 | 기술 |
|---|---|
| 서버 | Python 3 표준 라이브러리 |
| 화면 | HTML, CSS, 바닐라 JavaScript |
| 데스크톱 | pywebview, PyInstaller (macOS, Windows) |
| 저장 | 마크다운 표, JSON (데이터베이스 없음) |
| 연동 | Claude Code, Codex, MCP |

## 🧩 구조

```mermaid
flowchart LR
  A[데스크톱 창<br>pywebview] --> B[로컬 서버<br>127.0.0.1]
  B --> C[(문서 폴더<br>표와 서류)]
  B --> D[(앱 데이터<br>설정, 버전, 백업)]
  B --> E[AI<br>Claude Code, Codex, API]
  F[MCP 서버] --> C
  F --> D
```

```
job-dashboard/
├── app.py            # 데스크톱 앱 시작
├── serve.py          # 로컬 서버와 API
├── parse.py          # 문서 읽기
├── edit.py           # 상태 변경, 백업, 되돌리기
├── versions.py       # 서류 버전
├── intake.py         # 공고 넣기(AI)
├── mcp_server.py     # 에이전트 연동
├── static/           # 화면
└── demo/             # 데모 데이터
```

## 🔒 개인정보

- 모든 데이터는 내 컴퓨터의 파일
- 서버는 `127.0.0.1`에서만 접속 허용
- 밖으로 나가는 것은 공고 주소 읽기, 새 버전 확인, 내가 고른 AI 호출, 기본 제공 무료 분석의 공고 내용
- 자세한 내용은 [개인정보 처리방침](https://job-dashboard-landing.vercel.app/privacy.html)
