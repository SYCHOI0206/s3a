param(
  [Parameter(Mandatory=$true)]
  [string]$RepoUrl
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "git이 설치되어 있지 않습니다. Git for Windows를 먼저 설치하세요."
}

if (-not (Test-Path ".git")) {
  git init
}

git add .
$changes = git status --porcelain
if ($changes) {
  git commit -m "Deploy S3A Mobile PWA v1.2"
}

git branch -M main
$origin = git remote 2>$null | Select-String '^origin$'
if ($origin) { git remote set-url origin $RepoUrl } else { git remote add origin $RepoUrl }
git push -u origin main

Write-Host "업로드 완료. GitHub 저장소 Settings > Pages에서 main / root 배포를 켜세요."
