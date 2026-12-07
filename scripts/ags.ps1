# AI Game Server Windows 菜单启动器（scripts/ags.ps1）
# 职责：提供一键依赖安装、Web 面板启动、全量门禁验收及带安全拦截的 Git 提交/推送/拉取菜单。
# 用法：ags.bat（交互菜单）| ags.bat <0-6>（直接执行单项并退出）| ags.bat --help（查看用法）。
# 注意：本文件须保持 UTF-8 with BOM，确保 Windows PowerShell 5.1 正确解析中文注释与输出。
$ErrorActionPreference = "Stop"

# 强制原生命令（git / pnpm / node）的标准输出按 UTF-8 解码，防止中文提交与日志在 PS 5.1 下乱码。
try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch { }

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot
$script:MenuExitCode = 0

# 记录菜单项失败退出码，供 ags.bat 在双击模式下决定是否暂停保留报错信息。
function Set-MenuFailure {
  param([int]$ExitCode = 1)
  $script:MenuExitCode = if ($ExitCode -ne 0) { $ExitCode } else { 1 }
}

# 统一调用 pnpm 并捕获真实退出码，缺少 pnpm 时给出明确安装提示。
function Invoke-Pnpm {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host "未找到 pnpm，请先安装 Node.js 22+ 与 pnpm。" -ForegroundColor Red
    $script:PnpmExitCode = 127
    return
  }

  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & pnpm @Arguments
    $script:PnpmExitCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
  } finally {
    $ErrorActionPreference = $prev
  }
}

# 统一调用 git 并捕获退出码，避免非零退出码在 Stop 模式下直接中断交互菜单。
function Invoke-Git {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "未找到 git，请先安装 Git。" -ForegroundColor Red
    $script:GitExitCode = 127
    return
  }

  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & git @Arguments
    $script:GitExitCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
  } finally {
    $ErrorActionPreference = $prev
  }
}

# 静默捕获 git 标准输出行（屏蔽 stderr 触发 PowerShell 5.1 终止错误），供内部状态探测复用。
function Get-GitLines {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = @(& git @Arguments 2>$null)
    $script:GitExitCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
    $lines = [string[]]@($output | Where-Object { $_ -is [string] -and -not [string]::IsNullOrWhiteSpace($_) })
    return $lines
  } finally {
    $ErrorActionPreference = $prev
  }
}

# 获取当前分支名：优先使用 git symbolic-ref（兼容刚 git init 尚未有任何提交的空仓库）。
function Get-CurrentBranch {
  $sym = @(Get-GitLines -Arguments @("symbolic-ref", "--short", "HEAD"))
  if ($script:GitExitCode -eq 0 -and $sym.Count -gt 0) {
    return ([string]$sym[0]).Trim()
  }

  $rev = @(Get-GitLines -Arguments @("rev-parse", "--abbrev-ref", "HEAD"))
  if ($script:GitExitCode -eq 0 -and $rev.Count -gt 0 -and ([string]$rev[0]).Trim() -ne "HEAD") {
    return ([string]$rev[0]).Trim()
  }

  return "main"
}

