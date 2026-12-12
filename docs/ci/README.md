# CI 워크플로 (대기 중)

GitHub에 워크플로 파일을 올리려면 토큰에 `workflow` 권한이 필요하다. 저장소를 만든 토큰에는 이 권한이 없어서, 워크플로를 여기에 보관한다.

켜는 방법:

```bash
gh auth refresh -h github.com -s workflow
mkdir -p .github/workflows && git mv docs/ci/*.yml .github/workflows/
git commit -m "ci: 워크플로 켜기" && git push
```
