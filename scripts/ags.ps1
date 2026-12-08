# AI Game Server Windows 菜单入口（scripts/ags.ps1）
# 职责：提供依赖安装、本地 Web 面板启动（含旧进程端口释放）、全量门禁校验，以及完整的 6 步 GitHub 安全推送与交互式拉取。
# 支持 `ags.bat`（菜单）、`ags.bat <0-6>`（直接执行菜单项后退出）、`ags.bat --help`（用法）。
# 本文件必须保存为 UTF-8 with BOM：Windows PowerShell 5.1 读无 BOM 的 .ps1 会按系统 ANSI 解码导致中文注释解析失败。
$ErrorActionPreference = "Stop"

# 显式按 UTF-8 解码原生命令（git / pnpm / node）输出，避免中文提交信息在 Windows PowerShell 5.1 下乱码。
try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch { }

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot
$script:MenuExitCode = 0
$script:DefaultRemoteUrl = "https://github.com/yubboo/ai-game-server.git"

# 菜单项主动失败时保留非零状态，供 ags.bat 与命令行调用方判断结果。
function Set-MenuFailure {
  param([int]$ExitCode = 1)
  $script:MenuExitCode = if ($ExitCode -ne 0) { $ExitCode } else { 1 }
}

# 统一检查 pnpm 并保留其退出码，供菜单反馈安装、门禁或启动结果。
function Invoke-Pnpm {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host "未找到 pnpm，请先安装 Node.js 22+ 和 pnpm。" -ForegroundColor Red
    $script:PnpmExitCode = 127
    return
  }

  $prevErrorAction = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & pnpm @Arguments
    $script:PnpmExitCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
  } finally {
    $ErrorActionPreference = $prevErrorAction
  }
}

# 清理上次中断残留在 .pnpm 中的 *_tmp_* 临时目录，避免重装时残留文件锁冲突。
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

# 统一检查 git 并保留其退出码，供推送与拉取流程处理分支与提交结果。
function Invoke-Git {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "未找到 git，请先安装 Git。" -ForegroundColor Red
    $script:GitExitCode = 127
    return
  }

  $prevErrorAction = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & git @Arguments
    $script:GitExitCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
  } finally {
    $ErrorActionPreference = $prevErrorAction
  }
}

# 获取当前分支名：优先使用 git symbolic-ref，兼容刚初始化尚无任何提交的空仓库。
function Get-CurrentBranch {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $sym = (& git symbolic-ref --short HEAD 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($sym)) { return $sym }
    $rev = (& git rev-parse --abbrev-ref HEAD 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($rev) -and $rev -ne "HEAD") { return $rev }
    return "main"
  } finally {
    $ErrorActionPreference = $prev
  }
}

