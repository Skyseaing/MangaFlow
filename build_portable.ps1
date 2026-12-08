# 漫画汉化器 · 懒人版构建脚本
# 用法：双击运行，或在 PowerShell 里执行 build_portable.ps1
# 产物：dist\漫画汉化器\（整个文件夹复制给任何人，双击 exe 即可用，不需要装 Python）

$ErrorActionPreference = "Continue"   # npm/pyinstaller 会把进度写到 stderr，不能用 Stop
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Assert-Ok($what) {
  if ($LASTEXITCODE -ne 0) { throw "$what 失败（exit $LASTEXITCODE）" }
}

Write-Host "[1/6] 构建前端页面" -ForegroundColor Cyan
Push-Location frontend
npm run build
Assert-Ok "前端构建"
Pop-Location

Write-Host "[2/6] 生成图标" -ForegroundColor Cyan
python tools\make_icon.py
Assert-Ok "图标生成"

Write-Host "[3/6] PyInstaller 打包（3~6 分钟）" -ForegroundColor Cyan
if (Test-Path "dist\漫画汉化器") { Remove-Item -Recurse -Force "dist\漫画汉化器" }
python -m PyInstaller comic.spec --noconfirm
Assert-Ok "PyInstaller 打包"

Write-Host "[4/6] 复制模型 / 前端页面 / 字体" -ForegroundColor Cyan
$out = Join-Path $root "dist\漫画汉化器"
New-Item -ItemType Directory -Force (Join-Path $out "frontend") | Out-Null
Copy-Item -Recurse -Force "frontend\dist" (Join-Path $out "frontend\dist")
Copy-Item -Recurse -Force "models" (Join-Path $out "models")
if (Test-Path "fonts") { Copy-Item -Recurse -Force "fonts" (Join-Path $out "fonts") }
New-Item -ItemType Directory -Force (Join-Path $out "data") | Out-Null

Write-Host "[4.5/6] 复制本机已有配置（翻译设置 / 风格文案 / 术语表；不复制 API 密钥）" -ForegroundColor Cyan
$dataDir = Join-Path $out "data"
if (Test-Path "data\settings.json") {
  python tools\strip_secret.py (Join-Path $root "data\settings.json") (Join-Path $dataDir "settings.json")
  Assert-Ok "复制翻译设置"
}
if (Test-Path "data\glossary.json") { Copy-Item "data\glossary.json" $dataDir -Force }

Write-Host "[5/6] 生成使用说明" -ForegroundColor Cyan
$readme = @"
漫画汉化器 · 懒人版
====================

【怎么用】
1. 双击「漫画汉化器.exe」
2. 稍等几秒，浏览器会自动打开工具页面（如果没打开，手动访问 http://127.0.0.1:8018）
3. 把英文漫画（散图 / PDF / CBZ）拖进页面即可

【第一次使用】
- 翻译引擎默认用 DeepSeek 在线 API：点右上角「翻译设置」→ 填 API 密钥 → 保存并启用
- 也可以切到「本地离线模型」：先装 Ollama 并下载模型（教程见「翻译设置」里的说明）
- 所有数据只保存在本文件夹的 data 目录里，不会上传

【退出】
右下角托盘图标 → 右键 → 退出
（如果没看到托盘图标，在任务管理器里结束「漫画汉化器」进程）

【出问题了】
- 看 data\launcher.log 里的日志
- 首次运行如果 Windows 防火墙弹窗，选「允许」

【体积说明】
本文件夹包含模型文件，约 500MB，这是正常大小。
"@
$readme | Out-File -Encoding utf8 (Join-Path $out "使用说明.txt")

Write-Host "[6/6] 完成" -ForegroundColor Green
$size = (Get-ChildItem -Recurse $out | Measure-Object -Property Length -Sum).Sum
Write-Host ("输出目录: " + $out)
Write-Host ("总大小: " + [math]::Round($size / 1MB, 1) + " MB")
