# 선발누구

KBO 10개 구단의 앞으로 선발투수를 확률로 예측하는 웹앱입니다.

**https://smmartworld.github.io/kbostarter/**

## 어떻게 돌아가나

1. GitHub Actions `데이터 갱신`이 매일 오전 9시부터 새벽 1시까지 매시간 KBO 홈페이지에서 일정, 예고 선발, 투구 기록, 1군 등록 명단을 받아 `data/`에 저장합니다.
2. `tools/build.mjs`가 화면용 파일(`web/data/`)을 만들고, `tools/publish.sh`가 `web/` 폴더를 `gh-pages` 브랜치로 올립니다.
3. GitHub Pages가 그 브랜치를 서비스합니다. 서버도, 비밀번호도, 깨워둘 필요도 없습니다.

| 폴더 | 내용 |
|---|---|
| `web/` | 화면. `engine.js`가 예측 엔진, `model.json`이 학습된 가중치 |
| `collector/` | KBO 데이터 수집 (Python) |
| `tools/` | 화면용 데이터 만들기, 학습, 적중률 평가 (Node) |
| `data/` | 원본 데이터. CSV는 엑셀로 바로 열립니다 |

## 코드 고치기

`main`에 push하면 몇 분 안에 사이트에 반영됩니다. 데이터 갱신은 자동이라 손댈 일이 없습니다. 로컬에서 고치기 전에는 `git pull`부터 하세요. 봇이 데이터를 계속 커밋합니다.

## 선발 변동 직접 등록하기

말소나 부상처럼 KBO 데이터에 아직 없는 소식은 Actions의 [선발 변동 등록](../../actions/workflows/change.yml)에서 **Run workflow**를 눌러 입력합니다. 저장소 주인만 할 수 있고 모든 방문자에게 적용됩니다.

## 새 시즌이 끝나면

```
node tools/evaluate.mjs 2027   # 적중률 확인
node tools/train.mjs 2027      # 새 시즌으로 다시 학습
```

시즌 전환은 자동입니다. 11월부터는 다음 시즌 일정도 함께 받아옵니다.

## 로컬에서 보기

```
cd web
python -m http.server 8000
```

예전 Streamlit 앱은 `backup/streamlit-v4.2` 브랜치에 그대로 있습니다.