# 推送前安全检查：拦截大文件（>5MB）、依赖/构建/运行数据产物、敏感凭据文件及疑似明文密钥内容。
function Test-PushSafety {
  param([Parameter(Mandatory = $true)][string]$Scope)

  $maxBytes = 5 * 1024 * 1024
  $rawFiles = if ($Scope -eq "staged") {
    @(& git diff --cached --name-only --diff-filter=ACMR 2>$null)
  } else {
    @(& git ls-files 2>$null)
  }

  $violations = [System.Collections.Generic.List[string]]::new()
  $blockedDirRegex = '(^|/)(node_modules|\.pnpm|\.pnpm-store|dist|lib|build|coverage|\.turbo|\.cache|\.vite|data|instances|snapshots|runtime)(/|$)|\.tsbuildinfo$'
  $sensitiveFileRegex = '(^|/)(\.env($|\.(?!example$|template$))|id_rsa|id_ed25519)|\.(pem|key|p12|pfx|jks|keystore|db|sqlite|sqlite3)$|(^|/)[^/]*(credentials|secret)[^/]*\.json$'
  $binaryExtRegex = '\.(png|jpg|jpeg|gif|webp|ico|svg|woff|woff2|ttf|eot|zip|7z|rar|tar|gz|tgz|exe|msi|dmg|iso|jar|bin|pdf)$'
  $testSkipRegex = '\.(test|spec|fixture)\.[a-z0-9]+$'
  $secretContentRegex = '-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----|\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z\-_]{35}\b|\bsk-(?:proj-|ant-)?[A-Za-z0-9]{24,}\b'

  foreach ($relPath in $rawFiles) {
    if ([string]::IsNullOrWhiteSpace($relPath)) { continue }
    $normalized = $relPath.Replace('\', '/').Trim()
    $fullPath = Join-Path $repoRoot $relPath

    if ($normalized -match $blockedDirRegex) {
      $violations.Add("[依赖/构建/运行数据产物] $normalized")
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
    Write-Host "安全检查未通过，已拦截本次提交/推送！发现以下风险文件：" -ForegroundColor Red
    foreach ($v in $violations) { Write-Host "  - $v" -ForegroundColor Red }
    Write-Host "请将其移出仓库、写入 .gitignore 或脱敏后再重试（已执行 git reset 取消本次暂存）。" -ForegroundColor Yellow
    if ($Scope -eq "staged") { & git reset -q 2>$null }
    return $false
  }

  return $true
}

# 读取仓库最新一次提交的信息；没有 HEAD 时回退到菜单上次保存的记录。
function Get-LastCommitMessage {
  param(
    [Parameter(Mandatory = $true)][string]$LastMsgFile,
    [Parameter(Mandatory = $true)][bool]$HasHead
  )

  if ($HasHead) {
    $latest = (& git -c i18n.logOutputEncoding=utf-8 log -1 --pretty=%s 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($latest)) { return $latest }
  }
  if (Test-Path -LiteralPath $LastMsgFile) {
    $saved = [System.IO.File]::ReadAllText($LastMsgFile, [System.Text.UTF8Encoding]::new($false)).Trim()
    if (-not [string]::IsNullOrWhiteSpace($saved)) { return $saved }
  }
  return ""
}

# 计算字符串在控制台的显示宽度（中文/全角字符占两格），保证中英文混排对齐。
function Get-DisplayWidth {
  param([string]$Text)
  $width = 0
  foreach ($ch in $Text.ToCharArray()) {
    if ([int]$ch -ge 0x1100) { $width += 2 } else { $width += 1 }
  }
  return $width
}

# 按显示宽度右侧补空格对齐。
function Format-Padded {
  param([string]$Text, [int]$Width)
  $pad = $Width - (Get-DisplayWidth -Text $Text)
  if ($pad -lt 0) { $pad = 0 }
  return $Text + (" " * $pad)
}

# 打印带分隔线的阶段标题，让长流程每一步都能一眼定位。
function Write-Section {
  param([Parameter(Mandatory = $true)][string]$Title)
  $ruleLength = [Math]::Max(4, 52 - (Get-DisplayWidth -Text $Title))
  Write-Host ""
  Write-Host "── $Title " -ForegroundColor Cyan -NoNewline
  Write-Host ("─" * $ruleLength) -ForegroundColor DarkGray
}

# 按展示粒度归组路径：packages/ 与 apps/ 精确到包目录，其余按第一段归档。
function Get-DisplayGroup {
  param([Parameter(Mandatory = $true)][string]$Path)
  $parts = @($Path.Replace('\', '/').Split('/') | Where-Object { $_ })
  if ($parts.Count -ge 3 -and ($parts[0] -eq 'packages' -or $parts[0] -eq 'apps')) {
    return "$($parts[0])/$($parts[1])/$($parts[2])"
  }
  if ($parts.Count -ge 2) { return $parts[0] }
  return "(仓库根)"
}

# 汇总本次暂存明细：文件数、状态分类、增删行、按目录分组与改动最大的 3 个文件。
function Get-StagedSummary {
  $numstat = @(& git diff --cached --numstat 2>$null)
  $statusLines = @(& git diff --cached --name-status 2>$null)

  $files = [System.Collections.Generic.List[object]]::new()
  foreach ($line in $numstat) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $cols = @($line.Split("`t"))
    if ($cols.Count -lt 3) { continue }
    $isBinary = ($cols[0] -eq '-')
    $added = if ($isBinary) { 0 } else { [int]$cols[0] }
    $removed = if ($isBinary) { 0 } else { [int]$cols[1] }
    $files.Add([pscustomobject]@{ Path = $cols[2]; Added = $added; Removed = $removed; Binary = $isBinary })
  }

  $counts = @{ Added = 0; Modified = 0; Deleted = 0; Renamed = 0; Other = 0 }
  foreach ($line in $statusLines) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    switch ([string]$line.Substring(0, 1)) {
      "A" { $counts.Added++ }
      "M" { $counts.Modified++ }
      "D" { $counts.Deleted++ }
      "R" { $counts.Renamed++ }
      "C" { $counts.Renamed++ }
      default { $counts.Other++ }
    }
  }

  $groupMap = @{}
  foreach ($file in $files) {
    $name = Get-DisplayGroup -Path $file.Path
    if (-not $groupMap.ContainsKey($name)) {
      $groupMap[$name] = [pscustomobject]@{ Name = $name; Files = 0; Added = 0; Removed = 0 }
    }
    $entry = $groupMap[$name]
    $entry.Files++
    $entry.Added += $file.Added
    $entry.Removed += $file.Removed
  }
  $groups = @($groupMap.Values | Sort-Object -Property @{ Expression = { $_.Files }; Descending = $true }, Name)
  $topFiles = @($files | Sort-Object -Property @{ Expression = { $_.Added + $_.Removed }; Descending = $true } | Select-Object -First 3)

  $addedTotal = 0
  $removedTotal = 0
  foreach ($file in $files) {
    $addedTotal += $file.Added
    $removedTotal += $file.Removed
  }

  return [pscustomobject]@{
    Files = @($files)
    Counts = $counts
    Groups = $groups
    TopFiles = $topFiles
    Added = $addedTotal
    Removed = $removedTotal
  }
}

# 逐条列出待推送提交的短哈希、标题、作者与时间，供推送前核对。
function Get-PendingCommitDetails {
  param([string]$Range = "origin/main..HEAD")
  $lines = @(& git -c i18n.logOutputEncoding=utf-8 log --pretty="%h|%s|%an|%ad" --date=format:"%Y-%m-%d %H:%M" $Range 2>$null)
  $details = @()
  foreach ($line in $lines) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $cols = @($line.Split("|"))
    if ($cols.Count -lt 4) { continue }
    $details += [pscustomobject]@{ Hash = $cols[0]; Subject = $cols[1]; Author = $cols[2]; Date = $cols[3] }
  }
  return $details
}

# 读取提交引用的短哈希；引用不存在时返回空串。
function Get-ShortRef {
  param([Parameter(Mandatory = $true)][string]$Ref)
  $value = (& git rev-parse --short --verify --quiet $Ref 2>$null | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($value)) { return "" }
  return $value
}

# 解析本地相对 origin/main 的领先与落后提交数。
function Get-SyncCounts {
  $output = (& git rev-list --left-right --count "origin/main...HEAD" 2>$null | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($output)) { return $null }
  $cols = @($output -split "\s+" | Where-Object { $_ })
  if ($cols.Count -lt 2) { return $null }
  return [pscustomobject]@{ Behind = [int]$cols[0]; Ahead = [int]$cols[1] }
}

# 统计工作区未提交项数量，用于推送后确认工作区是否干净。
function Get-WorktreeChangeCount {
  $lines = @(& git status --porcelain 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  return $lines.Count
}

# 确保 Git 可用、仓库已初始化为 main 分支，并将 origin 关联到远程仓库地址（已有自定义 origin 时保留）。
function Initialize-GitOrigin {
  param([Parameter(Mandatory = $true)][string]$RemoteUrl)

  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "未找到 git，请先安装 Git。" -ForegroundColor Red
    return $false
  }

  $gitDir = Join-Path $repoRoot ".git"
  if (-not (Test-Path -LiteralPath $gitDir)) {
    Write-Host "当前目录尚未初始化 Git 仓库，正在初始化 main 分支..." -ForegroundColor Cyan
    Invoke-Git -Arguments @("init", "-b", "main")
    if ($script:GitExitCode -ne 0) {
      Invoke-Git -Arguments @("init")
      if ($script:GitExitCode -ne 0) {
        Write-Host "git init 失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
        return $false
      }
      & git checkout -B main 2>$null | Out-Null
    }
  }

  $existingOrigin = (& git remote get-url origin 2>$null | Out-String).Trim()
  if ([string]::IsNullOrWhiteSpace($existingOrigin)) {
    Invoke-Git -Arguments @("remote", "add", "origin", $RemoteUrl)
    if ($script:GitExitCode -ne 0) { return $false }
  }
  return $true
}

# 获取当前生效的 origin 地址，若未设置则回退到默认 GitHub 仓库地址。
function Get-EffectiveRemoteUrl {
  $existing = (& git remote get-url origin 2>$null | Out-String).Trim()
  if (-not [string]::IsNullOrWhiteSpace($existing)) { return $existing }
  return $script:DefaultRemoteUrl
}

# 完整 6 步 GitHub 安全提交与推送流程（支持普通推送与带 --force-with-lease 保护的强制推送）。
function Push-ToGitHub {
  param([switch]$Force)

  $script:MenuExitCode = 0
  $prevErrorAction = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if (-not (Initialize-GitOrigin -RemoteUrl $script:DefaultRemoteUrl)) {
      Set-MenuFailure -ExitCode $script:GitExitCode
      return
    }
    $remoteUrl = Get-EffectiveRemoteUrl
    $gitDir = Join-Path $repoRoot ".git"

    $userName = (& git config user.name 2>$null | Out-String).Trim()
    if ([string]::IsNullOrWhiteSpace($userName)) {
      $inputName = Read-Host "未检测到 Git user.name，请输入提交用户名（回车默认 yubboo）"
      if ([string]::IsNullOrWhiteSpace($inputName)) { $inputName = "yubboo" }
      Invoke-Git -Arguments @("config", "user.name", $inputName.Trim())
      if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
    }

    $userEmail = (& git config user.email 2>$null | Out-String).Trim()
    if ([string]::IsNullOrWhiteSpace($userEmail)) {
      $inputEmail = Read-Host "未检测到 Git user.email，请输入提交邮箱（回车默认 yubboo@users.noreply.github.com）"
      if ([string]::IsNullOrWhiteSpace($inputEmail)) { $inputEmail = "yubboo@users.noreply.github.com" }
      Invoke-Git -Arguments @("config", "user.email", $inputEmail.Trim())
      if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
    }

    $totalStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    Write-Section "1/6 暂存变更（遵循 .gitignore）"
    Write-Host "  正在暂存工作区变更..." -ForegroundColor DarkGray
    Invoke-Git -Arguments @("add", "-A")
    if ($script:GitExitCode -ne 0) {
      Write-Host "  git add 失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
      Set-MenuFailure -ExitCode $script:GitExitCode
      return
    }

    $staged = Get-StagedSummary
    $stagedCount = $staged.Files.Count
    if ($stagedCount -eq 0) {
      Write-Host "  暂存区没有新文件（工作区无改动，或改动全部被 .gitignore 忽略）" -ForegroundColor DarkGray
    } else {
      Write-Host ("  暂存 {0} 个文件：新增 {1} · 修改 {2} · 删除 {3} · 重命名 {4} · 其他 {5}" -f `
        $stagedCount, $staged.Counts.Added, $staged.Counts.Modified, $staged.Counts.Deleted, $staged.Counts.Renamed, $staged.Counts.Other)
      Write-Host ("  行数变化：+{0} −{1}" -f $staged.Added, $staged.Removed)

      if ($staged.Groups.Count -gt 0) {
        $nameWidth = 12
        foreach ($group in $staged.Groups) {
          $groupWidth = Get-DisplayWidth -Text $group.Name
          if ($groupWidth -gt $nameWidth) { $nameWidth = $groupWidth }
        }
        Write-Host "  按目录（最多列 6 组）：" -ForegroundColor DarkGray
        $shown = 0
        foreach ($group in $staged.Groups) {
          if ($shown -ge 6) { break }
          Write-Host ("    {0}  {1,3} 个文件   +{2} −{3}" -f (Format-Padded -Text $group.Name -Width $nameWidth), $group.Files, $group.Added, $group.Removed) -ForegroundColor DarkGray
          $shown++
        }
        if ($staged.Groups.Count -gt $shown) {
          Write-Host ("    …另有 {0} 个目录未展开" -f ($staged.Groups.Count - $shown)) -ForegroundColor DarkGray
        }
      }

      if ($staged.TopFiles.Count -gt 0) {
        Write-Host "  改动最大的文件：" -ForegroundColor DarkGray
        foreach ($file in $staged.TopFiles) {
          $size = if ($file.Binary) { "（二进制）" } else { "+{0} −{1}" -f $file.Added, $file.Removed }
          Write-Host ("    {0}  {1}" -f $file.Path, $size) -ForegroundColor DarkGray
        }
      }
    }

    Write-Section "2/6 安全检测"
    $safetyStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $safe = Test-PushSafety -Scope "staged"
    $safetyStopwatch.Stop()
    if (-not $safe) { Set-MenuFailure; return }
    Write-Host ("  扫描 {0} 个暂存文件（依赖/构建/运行数据、敏感文件、>5MB 大文件、疑似明文密钥）：通过，0 命中（{1:0.0}s）" -f `
      $stagedCount, $safetyStopwatch.Elapsed.TotalSeconds) -ForegroundColor Green

    & git rev-parse --verify HEAD *> $null
    $hasHead = ($LASTEXITCODE -eq 0)
    $willCommit = (-not $hasHead) -or ($stagedCount -gt 0)

    $lastMsgFile = Join-Path $gitDir "ags-last-commit-msg.txt"
    $lastCommitMsg = Get-LastCommitMessage -LastMsgFile $lastMsgFile -HasHead $hasHead

    Write-Section "3/6 创建提交"
    if ($willCommit) {
      if (-not [string]::IsNullOrWhiteSpace($lastCommitMsg)) {
        Write-Host "  上次提交：$lastCommitMsg" -ForegroundColor Yellow
        $inputMsg = Read-Host "请输入本次 commit 提交信息（直接回车沿用上次信息，输入 q 取消）"
        if ($inputMsg.Trim().ToLowerInvariant() -eq "q") {
          Write-Host "已取消本次提交与推送。" -ForegroundColor DarkGray
          return
        }
        $commitMsg = if ([string]::IsNullOrWhiteSpace($inputMsg)) { $lastCommitMsg } else { $inputMsg.Trim() }
      } else {
        $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
        $defaultMsg = "chore: sync ai-game-server workspace ($stamp)"
        $inputMsg = Read-Host "请输入本次 commit 提交信息（直接回车使用默认：$defaultMsg，输入 q 取消）"
        if ($inputMsg.Trim().ToLowerInvariant() -eq "q") {
          Write-Host "已取消本次提交与推送。" -ForegroundColor DarkGray
          return
        }
        $commitMsg = if ([string]::IsNullOrWhiteSpace($inputMsg)) { $defaultMsg } else { $inputMsg.Trim() }
      }

      Write-Host "  正在创建提交：$commitMsg" -ForegroundColor DarkGray
      Invoke-Git -Arguments @("commit", "-m", $commitMsg)
      if ($script:GitExitCode -ne 0) {
        Write-Host "  git commit 失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
        Set-MenuFailure -ExitCode $script:GitExitCode
        return
      }
      [System.IO.File]::WriteAllText($lastMsgFile, $commitMsg, [System.Text.UTF8Encoding]::new($false))

      $commitInfo = (& git show -s --format="%H|%an|%ae|%cd" --date=format:"%Y-%m-%d %H:%M:%S" HEAD 2>$null | Out-String).Trim()
      $commitCols = @($commitInfo.Split("|"))
      if ($commitCols.Count -ge 4) {
        $shortHash = $commitCols[0].Substring(0, 7)
        Write-Host ("  ✔ 已创建提交 {0}「{1}」" -f $shortHash, $commitMsg) -ForegroundColor Green
        Write-Host ("    作者 {0} <{1}> · 时间 {2}" -f $commitCols[1], $commitCols[2], $commitCols[3]) -ForegroundColor DarkGray
        Write-Host ("    文件 {0} 个 · 行数 +{1} −{2}" -f $stagedCount, $staged.Added, $staged.Removed) -ForegroundColor DarkGray
      } else {
        Write-Host ("  ✔ 已创建提交：{0}" -f $commitMsg) -ForegroundColor Green
      }
    } else {
      if (-not [string]::IsNullOrWhiteSpace($lastCommitMsg)) {
        Write-Host "  跳过提交：当前 HEAD 已是「$lastCommitMsg」" -ForegroundColor DarkGray
      } else {
        Write-Host "  跳过提交：工作区没有可提交的改动" -ForegroundColor DarkGray
      }
    }

    Write-Section "4/6 复检与刷新远端"
    $trackedStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $trackedSafe = Test-PushSafety -Scope "tracked"
    $trackedStopwatch.Stop()
    if (-not $trackedSafe) { Set-MenuFailure; return }
    $trackedCount = @(& git ls-files 2>$null).Count
    Write-Host ("  复检 {0} 个已跟踪文件（防历史遗留的产物/密钥）：通过，0 命中（{1:0.0}s）" -f $trackedCount, $trackedStopwatch.Elapsed.TotalSeconds) -ForegroundColor Green

    Write-Host "  正在刷新远端引用 origin/main..." -ForegroundColor DarkGray
    Invoke-Git -Arguments @("fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main")
    if ($script:GitExitCode -ne 0) {
      Write-Host "  刷新远端引用失败（可能远端尚无 main 分支或离线），下面按本地记录继续。" -ForegroundColor Yellow
    }
    $remoteHeadBefore = Get-ShortRef "origin/main"
    if ([string]::IsNullOrWhiteSpace($remoteHeadBefore)) {
      Write-Host "  远端 origin/main：尚无记录（首次推送）" -ForegroundColor DarkGray
    } else {
      Write-Host ("  远端 origin/main：{0}" -f $remoteHeadBefore) -ForegroundColor DarkGray
    }

    $pendingDetails = @(Get-PendingCommitDetails)
    $remoteRef = (& git rev-parse --verify --quiet "refs/remotes/origin/main" 2>$null | Out-String).Trim()
    $hasRemoteRef = -not [string]::IsNullOrWhiteSpace($remoteRef)
    if (-not $Force -and $hasRemoteRef -and $pendingDetails.Count -eq 0) {
      Write-Host "  本地已与 origin/main 同步，没有需要推送的提交。" -ForegroundColor Green
      return
    }

    $currentBranch = Get-CurrentBranch
    if ($currentBranch -ne "main") {
      Write-Host "  当前分支：$currentBranch（将推送到远端 main）" -ForegroundColor DarkGray
    }

    Write-Section "5/6 推送"
    Write-Host ("  仓库：{0}" -f $remoteUrl) -ForegroundColor DarkGray
    Write-Host ("  分支：{0} -> main" -f $currentBranch) -ForegroundColor DarkGray
    if ($pendingDetails.Count -gt 0) {
      Write-Host ("  待推送 {0} 个提交：" -f $pendingDetails.Count) -ForegroundColor DarkGray
      foreach ($commit in $pendingDetails) {
        Write-Host ("    {0}  {1}" -f $commit.Hash, $commit.Subject)
        Write-Host ("           {0} · {1}" -f $commit.Author, $commit.Date) -ForegroundColor DarkGray
      }
    } elseif (-not $hasRemoteRef) {
      Write-Host "  远端还没有 main 分支，将推送当前分支的全部提交。" -ForegroundColor DarkGray
    }

    if ($Force) {
      Write-Host "  正在强制推送（先用 --force-with-lease 保护远端新提交）..." -ForegroundColor Yellow
      Invoke-Git -Arguments @("push", "--force-with-lease", "-u", "origin", "${currentBranch}:main")
      if ($script:GitExitCode -ne 0) {
        Write-Host "  强制推送被拒绝：远端可能已有新提交（--force-with-lease 保护）。" -ForegroundColor Yellow
        $overwrite = Read-Host "确认丢弃远端最新提交并覆盖吗？输入 yes 继续，回车取消"
        if ($overwrite.Trim() -eq "yes") {
          Invoke-Git -Arguments @("push", "--force", "-u", "origin", "${currentBranch}:main")
        } else {
          Write-Host "已取消强制推送。" -ForegroundColor DarkGray
          return
        }
      }
    } else {
      Write-Host "  正在推送..." -ForegroundColor DarkGray
      Invoke-Git -Arguments @("push", "-u", "origin", "${currentBranch}:main")
    }

    if ($script:GitExitCode -eq 0) {
      Write-Section "6/6 结果"
      $remoteHeadAfter = Get-ShortRef "origin/main"
      if (-not [string]::IsNullOrWhiteSpace($remoteHeadBefore) -and -not [string]::IsNullOrWhiteSpace($remoteHeadAfter)) {
        Write-Host ("  origin/main：{0} → {1}" -f $remoteHeadBefore, $remoteHeadAfter) -ForegroundColor Green
      } elseif (-not [string]::IsNullOrWhiteSpace($remoteHeadAfter)) {
        Write-Host ("  origin/main：{0}" -f $remoteHeadAfter) -ForegroundColor Green
      }
      $sync = Get-SyncCounts
      if ($null -ne $sync) {
        Write-Host ("  同步状态：领先 {0} 个提交 / 落后 {1} 个提交" -f $sync.Ahead, $sync.Behind) -ForegroundColor Green
      }
      $worktreeChanges = Get-WorktreeChangeCount
      if ($worktreeChanges -eq 0) {
        Write-Host "  工作区：干净" -ForegroundColor Green
      } else {
        Write-Host ("  工作区：仍有 {0} 项未提交" -f $worktreeChanges) -ForegroundColor Yellow
      }
      if ($Force) {
        Write-Host "  ✔ 强制推送成功：$remoteUrl (main)" -ForegroundColor Green
      } else {
        Write-Host "  ✔ 推送成功：$remoteUrl (main)" -ForegroundColor Green
      }
      $totalStopwatch.Stop()
      Write-Host ("  总用时：{0:0.0}s" -f $totalStopwatch.Elapsed.TotalSeconds) -ForegroundColor DarkGray
      $script:MenuExitCode = 0
    } else {
      Set-MenuFailure -ExitCode $script:GitExitCode
      if ($Force) {
        Write-Host "  强制推送失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
      } else {
        Write-Host "  推送失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
        Write-Host "  常见原因：远端分支有你本地没有的新提交。可选择：" -ForegroundColor Yellow
        Write-Host "    · 选 5 强制覆盖远端（会丢弃远端提交，请先确认）" -ForegroundColor DarkGray
        Write-Host "    · 选 6 先拉取并整合远端改动，再回来推送" -ForegroundColor DarkGray
      }
    }
  } finally {
    $ErrorActionPreference = $prevErrorAction
  }
}

# 交互式拉取远端 main 分支：预览远端最新提交、支持 stash 暂存恢复与历史分叉策略选择。
function Pull-FromGitHub {
  $script:MenuExitCode = 0
  $prevErrorAction = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if (-not (Initialize-GitOrigin -RemoteUrl $script:DefaultRemoteUrl)) {
      Set-MenuFailure -ExitCode $script:GitExitCode
      return
    }
    $remoteUrl = Get-EffectiveRemoteUrl

    Write-Section "1/3 获取远端状态"
    Write-Host "  正在从 $remoteUrl 强制刷新远端引用（origin/main）..." -ForegroundColor DarkGray
    # 必须带显式 refspec，确保 git init 新建仓库或无 fetch 配置时也能真实刷新 refs/remotes/origin/main。
    Invoke-Git -Arguments @("fetch", "--prune", "origin", "+refs/heads/main:refs/remotes/origin/main")
    if ($script:GitExitCode -ne 0) {
      Write-Host "  获取远程分支失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
      Set-MenuFailure -ExitCode $script:GitExitCode
      return
    }

    $remoteHead = (& git rev-parse --verify "refs/remotes/origin/main" 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($remoteHead)) {
      Write-Host "  远程仓库尚未存在 main 分支，请先选 4 推送后再拉取。" -ForegroundColor Yellow
      return
    }

    $remoteShort = $remoteHead.Substring(0, [Math]::Min(7, $remoteHead.Length))
    $remoteSubject = (& git -c i18n.logOutputEncoding=utf-8 log -1 --pretty=%s origin/main 2>$null | Out-String).Trim()
    $remoteDate = (& git log -1 --date=format:"%Y-%m-%d %H:%M:%S" --pretty=%cd origin/main 2>$null | Out-String).Trim()
    $remoteDesc = if ([string]::IsNullOrWhiteSpace($remoteSubject)) { $remoteShort } else { "$remoteSubject（$remoteShort, $remoteDate）" }

    $beforeHead = (& git rev-parse --verify HEAD 2>$null | Out-String).Trim()
    $hasHead = ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($beforeHead))
    $statusLines = (& git status --porcelain 2>$null | Out-String).Trim()
    $isDirty = -not [string]::IsNullOrWhiteSpace($statusLines)

    if ($hasHead -and $beforeHead -eq $remoteHead) {
      Write-Host "  远程最新提交：$remoteDesc" -ForegroundColor Cyan
      if (-not $isDirty) {
        Write-Host "  ✔ 本地源码已是最新版本，无需更新。" -ForegroundColor Green
        return
      }
      Write-Host "  远程已是最新提交，但本地存在未提交改动：" -ForegroundColor Yellow
      & git status --short
      $discardChoice = Read-Host "输入 y 将本地改动还原为远程最新源码（清理多余未跟踪源码），直接回车保留本地改动"
      if ($discardChoice.Trim().ToLowerInvariant() -ne "y") {
        Write-Host "  已保留本地未提交改动。" -ForegroundColor DarkGray
        return
      }
      Invoke-Git -Arguments @("reset", "--hard", "origin/main")
      if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
      Invoke-Git -Arguments @("clean", "-fd")
      & git branch --set-upstream-to=origin/main main 2>$null | Out-Null
      Write-Host "  ✔ 已将本地工作区同步为远程最新源码。" -ForegroundColor Green
      return
    }

    Write-Section "2/3 确认并合并远端更新"
    Write-Host "  即将拉取远程仓库最新源码：$remoteDesc" -ForegroundColor Yellow
    if ($hasHead) {
      $previewLines = @(& git diff --name-status "$beforeHead..origin/main" 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
      if ($previewLines.Count -gt 0) {
        $pAdd = 0; $pMod = 0; $pDel = 0
        foreach ($pl in $previewLines) {
          switch ([string]$pl.Substring(0, 1)) {
            "A" { $pAdd++ }
            "M" { $pMod++ }
            "D" { $pDel++ }
            default { $pMod++ }
          }
        }
        Write-Host ("  预计变更 {0} 个文件：新增 {1} · 更新 {2} · 删除 {3}" -f $previewLines.Count, $pAdd, $pMod, $pDel) -ForegroundColor Cyan
      }
    }
    $confirmPull = Read-Host "是否确认拉取？[Y/n]（直接回车默认 y，输入 n 取消）"
    $normalizedConfirm = $confirmPull.Trim().ToLowerInvariant()
    if (-not ([string]::IsNullOrWhiteSpace($normalizedConfirm) -or $normalizedConfirm -eq "y" -or $normalizedConfirm -eq "yes")) {
      Write-Host "  已取消拉取。" -ForegroundColor DarkGray
      return
    }

    $stashed = $false
    if (-not $hasHead) {
      # 空历史目录对齐远端：强制检出 origin/main 并用 git clean -fd 清理远端已删除的旧源码（保留 .gitignore 中的 node_modules/.env/data）。
      Invoke-Git -Arguments @("checkout", "-f", "-B", "main", "origin/main")
      if ($script:GitExitCode -ne 0) {
        Write-Host "  切换并对齐 main 分支失败，退出码：$($script:GitExitCode)" -ForegroundColor Red
        Set-MenuFailure -ExitCode $script:GitExitCode
        return
      }
      Invoke-Git -Arguments @("clean", "-fd")
      & git branch --set-upstream-to=origin/main main 2>$null | Out-Null
    } else {
      if ($isDirty) {
        Write-Host "  检测到本地有未提交改动：" -ForegroundColor Yellow
        & git status --short
        Write-Host "    1. 暂存本地改动，拉取后再自动恢复（git stash + pull + pop）"
        Write-Host "    2. 放弃本地未提交改动，完全同步为远程最新源码（自动删除远端已删旧源码，保留 node_modules/.env/data）"
        Write-Host "    q. 取消拉取"
        $dirtyChoice = Read-Host "请选择处理方式"
        switch ($dirtyChoice.Trim().ToLowerInvariant()) {
          "1" {
            Invoke-Git -Arguments @("stash", "push", "-u", "-m", "ags-auto-stash-before-pull")
            if ($script:GitExitCode -ne 0) {
              Write-Host "  暂存本地改动失败，已取消拉取。" -ForegroundColor Red
              Set-MenuFailure -ExitCode $script:GitExitCode
              return
            }
            $stashed = $true
          }
          "2" {
            Invoke-Git -Arguments @("checkout", "-B", "main")
            if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
            Invoke-Git -Arguments @("reset", "--hard", "origin/main")
            if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
            Invoke-Git -Arguments @("clean", "-fd")
            if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
          }
          default {
            Write-Host "  已取消拉取。" -ForegroundColor DarkGray
            return
          }
        }
      }

      $afterDirtyReset = (& git rev-parse --verify HEAD 2>$null | Out-String).Trim()
      if ($afterDirtyReset -ne $remoteHead) {
        Invoke-Git -Arguments @("checkout", "-B", "main")
        if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
        Invoke-Git -Arguments @("merge", "--ff-only", "origin/main")
        if ($script:GitExitCode -ne 0) {
          Write-Host "  无法直接快进合并（本地与 GitHub 历史存在分叉或存在冲突的未跟踪文件）：" -ForegroundColor Yellow
          Write-Host "    1. 以 GitHub 远程最新源码为准对齐本地（reset --hard + clean -fd，自动删除旧源码，保留 node_modules/.env/data）"
          Write-Host "    2. 变基保留本地提交（git rebase origin/main）"
          Write-Host "    q. 取消"
          $divergeChoice = Read-Host "请选择合并策略"
          switch ($divergeChoice.Trim()) {
            "1" {
              Invoke-Git -Arguments @("reset", "--hard", "origin/main")
              if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
              Invoke-Git -Arguments @("clean", "-fd")
              if ($script:GitExitCode -ne 0) { Set-MenuFailure -ExitCode $script:GitExitCode; return }
            }
            "2" {
              Invoke-Git -Arguments @("rebase", "origin/main")
              if ($script:GitExitCode -ne 0) {
                Write-Host "  变基出现冲突，请手动解决或运行 git rebase --abort。" -ForegroundColor Red
                Set-MenuFailure -ExitCode $script:GitExitCode
                return
              }
            }
            default {
              Write-Host "  已取消拉取。" -ForegroundColor DarkGray
              if ($stashed) { & git stash pop 2>$null | Out-Null }
              return
            }
          }
        }
      }

      & git branch --set-upstream-to=origin/main main 2>$null | Out-Null

      if ($stashed) {
        Write-Host "  正在恢复暂存的本地改动..." -ForegroundColor Cyan
        Invoke-Git -Arguments @("stash", "pop")
        if ($script:GitExitCode -ne 0) {
          Write-Host "  源码已更新，但恢复暂存改动时发生冲突，请手动处理后清理 stash。" -ForegroundColor Yellow
        }
      }
    }

    Write-Section "3/3 拉取结果"
    $afterHead = (& git rev-parse --verify HEAD 2>$null | Out-String).Trim()
    $latestLog = (& git -c i18n.logOutputEncoding=utf-8 log -1 --oneline 2>$null | Out-String).Trim()
    Write-Host "  ✔ 拉取完成，当前版本：$latestLog" -ForegroundColor Green

    if ($hasHead -and $afterHead -and $beforeHead -ne $afterHead) {
      $appliedStatus = @(& git diff --name-status $beforeHead $afterHead 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
      if ($appliedStatus.Count -gt 0) {
        Write-Host ("  本次已同步 {0} 个文件变更（最多显示 15 条）：" -f $appliedStatus.Count) -ForegroundColor DarkGray
        $appliedStatus | Select-Object -First 15 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
        if ($appliedStatus.Count -gt 15) {
          Write-Host ("    …另有 {0} 项未展开" -f ($appliedStatus.Count - 15)) -ForegroundColor DarkGray
        }
      }
      $changedFiles = @(& git diff --name-only $beforeHead $afterHead 2>$null)
      if ($changedFiles -match "^(package\.json|pnpm-lock\.yaml)$") {
        Write-Host "  提示：检测到依赖清单有更新，建议运行菜单 1（安装依赖）。" -ForegroundColor Cyan
      }
      if ($changedFiles -contains "scripts/ags.ps1") {
        Write-Host "  提示：启动器脚本自身已更新，建议输入 0 退出后重新运行 ags.bat。" -ForegroundColor Yellow
      }
    }
  } finally {
    $ErrorActionPreference = $prevErrorAction
  }
}

# 启动 Web 前释放被本仓库旧进程占用的 24444 端口，避免端口冲突且绝不误杀其他程序。
function Stop-AgsWebListeners {
  $port = 24444
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) {
    Write-Host "端口 $port 空闲，直接启动。" -ForegroundColor DarkGray
    return
  }
  $processId = $conn.OwningProcess
  if (-not $processId) { return }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue
  $commandLine = $process.CommandLine
  if (-not $commandLine) { return }
  if ($commandLine -notmatch "ai-game-server" -and $commandLine -notmatch [regex]::Escape($repoRoot)) {
    Write-Host "端口 $port 被其他程序占用（PID $processId），未自动释放。" -ForegroundColor Yellow
    return
  }
  Write-Host "释放端口 $port：结束旧的 AI Game Server 进程（PID $processId）..." -ForegroundColor Cyan
  Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
}

