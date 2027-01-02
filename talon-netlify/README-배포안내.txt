TALON — Netlify 배포 패키지
===========================

폴더 구성
---------
talon-netlify/
  netlify.toml
  package.json
  public/
    index.html
    logo.webp
  netlify/functions/
    api.mjs

배포 설정
---------
GitHub 저장소의 최상위에 talon-netlify 폴더가 있는 현재 구조를 기준으로 합니다.
Netlify에서 해당 GitHub 저장소를 연결할 때 다음처럼 설정하세요.

- Branch: main
- Base directory: talon-netlify
- Build command: npm run build
- Publish directory: public
- Functions directory: netlify/functions

netlify.toml에도 빌드/게시/함수 경로가 기록되어 있습니다.

배포 후 확인
-----------
브라우저에서 아래 주소를 열어 정상 JSON 응답을 확인하세요.
https://사이트주소/.netlify/functions/api?route=%2Fapi%2Fhealth

정상 응답 예시:
{"status":"ok","service":"TALON","storage":"netlify-blobs"}

주의
----
- 이 버전은 HTML 파일 단독으로 동작하지 않습니다. Netlify Function과 Netlify Blobs가 함께 배포되어야 합니다.
- 게시글 저장소는 Netlify Blobs의 talon-community store를 사용합니다. 배포 간 데이터가 유지되는 사이트 저장소입니다.
- 기존 Supabase 데이터는 자동 이전되지 않습니다.
- TOP 10 영역은 public/index.html에 이미 포함되어 있으므로 apply_top10.py를 다시 실행할 필요가 없습니다.
- 작성자 프로필 모달은 화면 뼈대만 있고 프로필 저장/열기 기능은 아직 연결되어 있지 않습니다.
- 이 패키지는 소스 구문과 경로를 점검한 것이며, 사용자 Netlify 계정에 실제 배포하거나 원격 Blobs 요청까지 실행한 것은 아닙니다.
