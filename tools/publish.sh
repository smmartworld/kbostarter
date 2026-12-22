#!/usr/bin/env bash
# web/ 폴더만 gh-pages 브랜치로 올린다. GitHub Pages 가 이 브랜치를 그대로 서비스한다.
set -euo pipefail
tree=$(git rev-parse HEAD:web)
if git fetch -q --depth=1 origin gh-pages 2>/dev/null && [ "$(git rev-parse 'FETCH_HEAD^{tree}')" = "$tree" ]; then
  echo "바뀐 화면 없음"
  exit 0
fi
commit=$(git commit-tree "$tree" -m "배포 $(git rev-parse --short HEAD)")
git push -q --force origin "$commit:refs/heads/gh-pages"
echo "배포 완료"