# 运行全量工程门禁（check -> typecheck -> test -> probe:boot），任一步失败即中止。
function Invoke-AllGates {
  $steps = @(
    @{ Name = "1/4 工作区结构门禁 (pnpm check)"; Args = @("check") },
    @{ Name = "2/4 TypeScript 构建与类型检查 (pnpm typecheck)"; Args = @("typecheck") },
    @{ Name = "3/4 单元测试 (pnpm test)"; Args = @("test") },
    @{ Name = "4/4 Cordis 启动探针 (pnpm probe:boot)"; Args = @("probe:boot") }
  )

  foreach ($step in $steps) {
    Write-Section $step.Name
    Invoke-Pnpm -Arguments $step.Args
    if ($script:PnpmExitCode -ne 0) {
      Write-Host "门禁失败：$($step.Name)（退出码：$($script:PnpmExitCode)）" -ForegroundColor Red
      Set-MenuFailure $script:PnpmExitCode
      return
    }
  }

  Write-Host ""
  Write-Host "✔ 全部 4 项工程门禁均已通过！" -ForegroundColor Green
}

# 检测是否通过双击 ags.bat 在独立终端窗口启动，以便退出菜单时保留窗口不闪退。
function Test-LaunchedStandalone {
  try {
    $self = Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($self.ParentProcessId)" -ErrorAction Stop
    if ($parent.Name -ieq "cmd.exe") {
      $grand = Get-CimInstance Win32_Process -Filter "ProcessId=$($parent.ParentProcessId)" -ErrorAction SilentlyContinue
      if ($null -eq $grand -or $grand.Name -notin @("cmd.exe", "powershell.exe", "pwsh.exe")) {
        return $true
      }
    }
  } catch { }
  return $false
}

