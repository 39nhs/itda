#!/bin/sh
# 커밋에 올라갈 변경(staged)만 gitleaks로 검사한다.
# gitleaks가 없는 환경에서는 경고만 하고 커밋을 막지 않는다(CI의 security.yml이 전체 이력을 다시 본다).
# 설치: https://github.com/gitleaks/gitleaks#installing (예: winget install gitleaks, brew install gitleaks)

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "! gitleaks가 없어 비밀 키 검사를 건너뛴다 (설치하면 커밋마다 검사한다)."
  exit 0
fi

# v8.19부터는 `gitleaks git`, 그 전 버전은 `gitleaks protect`를 쓴다.
if gitleaks git --help >/dev/null 2>&1; then
  exec gitleaks git --pre-commit --staged --redact --no-banner --verbose
else
  exec gitleaks protect --staged --redact --no-banner --verbose
fi