# 清理上次异常中断残留在 node_modules/.pnpm 中的 *_tmp_* 目录，防止 pnpm install 报文件锁错误。
function Clear-StalePnpmTempDirs {
  $virtualStore = Join-Path $repoRoot "node_modules/.pnpm"
  if (-not (Test-Path -LiteralPath $virtualStore)) { return }
  Get-ChildItem -LiteralPath $virtualStore -Directory -ErrorAction SilentlyContinue | ForEach-Object {
    $nm = Join-Path $_.FullName "node_modules"
    if (-not (Test-Path -LiteralPath $nm)) { return }
    Get-ChildItem -LiteralPath $nm -Directory -ErrorAction SilentlyContinue | ForEach-Object {
      if ($_.Name -like "*_tmp_*") {
        Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
      } elseif ($_.Name.StartsWith("@")) {
        Get-ChildItem -LiteralPath $_.FullName -Directory -Filter "*_tmp_*" -ErrorAction SilentlyContinue | ForEach-Object {
          Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
      }
    }
  }
}

# 推送前安全拦截器：检查暂存或已跟踪文件，阻止大文件（>5MB）、构建/依赖产物、游戏数据目录及疑似明文密钥入库。
function Test-PushSafety {
  param([Parameter(Mandatory = $true)][string]$Scope)

  $maxBytes = 5 * 1024 * 1024
  $rawFiles = if ($Scope -eq "staged") {
    @(Get-GitLines -Arguments @("diff", "--cached", "--name-only", "--diff-filter=ACMR"))
  } else {
    @(Get-GitLines -Arguments @("ls-files"))
  }

  $violations = [System.Collections.Generic.List[string]]::new()
  $blockedDirRegex = '(^|/)(node_modules|\.pnpm|dist|lib|build|coverage|\.vite|data|instances|snapshots|runtime)(/|$)|\.tsbuildinfo$'
  $sensitiveFileRegex = '(^|/)(\.env($|\.(?!example$|template$))|id_rsa|id_ed25519)|\.(pem|key|p12|pfx|jks|keystore|db|sqlite|sqlite3)$|(^|/)[^/]*(credentials|secret)[^/]*\.json$'
  $binaryExtRegex = '\.(png|jpg|jpeg|gif|webp|ico|svg|woff|woff2|ttf|eot|zip|7z|rar|tar|gz|tgz|exe|msi|jar|bin|pdf)$'
  $testSkipRegex = '\.(test|spec|fixture)\.[a-z0-9]+$'
  $secretContentRegex = '-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----|\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z\-_]{35}\b|\bsk-(?:proj-|ant-)?[A-Za-z0-9]{24,}\b'

  foreach ($relPath in $rawFiles) {
    $normalized = $relPath.Replace('\', '/').Trim()
    $fullPath = Join-Path $repoRoot $relPath

    if ($normalized -match $blockedDirRegex) {
      $violations.Add("[构建/依赖/运行数据产物] $normalized")
      continue
    }
    if ($normalized -match $sensitiveFileRegex) {
      $violations.Add("[敏感凭据文件] $normalized")
      continue
    }
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) { continue }

    $item = Get-Item -LiteralPath $fullPath -ErrorAction SilentlyContinue
    if ($null -eq $item) { continue }
    if ($item.Length -gt $maxBytes) {
      $sizeMb = [math]::Round($item.Length / 1MB, 2)
      $violations.Add("[大文件 ${sizeMb}MB > 5MB] $normalized")
      continue
    }

    if ($normalized -notmatch $binaryExtRegex -and $normalized -notmatch $testSkipRegex -and $item.Length -le 2MB) {
      try {
        $text = [System.IO.File]::ReadAllText($fullPath, [System.Text.Encoding]::UTF8)
        if ($text -match $secretContentRegex) {
          $violations.Add("[疑似明文密钥/Token] $normalized")
        }
      } catch { }
    }
  }

  if ($violations.Count -gt 0) {
    Write-Host ""
    Write-Host "安全检查未通过，已拦截本次提交/推送！发现以下风险项：" -ForegroundColor Red
    foreach ($v in $violations) { Write-Host "  - $v" -ForegroundColor Red }
    if ($Scope -eq "staged") { Invoke-Git -Arguments @("reset", "-q") | Out-Null }
    return $false
  }

  return $true
}

# 安全提交并推送到 GitHub：兼容首次提交（空仓库）与常规推送，支持带 --force-with-lease 的强制推送。
function Push-ToGitHub {
  param([switch]$Force)

  if (-not (Test-Path -LiteralPath (Join-Path $repoRoot ".git"))) {
    Write-Host "当前目录尚未初始化 Git 仓库。" -ForegroundColor Red
    Set-MenuFailure
    return
  }

  $branch = Get-CurrentBranch

  # 暂存变更并执行安全拦截扫描。
  Invoke-Git -Arguments @("add", "-A")
  if ($script:GitExitCode -ne 0) { Set-MenuFailure $script:GitExitCode; return }

  if (-not (Test-PushSafety -Scope "staged")) {
    Set-MenuFailure
    return
  }

  $stagedFiles = @(Get-GitLines -Arguments @("diff", "--cached", "--name-only"))
  if ($stagedFiles.Count -gt 0) {
    Write-Host "本次待提交文件（共 $($stagedFiles.Count) 个，目标分支：$branch）：" -ForegroundColor Cyan
    $stagedFiles | Select-Object -First 20 | ForEach-Object { Write-Host "  · $_" -ForegroundColor White }
    if ($stagedFiles.Count -gt 20) {
      Write-Host "  ... 其余 $($stagedFiles.Count - 20) 个文件已省略" -ForegroundColor DarkGray
    }

    $msg = Read-Host "请输入提交信息（留空取消提交）"
    if ([string]::IsNullOrWhiteSpace($msg)) {
      Invoke-Git -Arguments @("reset", "-q") | Out-Null
      Write-Host "已取消提交并恢复暂存区。" -ForegroundColor Yellow
      return
    }

    Invoke-Git -Arguments @("commit", "-m", $msg.Trim())
    if ($script:GitExitCode -ne 0) {
      Write-Host "创建提交失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
      Set-MenuFailure $script:GitExitCode
      return
    }
  } else {
    Write-Host "工作区无新改动，直接尝试推送现有提交。" -ForegroundColor DarkGray
  }

  if ($Force) {
    $confirm = Read-Host "警告：即将强制推送覆盖远端 $branch，确认请输入 yes"
    if ($confirm -ne "yes") {
      Write-Host "已取消强制推送。" -ForegroundColor Yellow
      return
    }
    Invoke-Git -Arguments @("push", "--force-with-lease", "-u", "origin", $branch)
  } else {
    Invoke-Git -Arguments @("push", "-u", "origin", $branch)
  }

  if ($script:GitExitCode -eq 0) {
    Write-Host "推送成功（origin/$branch）。" -ForegroundColor Green
  } else {
    Write-Host "推送失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
    Set-MenuFailure $script:GitExitCode
  }
}

# 拉取远端最新代码：采用 --ff-only 避免静默产生脏合并提交。
function Pull-FromGitHub {
  $branch = Get-CurrentBranch
  Write-Host "正在从 origin/$branch 拉取最新代码..." -ForegroundColor Cyan
  Invoke-Git -Arguments @("pull", "--ff-only", "origin", $branch)
  if ($script:GitExitCode -eq 0) {
    Write-Host "拉取完成。" -ForegroundColor Green
  } else {
    Write-Host "拉取失败（退出码：$($script:GitExitCode)），请检查本地未提交改动或远端分叉。" -ForegroundColor Red
    Set-MenuFailure $script:GitExitCode
  }
}

# 运行全量工程门禁（check -> typecheck -> test -> probe:boot），任一步失败即中止并报错。
function Invoke-AllGates {
  $steps = @(
    @{ Name = "工作区结构门禁 (pnpm check)"; Args = @("check") },
    @{ Name = "TypeScript 构建与类型检查 (pnpm typecheck)"; Args = @("typecheck") },
    @{ Name = "单元测试 (pnpm test)"; Args = @("test") },
    @{ Name = "Cordis 启动探针 (pnpm probe:boot)"; Args = @("probe:boot") }
  )

  foreach ($step in $steps) {
    Write-Host ""
    Write-Host ">> $($step.Name)" -ForegroundColor Cyan
    Invoke-Pnpm -Arguments $step.Args
    if ($script:PnpmExitCode -ne 0) {
      Write-Host "门禁失败：$($step.Name)（退出码：$($script:PnpmExitCode)）" -ForegroundColor Red
      Set-MenuFailure $script:PnpmExitCode
      return
    }
  }

  Write-Host ""
  Write-Host "全部 4 项工程门禁均已通过！" -ForegroundColor Green
}

# 判断当前是否通过双击 .bat 独立窗口启动，用于退出菜单时决定是否保留终端窗口。
function Test-LaunchedStandalone {
  return ($env:cmdcmdline -and ($env:cmdcmdline -match '(?i)/c'))
}

# 打印主交互菜单。
function Show-Menu {
  Write-Host ""
  Write-Host "==============================================" -ForegroundColor Cyan
  Write-Host "      AI Game Server (Cordis) Windows 启动器" -ForegroundColor Cyan
  Write-Host "==============================================" -ForegroundColor Cyan
  Write-Host "  1  安装 / 修复依赖 (pnpm install)"
  Write-Host "  2  启动本地 Web 面板 (http://127.0.0.1:24444)"
  Write-Host "  3  运行全量门禁校验 (check + typecheck + test + probe:boot)"
  Write-Host "  4  安全提交并推送到 GitHub (含敏感文件与大文件拦截)"
  Write-Host "  5  强制推送到远端 (--force-with-lease)"
  Write-Host "  6  拉取远端最新代码 (git pull --ff-only)"
  Write-Host "  0  退出菜单（双击打开时保留终端窗口）"
  Write-Host ""
}

# 打印命令行用法说明。
function Show-Usage {
  Write-Host "AI Game Server 启动器用法：" -ForegroundColor Yellow
  Write-Host "  ags.bat            打开交互式菜单"
  Write-Host "  ags.bat <0-6>      直接执行对应菜单项后退出"
  Write-Host "  ags.bat --help     显示本帮助"
}

# 分发用户选择的菜单项动作。
function Invoke-MenuChoice {
  param([string]$Choice)

  switch ($Choice) {
    "1" {
      Clear-StalePnpmTempDirs
      Write-Host "正在安装工作区依赖..." -ForegroundColor Cyan
      Invoke-Pnpm -Arguments @("install")
      if ($script:PnpmExitCode -eq 0) {
        Write-Host "依赖安装完成。" -ForegroundColor Green
      } else {
        Write-Host "依赖安装失败，退出码：$($script:PnpmExitCode)" -ForegroundColor Red
        Set-MenuFailure $script:PnpmExitCode
      }
    }
    "2" {
      $hostLib = Join-Path $repoRoot "packages/host/web-server/lib/index.js"
      $webDist = Join-Path $repoRoot "apps/web/dist/index.html"
      if (-not (Test-Path -LiteralPath $hostLib) -or -not (Test-Path -LiteralPath $webDist)) {
        Write-Host "首次启动前正在构建宿主与 Web 面板产物..." -ForegroundColor Cyan
        Invoke-Pnpm -Arguments @("build")
        if ($script:PnpmExitCode -ne 0) {
          Write-Host "构建失败，退出码：$($script:PnpmExitCode)" -ForegroundColor Red
          Set-MenuFailure $script:PnpmExitCode
          return
        }
      }
      Write-Host "正在启动 AI Game Server Web 面板（默认 http://127.0.0.1:24444 ）..." -ForegroundColor Cyan
      Invoke-Pnpm -Arguments @("ags", "web", "--open")
      if ($script:PnpmExitCode -ne 0) {
        Write-Host "Web 面板启动失败，退出码：$($script:PnpmExitCode)" -ForegroundColor Red
        Set-MenuFailure $script:PnpmExitCode
      }
    }
    "3" { Invoke-AllGates }
    "4" { Push-ToGitHub }
    "5" { Push-ToGitHub -Force }
    "6" { Pull-FromGitHub }
    "0" {
      if (Test-LaunchedStandalone) {
        Write-Host "已退出菜单，终端窗口已保留（输入 exit 可关闭）。" -ForegroundColor DarkGray
        exit 88
      }
      Write-Host "已退出菜单。" -ForegroundColor DarkGray
      exit 0
    }
    default {
      Write-Host "无效选项，请输入 0~6 之间的数字。" -ForegroundColor Yellow
    }
  }
}

# 命令行参数入口：支持一次性执行或打印帮助。
$argument = if ($args.Count -gt 0) { ([string]$args[0]).Trim() } else { "" }
if ($argument -in @("--help", "-h", "/?", "help")) {
  Show-Menu
  Show-Usage
  exit 0
}
if ($argument -ne "") {
  if ($argument -notin @("0", "1", "2", "3", "4", "5", "6")) {
    Write-Host "未知参数：$argument" -ForegroundColor Red
    Show-Usage
    exit 1
  }
  try {
    Invoke-MenuChoice -Choice $argument
  } catch {
    Write-Host "执行失败：$($_.Exception.Message)" -ForegroundColor Red
    exit 1
  }
  exit $script:MenuExitCode
}

# 交互主循环：单个菜单项异常不会导致整个窗口闪退。
while ($true) {
  Show-Menu
  $rawChoice = Read-Host "请输入数字"
  if ($null -eq $rawChoice) { exit 0 }
  try {
    Invoke-MenuChoice -Choice ([string]$rawChoice).Trim()
  } catch {
    Write-Host "执行失败：$($_.Exception.Message)" -ForegroundColor Red
    Write-Host "已返回菜单，可重试或输入 0 退出。" -ForegroundColor DarkGray
  }
}