# 渲染控制台主菜单（含实时 Git 分支、上游同步状态与精确未提交文件数）。
function Show-Menu {
  $branch = ''
  $sync = '未设置上游'
  $dirty = 0
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $branch = Get-CurrentBranch
    $upstream = (& git rev-parse --abbrev-ref "$branch@{upstream}" 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($upstream)) {
      $counts = (& git rev-list --left-right --count "$upstream...$branch" 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($counts)) {
        $parts = $counts -split '\s+'
        if ([int]$parts[0] -eq 0 -and [int]$parts[1] -eq 0) {
          $sync = '已同步'
        } else {
          $sync = "落后 $($parts[0]) / 领先 $($parts[1])"
        }
      }
    }
    $dirty = @(& git status --porcelain --untracked-files=all 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }).Count
  } catch { } finally {
    $ErrorActionPreference = $prev
  }

  $line = '=' * 54
  Write-Host ""
  Write-Host $line -ForegroundColor DarkCyan
  Write-Host "  AI Game Server (Cordis) 控制台" -ForegroundColor Cyan
  Write-Host "  仓库：$repoRoot" -ForegroundColor DarkGray
  if ($branch -ne '') {
    $dirtyText = if ($dirty -gt 0) { " · 未提交 $dirty 项" } else { " · 工作区干净" }
    Write-Host "  分支：$branch · $sync$dirtyText" -ForegroundColor DarkGray
  }
  Write-Host $line -ForegroundColor DarkCyan
  Write-Host ""
  Write-Host "【依赖、运行与验收】" -ForegroundColor Yellow
  Write-Host "  1   安装 / 修复依赖（pnpm install，清理残留并补齐缺失包）"
  Write-Host "  2   启动本地 Web 面板（自动构建 → 释放 24444 → 打开浏览器）"
  Write-Host "  3   运行全量工程门禁（check + typecheck + test + probe:boot）"
  Write-Host ""
  Write-Host "【GitHub 同步 · yubboo/ai-game-server】" -ForegroundColor Yellow
  Write-Host "  4   安全提交并推送（6步明细：暂存汇总 → 安全扫描 → 提交 → 复检 → 推送 → 结果）"
  Write-Host "  5   强制推送到远端（--force-with-lease 保护，冲突需输入 yes 覆盖）"
  Write-Host "  6   拉取远端最新源码（远端预览 → 确认 → 自动 stash/分叉处理 → 结果提示）"
  Write-Host ""
  Write-Host "  0   退出菜单（双击打开时保留终端窗口）"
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
        Write-Host "✔ 依赖安装完成。" -ForegroundColor Green
      } else {
        Write-Host "依赖安装失败，退出码：$($script:PnpmExitCode)" -ForegroundColor Red
        Set-MenuFailure $script:PnpmExitCode
      }
    }
    "2" {
      $hostLib = Join-Path $repoRoot "packages/host/web-server/lib/index.js"
      $webDist = Join-Path $repoRoot "apps/web/dist/index.html"
      if (-not (Test-Path -LiteralPath $hostLib) -or -not (Test-Path -LiteralPath $webDist)) {
        Write-Host "正在构建宿主与 Web 面板产物..." -ForegroundColor Cyan
        Invoke-Pnpm -Arguments @("build")
        if ($script:PnpmExitCode -ne 0) {
          Write-Host "构建失败，退出码：$($script:PnpmExitCode)" -ForegroundColor Red
          Set-MenuFailure $script:PnpmExitCode
          return
        }
      }
      Stop-AgsWebListeners
      Write-Host "启动完成后会自动用默认浏览器打开 http://127.0.0.1:24444 。" -ForegroundColor DarkGray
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
        Write-Host "已退出菜单，终端窗口已保留（输入 exit 关闭）。" -ForegroundColor DarkGray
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

# 交互主循环：单个动作异常不会让窗口闪退。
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
