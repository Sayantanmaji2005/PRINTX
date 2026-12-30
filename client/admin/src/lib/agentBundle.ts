import JSZip from 'jszip';

export async function downloadAgentZip(shop: { name: string; slug: string }) {
  const zip = new JSZip();

  const configJson = JSON.stringify(
    {
      serverUrl: 'https://printx-cib8.onrender.com',
      shopSlug: shop.slug,
      agentName: `${shop.name} Counter PC`,
      pollIntervalMs: 1200,
      heartbeatIntervalMs: 10000,
      autoPrint: true,
      preferredPrinter: '',
      openUi: true,
    },
    null,
    2
  );

  const startBat = `@echo off
title PrintX Shop Printer Agent - Live Hardware Bridge
color 0B
cls
cd /d "%~dp0"

echo ======================================================================
echo             PRINTX AUTOMATED PRINTER CONNECTOR AGENT
echo                  Shop: ${shop.name}
echo                   Zero Setup - Auto Hardware Bridge
echo ======================================================================
echo.

:: Clean up any duplicate stale agent processes (both Node.js and PowerShell)
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"(name = 'powershell.exe' and CommandLine like '%%agent.ps1%%') or (name = 'node.exe' and CommandLine like '%%agent.js%%')\\" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue" >nul 2>nul

where node >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    if exist "%~dp0agent.js" (
        echo [LAUNCH] Node.js runtime detected. Starting high-speed engine...
        node "%~dp0agent.js"
        goto restart_prompt
    )
)

:loop
echo [LAUNCH] Starting native Windows printer hardware bridge...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0agent.ps1"

:restart_prompt
echo.
echo [AGENT NOTICE] Agent process stopped. Restarting in 3 seconds...
timeout /t 3 /nobreak >nul
cls
goto loop
`;
  const agentPs1 = `# =====================================================================
#             PRINTX SHOP NATIVE DESKTOP PRINTER AGENT
# =====================================================================

$Host.UI.RawUI.WindowTitle = "PrintX Shop Printer Agent"

Clear-Host
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "          PRINTX PRINTER STATION v2.1 (NATIVE)                  " -ForegroundColor Cyan
Write-Host "          Automated Hardware Spooler - Virtual Blocked          " -ForegroundColor Cyan
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$configPath = Join-Path $scriptDir "config.json"
$tempDir = Join-Path $scriptDir "temp_jobs"
$sumatraExe = Join-Path $scriptDir "SumatraPDF.exe"
if (-not (Test-Path $sumatraExe)) {
    foreach ($cand in @(
        (Join-Path $env:ProgramFiles "SumatraPDF\\SumatraPDF.exe"),
        (Join-Path \${env:ProgramFiles(x86)} "SumatraPDF\\SumatraPDF.exe"),
        (Join-Path $env:LOCALAPPDATA "SumatraPDF\\SumatraPDF.exe"),
        (Join-Path $env:USERPROFILE "OneDrive\\Desktop\\PRINTX\\agent\\SumatraPDF.exe"),
        (Join-Path $env:USERPROFILE "Desktop\\PRINTX\\agent\\SumatraPDF.exe")
    )) {
        if ($cand -and (Test-Path $cand)) { $sumatraExe = $cand; break }
    }
}
if (-not (Test-Path $sumatraExe)) {
    try {
        Write-Host "[SETUP] Downloading PDF engine (SumatraPDF.exe)..." -ForegroundColor Cyan
        $tmpExe = $sumatraExe + ".tmp"
        Invoke-WebRequest -Uri ($serverUrl + "/api/agent/tools/sumatrapdf") -OutFile $tmpExe -TimeoutSec 45
        if ((Test-Path $tmpExe) -and ((Get-Item $tmpExe).Length -gt 1000000)) {
            Move-Item $tmpExe $sumatraExe -Force
            Write-Host "[SETUP] SumatraPDF.exe installed!" -ForegroundColor Green
        }
    } catch {}
}

if (-not (Test-Path $tempDir)) {
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
}

# 1. Load Configuration
$serverUrl = "https://printx-cib8.onrender.com"
$shopSlug = "${shop.slug}"
$agentName = "${shop.name} Counter PC"
$pollIntervalSec = 1
$heartbeatIntervalSec = 10
$autoPrint = $true
$preferredPrinter = ""

if (Test-Path $configPath) {
    try {
        $rawConfig = Get-Content $configPath -Raw | ConvertFrom-Json
        if ($rawConfig.serverUrl) { $serverUrl = $rawConfig.serverUrl.TrimEnd('/') }
        if ($rawConfig.shopSlug) { $shopSlug = $rawConfig.shopSlug }
        if ($rawConfig.agentName) { $agentName = $rawConfig.agentName }
        if ($rawConfig.preferredPrinter) { $preferredPrinter = $rawConfig.preferredPrinter }
    } catch {
        Write-Host "[WARNING] Could not parse config.json, using defaults." -ForegroundColor Yellow
    }
}

Write-Host ("[SERVER] Connecting to : " + $serverUrl) -ForegroundColor Green
Write-Host ("[SHOP]   Shop Slug     : " + $shopSlug) -ForegroundColor Green
Write-Host ("[AGENT]  Agent Name    : " + $agentName) -ForegroundColor Green
Write-Host ""

function Test-VirtualPrinter([string]$name) {
    if (-not $name) { return $false }
    return ($name -match '(?i)(microsoft\\s+print\\s+to\\s+pdf|microsoft\\s+xps|onenote|send\\s+to\\s+onenote|^fax$|adobe\\s+pdf|foxit.*pdf|cutepdf|bullzip|pdfcreator|nitro.*pdf|anydesk)')
}

function Select-BestPhysicalPrinter($printers, [string]$preferredName) {
    $physical = @($printers | Where-Object { -not (Test-VirtualPrinter $_.name) })
    if (-not [string]::IsNullOrWhiteSpace($preferredName)) {
        $prefTrim = $preferredName.Trim()
        $matched = $physical | Where-Object { $_.name -ieq $prefTrim } | Select-Object -First 1
        if ($matched) { return $matched.name }
        if (-not (Test-VirtualPrinter $prefTrim)) { return $prefTrim }
    }
    $chosen = $physical | Where-Object { $_.isDefault -and $_.isOnline } | Select-Object -First 1
    if (-not $chosen) { $chosen = $physical | Where-Object { $_.isOnline } | Select-Object -First 1 }
    if (-not $chosen) { $chosen = $physical | Where-Object { $_.isDefault } | Select-Object -First 1 }
    if (-not $chosen) { $chosen = $physical | Select-Object -First 1 }
    if ($chosen) { return $chosen.name }
    return ""
}

# 2. Function to detect physical printers
function Get-ShopPrinters {
    $list = @()
    try {
        $printers = Get-CimInstance Win32_Printer -ErrorAction Stop | Select-Object Name, DriverName, Default, WorkOffline
        foreach ($p in $printers) {
            $list += @{
                name = $p.Name
                driverName = if ($p.DriverName) { $p.DriverName } else { "Standard Driver" }
                isDefault = [bool]$p.Default
                isOnline = -not [bool]$p.WorkOffline
            }
        }
    } catch {}
    if ($list.Count -eq 0) {
        try {
            Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
            $pd = New-Object System.Drawing.Printing.PrintDocument
            $winDef = $pd.PrinterSettings.PrinterName
            foreach ($n in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {
                $list += @{
                    name = $n
                    driverName = "Windows Driver"
                    isDefault = ($n -eq $winDef)
                    isOnline = $true
                }
            }
        } catch {}
    }
    if ($list.Count -eq 0) {
        $list += @{
            name = "Default Local Printer"
            driverName = "Generic Driver"
            isDefault = $true
            isOnline = $true
        }
    }
    return $list
}

$activePrinters = Get-ShopPrinters
$defaultPrinter = Select-BestPhysicalPrinter $activePrinters $preferredPrinter
Write-Host ("[HARDWARE] Detected Printers (" + $activePrinters.Count + "):") -ForegroundColor Yellow
$idx = 1
foreach ($p in $activePrinters) {
    $tag = if ($p.isOnline) { "ONLINE" } else { "OFFLINE" }
    $def = if ($p.name -eq $defaultPrinter) { " (DEFAULT / ACTIVE)" } else { "" }
    $virt = if (Test-VirtualPrinter $p.name) { " [VIRTUAL - SKIPPED]" } else { "" }
    $color = if (Test-VirtualPrinter $p.name) { [ConsoleColor]::DarkGray } elseif ($p.isOnline) { [ConsoleColor]::White } else { [ConsoleColor]::DarkYellow }
    Write-Host ("   " + $idx + ". [" + $tag + "] " + $p.name + $def + $virt) -ForegroundColor $color
    $idx++
}

if ([string]::IsNullOrWhiteSpace($defaultPrinter)) {
    Write-Host ""
    Write-Host "[WARNING] No physical printer selected! Please connect your Canon/Epson/HP printer." -ForegroundColor Red
}

$targetObj = $activePrinters | Where-Object { $_.name -eq $defaultPrinter } | Select-Object -First 1
if ($targetObj -and -not $targetObj.isOnline) {
    Write-Host ""
    Write-Host ("[WARNING] '" + $defaultPrinter + "' is marked OFFLINE in Windows.") -ForegroundColor Yellow
    Write-Host "          Please verify printer power and USB connection." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "[STATUS] Agent is connected and listening for print jobs..." -ForegroundColor Green
Write-Host "         (Keep this window open during shop working hours)" -ForegroundColor Gray
Write-Host ""

# 3. Heartbeat Function
function Send-Heartbeat {
    try {
        $currentPrinters = Get-ShopPrinters
        $body = @{
            shopSlug = $shopSlug
            agentName = $agentName
            hostname = $env:COMPUTERNAME
            ipAddress = "127.0.0.1"
            version = "1.0.0"
            printers = $currentPrinters
        } | ConvertTo-Json -Depth 4

        Invoke-RestMethod -Uri ($serverUrl + "/api/agent/heartbeat") -Method Post -Body $body -ContentType "application/json" -TimeoutSec 10 -ErrorAction SilentlyContinue | Out-Null
    } catch {
        # Retry on next cycle
    }
}

function Expand-PageRange([string]$rawRange, [int]$totalPages) {
    $clean = if ($rawRange) { ($rawRange -replace '\\s+', '').ToLower() } else { "all" }
    if ($totalPages -le 0) { return @() }
    if ($clean -eq "" -or $clean -eq "all") { return @(1..$totalPages) }
    if ($clean -eq "odd") { return @(1..$totalPages | Where-Object { $_ % 2 -eq 1 }) }
    if ($clean -eq "even") { return @(1..$totalPages | Where-Object { $_ % 2 -eq 0 }) }
    $set = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($part in ($clean -split ',')) {
        if ($part -match '^(\\d+)-(\\d+)$') {
            $a = [int]$matches[1]; $b = [int]$matches[2]
            $lo = [Math]::Max(1, [Math]::Min($a, $b))
            $hi = [Math]::Min($totalPages, [Math]::Max($a, $b))
            for ($p = $lo; $p -le $hi; $p++) { [void]$set.Add($p) }
        } elseif ($part -match '^\\d+$') {
            $n = [int]$part
            if ($n -ge 1 -and $n -le $totalPages) { [void]$set.Add($n) }
        }
    }
    return @($set | Sort-Object)
}

function Compress-PageNumbers([int[]]$nums) {
    if (-not $nums -or $nums.Count -eq 0) { return "" }
    $sorted = @($nums | Sort-Object -Unique)
    $parts = @()
    $start = $sorted[0]; $prev = $sorted[0]
    for ($i = 1; $i -lt $sorted.Count; $i++) {
        if ($sorted[$i] -eq ($prev + 1)) {
            $prev = $sorted[$i]
        } else {
            $parts += if ($start -eq $prev) { "$start" } else { "$start-$prev" }
            $start = $sorted[$i]; $prev = $sorted[$i]
        }
    }
    $parts += if ($start -eq $prev) { "$start" } else { "$start-$prev" }
    return ($parts -join ",")
}

function Test-ManualDuplexPrinter([string]$printerName) {
    if (-not $printerName) { return $false }
    if ($printerName -match '(?i)(canon\\s*(g[1-4]\\d{3}|pixma\\s*g|e[45]\\d{2}|mg2\\d{3}|ip\\d{4})|hp\\s*(deskjet\\s*[12]|ink\\s*tank\\s*[34])|epson\\s*(l[1-5]\\d{2}|ecotank\\s*l[1-3]))') {
        return $true
    }
    try {
        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
        $ps = New-Object System.Drawing.Printing.PrinterSettings
        $ps.PrinterName = $printerName
        if (-not $ps.CanDuplex) { return $true }
    } catch {}
    return $false
}

function Request-ManualFlip([string]$message) {
    try { [console]::beep(900, 220); Start-Sleep -Milliseconds 120; [console]::beep(1150, 260) } catch {}
    Write-Host ""
    Write-Host "================ MANUAL BOTH-SIDE PRINT ================" -ForegroundColor Yellow
    Write-Host $message -ForegroundColor White
    Write-Host "========================================================" -ForegroundColor Yellow
    if ([Environment]::UserInteractive) {
        try {
            Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
            [System.Windows.Forms.MessageBox]::Show(
                ($message + "\`r\`n\`r\`nFlip the printed pages, place them back in the paper tray, then click OK to print Side 2."),
                "PrintX Both-Side Print - Flip Paper",
                [System.Windows.Forms.MessageBoxButtons]::OK,
                [System.Windows.Forms.MessageBoxIcon]::Information,
                [System.Windows.Forms.MessageBoxDefaultButton]::Button1,
                [System.Windows.Forms.MessageBoxOptions]::DefaultDesktopOnly
            ) | Out-Null
            return
        } catch {
            Read-Host "Flip pages & reload paper tray, then press ENTER to print Side 2" | Out-Null
        }
    } else {
        Start-Sleep -Seconds 20
    }
}

function Get-PdfPageCountSafe([string]$pdfPath, $printConfig) {
    if ($printConfig -and $printConfig.totalPages -and ([int]$printConfig.totalPages -gt 0)) {
        return [int]$printConfig.totalPages
    }
    if ($printConfig -and $printConfig.pageCount -and ([int]$printConfig.pageCount -gt 0)) {
        return [int]$printConfig.pageCount
    }
    try {
        $bytes = [System.IO.File]::ReadAllBytes($pdfPath)
        $text = [System.Text.Encoding]::ASCII.GetString($bytes)
        $pageMatches = [regex]::Matches($text, '/Type\\s*/Page(?![sS])\\b')
        if ($pageMatches.Count -gt 0) { return $pageMatches.Count }
        $countMatches = [regex]::Matches($text, '/Count\\s+(\\d+)')
        $maxCount = 0
        foreach ($m in $countMatches) {
            $c = [int]$m.Groups[1].Value
            if ($c -gt $maxCount) { $maxCount = $c }
        }
        return $maxCount
    } catch {
        return 0
    }
}

# 4. Silent Print Spooling Function
function Invoke-SilentPrint([string]$filePath, [string]$printerName, $printConfig) {
    if ([string]::IsNullOrWhiteSpace($printerName) -or (Test-VirtualPrinter $printerName)) {
        $rePicked = Select-BestPhysicalPrinter (Get-ShopPrinters) $preferredPrinter
        if ([string]::IsNullOrWhiteSpace($rePicked) -or (Test-VirtualPrinter $rePicked)) {
            throw ("No physical hardware printer available (refusing virtual printer '" + $printerName + "').")
        }
        $printerName = $rePicked
    }
    $copies = if ($printConfig.copies) { [int]$printConfig.copies } else { 1 }
    $mode = if ($printConfig.colorMode) { $printConfig.colorMode } else { "BW" }
    $side = if ($printConfig.printSide) { $printConfig.printSide.ToString().ToUpper() } else { "SINGLE" }
    $rawOrient = if ($printConfig.orientation) { $printConfig.orientation.ToString().ToUpper() } else { "AUTO" }
    $detectedOrient = if ($printConfig.detectedOrientation) { $printConfig.detectedOrientation.ToString().ToUpper() } else { "PORTRAIT" }
    $notesStr = if ($printConfig.notes) { $printConfig.notes.ToString() } else { "" }
    $scaleMode = if ($notesStr -match 'ActualSize') { "noscale" } elseif ($notesStr -match 'ShrinkFit') { "shrink" } else { "fit" }
    $rawPageRange = if ($printConfig.pageRange) { ($printConfig.pageRange.ToString() -replace '\\s+', '') } else { "all" }
    $hasSpecificPages = ($rawPageRange -ne "" -and $rawPageRange.ToLower() -ne "all" -and $rawPageRange -match '^([0-9,\\-]+|odd|even)$')
    $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
    $cleanPath = (Resolve-Path $filePath).Path
    $isManualDuplex = Test-ManualDuplexPrinter $printerName
    
    # Auto-recover printer to ONLINE if Windows marked it offline
    try {
        $wmiPrn = Get-WmiObject -Class Win32_Printer -Filter "Name='$printerName'" -ErrorAction SilentlyContinue
        if ($wmiPrn -and $wmiPrn.WorkOffline) {
            $wmiPrn.WorkOffline = $false
            $wmiPrn.Put() | Out-Null
        }
    } catch {}

    $pageLabel = if ($hasSpecificPages) { $rawPageRange } else { "ALL" }
    Write-Host ("[PRINT] Spooling to: " + $printerName + " (Copies: " + $copies + ", Mode: " + $mode + ", Duplex: " + $side + ", Orientation: " + $rawOrient + ", Scale: " + $scaleMode + ", Pages: " + $pageLabel + ")") -ForegroundColor Cyan

    # A. If Image (.jpg, .jpeg, .png, .bmp, .webp, .gif, .tif, .tiff), use Native .NET PrintDocument
    if ($ext -in @('.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tif', '.tiff', '.webp')) {
        try {
            Add-Type -AssemblyName System.Drawing
            $isColorBool = ($mode -ne "BW" -and $mode -ne "MONOCHROME")

            $script:printTargetImage = [System.Drawing.Image]::FromFile($cleanPath)
            try {
                $orientProp = $script:printTargetImage.PropertyItems | Where-Object { $_.Id -eq 0x0112 } | Select-Object -First 1
                if ($orientProp -and $orientProp.Value.Length -ge 2) {
                    $ov = [BitConverter]::ToUInt16($orientProp.Value, 0)
                    if ($ov -eq 6) { $script:printTargetImage.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone) }
                    elseif ($ov -eq 3) { $script:printTargetImage.RotateFlip([System.Drawing.RotateFlipType]::Rotate180FlipNone) }
                    elseif ($ov -eq 8) { $script:printTargetImage.RotateFlip([System.Drawing.RotateFlipType]::Rotate270FlipNone) }
                }
            } catch {}

            if ($rawOrient -eq "LANDSCAPE") {
                $script:wantLandscape = $true
            } elseif ($rawOrient -eq "PORTRAIT") {
                $script:wantLandscape = $false
            } else {
                $script:wantLandscape = ($script:printTargetImage.Width -gt $script:printTargetImage.Height)
            }
            $script:wantColorPrint = $isColorBool

            $runImagePrint = {
                param([int]$pageEmitCount, [int]$driverCopies, [System.Drawing.Printing.Duplex]$duplexMode)
                $printDoc = New-Object System.Drawing.Printing.PrintDocument
                $printDoc.PrinterSettings.PrinterName = $printerName
                $printDoc.PrinterSettings.Copies = $driverCopies
                $printDoc.PrinterSettings.Duplex = $duplexMode
                $printDoc.DefaultPageSettings.Color = $isColorBool
                $printDoc.DefaultPageSettings.Landscape = $script:wantLandscape
                $printDoc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12)
                $printDoc.PrinterSettings.DefaultPageSettings.Color = $isColorBool
                $printDoc.PrinterSettings.DefaultPageSettings.Landscape = $script:wantLandscape
                $printDoc.PrinterSettings.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12)

                $script:imgPagesRemaining = $pageEmitCount

                $printDoc.add_QueryPageSettings({
                    param($src, $e)
                    $e.PageSettings.Landscape = $script:wantLandscape
                    $e.PageSettings.Color = $script:wantColorPrint
                    $e.PageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12)
                })

                $printDoc.add_PrintPage({
                    param($src, $e)
                    if ($script:printTargetImage) {
                        $bounds = $e.MarginBounds
                        if ($script:wantLandscape -and $bounds.Height -gt $bounds.Width -and $script:printTargetImage.Width -gt $script:printTargetImage.Height) {
                            $script:printTargetImage.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone)
                        } elseif (-not $script:wantLandscape -and $bounds.Width -gt $bounds.Height -and $script:printTargetImage.Height -gt $script:printTargetImage.Width) {
                            $script:printTargetImage.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone)
                        }
                        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                        $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                        $imgW = $script:printTargetImage.Width
                        $imgH = $script:printTargetImage.Height
                        $scale = [Math]::Min($bounds.Width / $imgW, $bounds.Height / $imgH)
                        $w = [int]($imgW * $scale)
                        $h = [int]($imgH * $scale)
                        $x = $bounds.X + [int](($bounds.Width - $w) / 2)
                        $y = $bounds.Y + [int](($bounds.Height - $h) / 2)
                        $e.Graphics.DrawImage($script:printTargetImage, $x, $y, $w, $h)
                    }
                    $script:imgPagesRemaining--
                    $e.HasMorePages = ($script:imgPagesRemaining -gt 0)
                })

                $printDoc.Print()
                $printDoc.Dispose()
            }

            if ($side -eq "DOUBLE" -and $copies -ge 2) {
                if ($isManualDuplex) {
                    $frontCopies = [int][Math]::Ceiling($copies / 2.0)
                    $backCopies = [int][Math]::Floor($copies / 2.0)
                    Write-Host ("[DUPLEX] Manual-duplex printer detected ($printerName). Printing $frontCopies front copy(s) first...") -ForegroundColor Yellow
                    & $runImagePrint $frontCopies 1 ([System.Drawing.Printing.Duplex]::Simplex)
                    if ($backCopies -gt 0) {
                        Request-ManualFlip ("Side 1 printed ($frontCopies page(s)). Flip sheet(s) & reload tray to print Side 2 ($backCopies page(s)).")
                        & $runImagePrint $backCopies 1 ([System.Drawing.Printing.Duplex]::Simplex)
                    }
                } else {
                    $hwDuplex = if ($script:wantLandscape) { [System.Drawing.Printing.Duplex]::Horizontal } else { [System.Drawing.Printing.Duplex]::Vertical }
                    & $runImagePrint $copies 1 $hwDuplex
                }
            } else {
                & $runImagePrint 1 $copies ([System.Drawing.Printing.Duplex]::Simplex)
            }

            if ($script:printTargetImage) {
                $script:printTargetImage.Dispose()
                $script:printTargetImage = $null
            }
            Write-Host ("   [SUCCESS] Image successfully spooled to " + $printerName + "!") -ForegroundColor Green
            return
        } catch {
            Write-Host ("[NOTICE] Image print fallback: " + $_.Exception.Message) -ForegroundColor DarkYellow
            try {
                Start-Process -FilePath "mspaint.exe" -ArgumentList "/pt \`"$cleanPath\`" \`"$printerName\`"" -Wait -WindowStyle Hidden
                Write-Host "   [SUCCESS] Image printed via system Paint engine." -ForegroundColor Green
                return
            } catch {
                Write-Host ("[ERROR] Image spool error: " + $_.Exception.Message) -ForegroundColor Red
                return
            }
        }
    }

    # B. If PDF and SumatraPDF exists locally, use silent high-speed engine
    if (Test-Path $sumatraExe) {
        try {
            $effectivePdfOrient = if ($rawOrient -eq "AUTO") { $detectedOrient } else { $rawOrient }
            $colorSetting = if ($mode -eq "COLOR") { "color" } else { "monochrome" }
            $orientArg = if ($effectivePdfOrient -eq "LANDSCAPE") { ",landscape" } elseif ($effectivePdfOrient -eq "PORTRAIT") { ",portrait" } else { "" }
            $copiesArg = if ($copies -gt 1) { "," + $copies + "x" } else { "" }

            if ($side -eq "DOUBLE" -and $isManualDuplex) {
                $totalPages = Get-PdfPageCountSafe $cleanPath $printConfig
                $selectedPages = Expand-PageRange $rawPageRange $totalPages
                if ($selectedPages.Count -ge 2) {
                    $frontPages = @(); $backPages = @()
                    for ($idx = 0; $idx -lt $selectedPages.Count; $idx++) {
                        if ($idx % 2 -eq 0) { $frontPages += $selectedPages[$idx] } else { $backPages += $selectedPages[$idx] }
                    }
                    $frontRange = Compress-PageNumbers $frontPages
                    $backRange = Compress-PageNumbers $backPages
                    Write-Host ("[DUPLEX] Manual-duplex printer ($printerName) Pass 1: Side 1 pages [$frontRange]") -ForegroundColor Yellow
                    $frontSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + "," + $frontRange
                    Start-Process -FilePath $sumatraExe -ArgumentList "-print-to \`"$printerName\`" -print-settings \`"$frontSettings\`" -silent \`"$cleanPath\`"" -Wait -WindowStyle Hidden
                    if ($backRange) {
                        Request-ManualFlip ("Side 1 printed (Pages: $frontRange). Flip printed stack & put back in tray for Side 2 (Pages: $backRange).")
                        Write-Host ("[DUPLEX] Manual-duplex Pass 2: Side 2 pages [$backRange]") -ForegroundColor Yellow
                        $backSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + "," + $backRange
                        Start-Process -FilePath $sumatraExe -ArgumentList "-print-to \`"$printerName\`" -print-settings \`"$backSettings\`" -silent \`"$cleanPath\`"" -Wait -WindowStyle Hidden
                    }
                    Write-Host "   [SUCCESS] PDF both-side manual duplex print completed." -ForegroundColor Green
                    return
                } elseif ($totalPages -eq 0 -and (-not $hasSpecificPages)) {
                    Write-Host ("[DUPLEX] Manual-duplex printer ($printerName) Pass 1: Odd pages") -ForegroundColor Yellow
                    $frontSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + ",odd"
                    Start-Process -FilePath $sumatraExe -ArgumentList "-print-to \`"$printerName\`" -print-settings \`"$frontSettings\`" -silent \`"$cleanPath\`"" -Wait -WindowStyle Hidden
                    Request-ManualFlip "Odd pages printed. Flip printed stack & reload tray for Even pages."
                    Write-Host ("[DUPLEX] Manual-duplex Pass 2: Even pages") -ForegroundColor Yellow
                    $backSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + ",even"
                    Start-Process -FilePath $sumatraExe -ArgumentList "-print-to \`"$printerName\`" -print-settings \`"$backSettings\`" -silent \`"$cleanPath\`"" -Wait -WindowStyle Hidden
                    Write-Host "   [SUCCESS] PDF both-side manual duplex print completed." -ForegroundColor Green
                    return
                }
            }

            $duplexSetting = if ($side -eq "DOUBLE") {
                if ($effectivePdfOrient -eq "LANDSCAPE") { "duplexshort" } else { "duplexlong" }
            } else {
                "simplex"
            }
            $settings = $colorSetting + "," + $duplexSetting + "," + $scaleMode + $orientArg + $copiesArg
            if ($hasSpecificPages) { $settings += "," + $rawPageRange.ToLower() }

            Start-Process -FilePath $sumatraExe -ArgumentList "-print-to \`"$printerName\`" -print-settings \`"$settings\`" -silent \`"$cleanPath\`"" -Wait -WindowStyle Hidden
            Write-Host "   [SUCCESS] PDF print spooled successfully via engine." -ForegroundColor Green
            return
        } catch {
            Write-Host ("[WARNING] SumatraPDF notice: " + $_.Exception.Message) -ForegroundColor Yellow
        }
    }

    # C. Standard Windows Shell PrintTo fallback
    try {
        Start-Process -FilePath $cleanPath -Verb PrintTo -ArgumentList "\`"$printerName\`"" -PassThru -WindowStyle Hidden | Out-Null
        Write-Host "   [SUCCESS] Document sent to Windows print spooler." -ForegroundColor Green
    } catch {
        Write-Host ("[ERROR] Failed to spool print: " + $_.Exception.Message) -ForegroundColor Red
    }
}

Send-Heartbeat
$lastHeartbeat = [DateTime]::UtcNow
$processedJobs = @{}

# 5. Main Loop
while ($true) {
    try {
        if (([DateTime]::UtcNow - $lastHeartbeat).TotalSeconds -ge $heartbeatIntervalSec) {
            Send-Heartbeat
            $lastHeartbeat = [DateTime]::UtcNow
        }

        $encodedSlug = [System.Uri]::EscapeDataString($shopSlug)
        $jobsResponse = Invoke-RestMethod -Uri ($serverUrl + "/api/agent/jobs?shopSlug=" + $encodedSlug) -Method Get -TimeoutSec 8 -ErrorAction SilentlyContinue

        $jobs = if ($jobsResponse.data) { $jobsResponse.data } else { $jobsResponse }

        if ($jobs -and ($jobs -is [System.Array] -or $jobs.orderNumber)) {
            $jobList = if ($jobs -is [System.Array]) { $jobs } else { @($jobs) }

            foreach ($job in $jobList) {
                if ($job.orderNumber -and -not $processedJobs.ContainsKey($job.orderNumber)) {
                    $processedJobs[$job.orderNumber] = $true

                    Write-Host ""
                    Write-Host "======================================================" -ForegroundColor Magenta
                    Write-Host ("[NEW ORDER] Paid Job Received: " + $job.orderNumber) -ForegroundColor Yellow
                    Write-Host ("[DOCUMENT]  " + $job.documentName) -ForegroundColor White
                    Write-Host ("[CONFIG]    " + $job.config.copies + " Copies | " + $job.config.colorMode + " | " + $job.config.printSide) -ForegroundColor Gray
                    Write-Host "======================================================" -ForegroundColor Magenta

                    try {
                        $statusBody = @{
                            orderNumber = $job.orderNumber
                            status = "PRINTING"
                            printerName = $defaultPrinter
                        } | ConvertTo-Json
                        Invoke-RestMethod -Uri ($serverUrl + "/api/agent/jobs/status") -Method Post -Body $statusBody -ContentType "application/json" -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null

                        $localFile = Join-Path $tempDir ($job.orderNumber + "_" + $job.fileKey)
                        Write-Host "[DOWNLOAD] Fetching customer document..." -ForegroundColor Cyan
                        
                        $downloadUri = if ($job.downloadUrl.StartsWith("http")) { $job.downloadUrl } else { $serverUrl + $job.downloadUrl }
                        Invoke-WebRequest -Uri $downloadUri -OutFile $localFile -TimeoutSec 30

                        if ($autoPrint) {
                            Invoke-SilentPrint -filePath $localFile -printerName $defaultPrinter -printConfig $job.config
                        }

                        $doneBody = @{
                            orderNumber = $job.orderNumber
                            status = "PRINTED"
                            printerName = $defaultPrinter
                        } | ConvertTo-Json
                        Invoke-RestMethod -Uri ($serverUrl + "/api/agent/jobs/status") -Method Post -Body $doneBody -ContentType "application/json" -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null

                        Write-Host ("[SUCCESS] Order " + $job.orderNumber + " print sent to printer!") -ForegroundColor Green
                        Write-Host ""
                    } catch {
                        Write-Host ("[ERROR] Processing order " + $job.orderNumber + ": " + $_.Exception.Message) -ForegroundColor Red
                    }
                }
            }
        }
    } catch {
        # Keep loop running continuously
    }

    Start-Sleep -Seconds $pollIntervalSec
}
`;
  const agentJs = `/**
 * PrintX Printer Station v2.0
 * Desktop Hardware Spooler + Local Control Panel App
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { exec, spawn } = require('child_process');
const os = require('os');
const readline = require('readline');

const AGENT_VERSION = '2.1.0';
const configPath = path.join(__dirname, 'config.json');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 30000 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 30000 });

let config = {
  serverUrl: process.env.SERVER_URL || 'https://printx-cib8.onrender.com',
  shopSlug: '${shop.slug}',
  agentName: '${shop.name} Counter PC',
  pollIntervalMs: 1200,
  heartbeatIntervalMs: 10000,
  autoPrint: true,
  preferredPrinter: '',
  manualDuplex: undefined,
  openUi: true,
};

if (fs.existsSync(configPath)) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    config = { ...config, ...JSON.parse(raw) };
  } catch (err) {
    console.error('Could not parse config.json, using defaults.');
  }
}

function saveConfig() {
  try {
    const toWrite = {
      serverUrl: config.serverUrl,
      shopSlug: config.shopSlug,
      agentName: config.agentName,
      pollIntervalMs: config.pollIntervalMs,
      heartbeatIntervalMs: config.heartbeatIntervalMs,
      autoPrint: config.autoPrint,
      preferredPrinter: config.preferredPrinter || '',
      ...(config.manualDuplex !== undefined ? { manualDuplex: Boolean(config.manualDuplex) } : {}),
    };
    fs.writeFileSync(configPath, JSON.stringify(toWrite, null, 2), 'utf8');
  } catch (err) {
    addLog('warn', 'Could not save config.json: ' + err.message);
  }
}

const TEMP_DIR = path.join(__dirname, 'temp_jobs');
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

let activePrinters = [];
let defaultPrinterName = '';
const processingJobs = new Set();
const jobHistory = [];
const activityLogs = [];
let serverConnected = false;
let lastHeartbeatAt = null;
let lastPollLatencyMs = 0;
let isPollingJobs = false;
let uiPort = 4321;
let pendingFlipState = null;
const sseClients = new Set();

function getSnapshot() {
  const manualDuplexMode = config.manualDuplex !== undefined ? Boolean(config.manualDuplex) : isManualDuplexPrinter(defaultPrinterName);
  return {
    version: AGENT_VERSION,
    shopSlug: config.shopSlug,
    agentName: config.agentName,
    serverUrl: config.serverUrl,
    autoPrint: Boolean(config.autoPrint),
    pollIntervalMs: config.pollIntervalMs,
    lastPollLatencyMs,
    printers: activePrinters,
    activePrinter: defaultPrinterName,
    manualDuplexMode,
    serverConnected,
    lastHeartbeatAt,
    pendingFlip: pendingFlipState
      ? { orderNumber: pendingFlipState.orderNumber, message: pendingFlipState.message, startedAt: pendingFlipState.startedAt }
      : null,
    jobs: jobHistory.map((j) => ({ ...j, canReprint: Boolean(j.localFilePath && fs.existsSync(j.localFilePath)) })),
    logs: activityLogs,
  };
}

function broadcastState() {
  if (sseClients.size === 0) return;
  const payload = \`data: \${JSON.stringify(getSnapshot())}\\n\\n\`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch (e) {
      sseClients.delete(res);
    }
  }
}

function addLog(level, message) {
  const time = new Date().toLocaleTimeString();
  const entry = { time, level, message: String(message) };
  activityLogs.unshift(entry);
  if (activityLogs.length > 80) activityLogs.pop();

  if (level === 'error') console.error(\`[\${time}] ERROR: \${message}\`);
  else if (level === 'warn') console.warn(\`[\${time}] WARN: \${message}\`);
  else console.log(\`[\${time}] \${message}\`);
  broadcastState();
}

function upsertJobRecord(record) {
  const idx = jobHistory.findIndex((j) => j.orderNumber === record.orderNumber);
  if (idx >= 0) {
    jobHistory[idx] = { ...jobHistory[idx], ...record, updatedAt: new Date().toISOString() };
  } else {
    jobHistory.unshift({ ...record, updatedAt: new Date().toISOString() });
    if (jobHistory.length > 30) jobHistory.pop();
  }
  broadcastState();
}

function isVirtualPrinter(name) {
  if (!name) return false;
  return /microsoft\\s+print\\s+to\\s+pdf|microsoft\\s+xps|onenote|send\\s+to\\s+onenote|^fax$|adobe\\s+pdf|foxit.*pdf|cutepdf|bullzip|pdfcreator|nitro.*pdf|anydesk/i.test(name);
}

function isManualDuplexPrinter(printerName) {
  if (config.manualDuplex === true) return true;
  if (config.manualDuplex === false) return false;
  const name = (printerName || '').toLowerCase();
  return /(canon\\s*(g[1-4]\\d{3}|pixma\\s*g|e[45]\\d{2}|mg2\\d{3}|ip\\d{4})|hp\\s*(deskjet\\s*[12]|ink\\s*tank\\s*[34])|epson\\s*(l[1-5]\\d{2}|ecotank\\s*l[1-3]))/i.test(name);
}

function selectBestPhysicalPrinter(printers, preferredName) {
  const list = Array.isArray(printers) ? printers : [];
  const physical = list.filter((p) => !isVirtualPrinter(p.name));
  const cleanPref = (preferredName || '').trim();
  if (cleanPref) {
    const exactPhys = physical.find((p) => p.name.toLowerCase() === cleanPref.toLowerCase());
    if (exactPhys) return exactPhys.name;
    if (!isVirtualPrinter(cleanPref)) return cleanPref;
  }
  const best =
    physical.find((p) => p.isDefault && p.isOnline) ||
    physical.find((p) => p.isOnline) ||
    physical.find((p) => p.isDefault) ||
    physical[0];
  return best ? best.name : '';
}

function detectPrinters() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Drawing;',
        '$res = @();',
        'try {',
        '  $cim = Get-CimInstance Win32_Printer -ErrorAction Stop | Select-Object Name,DriverName,Default,WorkOffline;',
        '  foreach ($p in $cim) { $res += [pscustomobject]@{ Name=$p.Name; DriverName=$p.DriverName; Default=[bool]$p.Default; WorkOffline=[bool]$p.WorkOffline }; }',
        '} catch {}',
        'if ($res.Count -eq 0) {',
        '  $pd = New-Object System.Drawing.Printing.PrintDocument;',
        '  $defName = $pd.PrinterSettings.PrinterName;',
        '  foreach ($n in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {',
        '    $res += [pscustomobject]@{ Name=$n; DriverName="Windows Driver"; Default=($n -eq $defName); WorkOffline=$false };',
        '  }',
        '}',
        '$res | ConvertTo-Json -Compress',
      ].join(' ');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      exec(\`powershell -NoProfile -EncodedCommand \${encoded}\`, { windowsHide: true }, (err, stdout) => {
        if (err || !stdout.trim()) {
          activePrinters = [];
          defaultPrinterName = '';
          return resolve([]);
        }
        try {
          let parsed = JSON.parse(stdout);
          if (!Array.isArray(parsed)) parsed = [parsed];
          activePrinters = parsed.map((p) => ({
            name: p.Name,
            driverName: p.DriverName || 'Standard Driver',
            isDefault: Boolean(p.Default),
            isOnline: !p.WorkOffline,
            isVirtual: isVirtualPrinter(p.Name),
          }));
          defaultPrinterName = selectBestPhysicalPrinter(activePrinters, config.preferredPrinter);
          resolve(activePrinters);
        } catch (e) {
          resolve([]);
        }
      });
    } else {
      exec('lpstat -p -d', () => {
        const fallback = [{ name: 'System Default Printer', driverName: 'CUPS Driver', isDefault: true, isOnline: true, isVirtual: false }];
        activePrinters = fallback;
        defaultPrinterName = fallback[0].name;
        resolve(fallback);
      });
    }
  });
}

function getLocalIpAddress() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

function apiRequest(endpoint, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const url = new URL(endpoint, config.serverUrl);
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;
    const options = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method,
      agent: isHttps ? httpsAgent : httpAgent,
      headers: { 'Content-Type': 'application/json' },
      timeout: 12000,
    };
    const req = client.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (endpoint.includes('/agent/jobs?') || endpoint.includes('/agent/heartbeat')) {
          lastPollLatencyMs = Date.now() - t0;
          serverConnected = true;
        }
        try {
          const parsed = JSON.parse(body);
          resolve(parsed.data !== undefined ? parsed.data : parsed);
        } catch (e) {
          resolve(body);
        }
      });
    });
    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });
    if (data) req.write(JSON.stringify(data));
    req.end();
  });
}

async function sendHeartbeat() {
  try {
    await detectPrinters();
    await apiRequest('/api/agent/heartbeat', 'POST', {
      shopSlug: config.shopSlug,
      agentName: config.agentName,
      hostname: os.hostname(),
      ipAddress: getLocalIpAddress(),
      version: AGENT_VERSION,
      printers: activePrinters,
    });
    serverConnected = true;
    lastHeartbeatAt = new Date().toISOString();
  } catch (err) {
    serverConnected = false;
  }
}

function downloadFile(fileUrl, destinationPath) {
  return new Promise((resolve, reject) => {
    const url = new URL(fileUrl, config.serverUrl);
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.get(url.toString(), { agent: isHttps ? httpsAgent : httpAgent, timeout: 30000 }, (res) => {
      if (res.statusCode !== 200) {
        return reject(new Error(\`Failed to download file, HTTP \${res.statusCode}\`));
      }
      const file = fs.createWriteStream(destinationPath);
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(destinationPath)));
      file.on('error', (err) => {
        fs.unlink(destinationPath, () => {});
        reject(err);
      });
    });
    req.on('error', (err) => {
      fs.unlink(destinationPath, () => {});
      reject(err);
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Download timed out'));
    });
  });
}

function cleanupOldTempFiles() {
  try {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const f of fs.readdirSync(TEMP_DIR)) {
      const full = path.join(TEMP_DIR, f);
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.mtimeMs < cutoff) fs.unlinkSync(full);
    }
  } catch (e) {}
}

function resolveSumatraPath() {
  const userProfile = process.env.USERPROFILE || '';
  const candidates = [
    path.join(__dirname, 'SumatraPDF.exe'),
    path.join(process.env.ProgramFiles || 'C:\\\\Program Files', 'SumatraPDF', 'SumatraPDF.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)', 'SumatraPDF', 'SumatraPDF.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'SumatraPDF', 'SumatraPDF.exe'),
    userProfile ? path.join(userProfile, 'OneDrive', 'Desktop', 'PRINTX', 'agent', 'SumatraPDF.exe') : '',
    userProfile ? path.join(userProfile, 'Desktop', 'PRINTX', 'agent', 'SumatraPDF.exe') : '',
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || '';
}

async function ensureSumatraPdf() {
  if (process.platform !== 'win32') return '';
  const existing = resolveSumatraPath();
  if (existing) return existing;

  const dest = path.join(__dirname, 'SumatraPDF.exe');
  const tmpDest = dest + '.tmp';
  try {
    addLog('info', 'Downloading PDF print engine (SumatraPDF.exe) from PrintX server...');
    await downloadFile('/api/agent/tools/sumatrapdf', tmpDest);
    if (fs.existsSync(tmpDest) && fs.statSync(tmpDest).size > 1000000) {
      fs.renameSync(tmpDest, dest);
      addLog('success', 'PDF print engine (SumatraPDF.exe) installed cleanly!');
      return dest;
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
    } catch {}
    addLog('warn', 'Could not auto-fetch SumatraPDF.exe: ' + err.message);
  }
  return '';
}

function expandPageRange(rawRange, totalPages) {
  const total = Math.max(0, parseInt(totalPages, 10) || 0);
  if (total <= 0) return [];
  const clean = (rawRange || 'all').toString().replace(/\\s+/g, '').toLowerCase();
  if (!clean || clean === 'all') return Array.from({ length: total }, (_, i) => i + 1);
  if (clean === 'odd') return Array.from({ length: total }, (_, i) => i + 1).filter((n) => n % 2 === 1);
  if (clean === 'even') return Array.from({ length: total }, (_, i) => i + 1).filter((n) => n % 2 === 0);
  const set = new Set();
  for (const part of clean.split(',')) {
    if (!part) continue;
    const m = part.match(/^(\\d+)-(\\d+)$/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      const lo = Math.max(1, Math.min(a, b));
      const hi = Math.min(total, Math.max(a, b));
      for (let i = lo; i <= hi; i++) set.add(i);
    } else if (/^\\d+$/.test(part)) {
      const num = parseInt(part, 10);
      if (num >= 1 && num <= total) set.add(num);
    }
  }
  const arr = Array.from(set).sort((a, b) => a - b);
  return arr.length > 0 ? arr : Array.from({ length: total }, (_, i) => i + 1);
}

function compressPageNumbers(nums) {
  if (!nums || nums.length === 0) return '';
  const sorted = Array.from(new Set(nums)).sort((a, b) => a - b);
  const parts = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      parts.push(start === end ? \`\${start}\` : \`\${start}-\${end}\`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  parts.push(start === end ? \`\${start}\` : \`\${start}-\${end}\`);
  return parts.join(',');
}

function getPdfPageCountSafe(pdfPath, printConfig = {}) {
  const cfg = parseInt(printConfig.totalPages || printConfig.pageCount, 10);
  if (cfg > 0) return cfg;
  try {
    const text = fs.readFileSync(pdfPath).toString('latin1');
    const pageMatches = text.match(/\\/Type\\s*\\/Page(?![sS])\\b/g);
    if (pageMatches && pageMatches.length > 0) return pageMatches.length;
    const countMatches = text.match(/\\/Count\\s+(\\d+)/g) || [];
    let maxCount = 0;
    for (const m of countMatches) {
      const n = parseInt(m.replace(/[^0-9]/g, ''), 10) || 0;
      if (n > maxCount) maxCount = n;
    }
    return maxCount;
  } catch (e) {
    return 0;
  }
}

function promptManualFlip(orderNumber, message) {
  return new Promise((resolve) => {
    try {
      process.stdout.write('\\u0007');
    } catch (e) {}

    let resolved = false;
    let rl = null;
    let popupChild = null;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      pendingFlipState = null;
      if (rl) {
        try {
          rl.close();
        } catch (e) {}
      }
      if (popupChild && !popupChild.killed) {
        try {
          popupChild.kill();
        } catch (e) {}
      }
      broadcastState();
      resolve();
    };

    pendingFlipState = {
      orderNumber: orderNumber || 'MANUAL',
      message,
      startedAt: new Date().toISOString(),
      resolve: finish,
    };
    broadcastState();

    addLog('warn', \`[BOTH-SIDE PAUSE] \${message} — Flip paper stack & click "Print Side 2" (or press ENTER)\`);

    if (process.platform === 'win32') {
      try {
        const msgEsc = String(message).replace(/'/g, "''");
        const psDlg = \`Add-Type -AssemblyName System.Windows.Forms; $r = [System.Windows.Forms.MessageBox]::Show('\${msgEsc}' + [Environment]::NewLine + [Environment]::NewLine + 'Flip the printed sheets, place back in paper tray, then click OK to print Side 2.', 'PrintX Both-Side Print - Flip Paper', [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information, [System.Windows.Forms.MessageBoxDefaultButton]::Button1, [System.Windows.Forms.MessageBoxOptions]::DefaultDesktopOnly);\`;
        const enc = Buffer.from(psDlg, 'utf16le').toString('base64');
        popupChild = spawn('powershell', ['-NoProfile', '-EncodedCommand', enc], { windowsHide: true, stdio: 'ignore' });
        popupChild.on('exit', finish);
      } catch (e) {}
    }

    if (process.stdin.isTTY) {
      console.log('\\n==============================================================');
      console.log('MANUAL BOTH-SIDE PRINT PAUSE: ' + message);
      console.log('Flip the printed sheets, reload paper tray, then click OK / Print Side 2');
      console.log('or press [ENTER] here to print Back Side...');
      console.log('==============================================================');
      rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question('>>> Press [ENTER] when ready for Side 2: ', finish);
    }
  });
}

function execAsync(cmd, options = {}) {
  return new Promise((resolve) => {
    exec(cmd, { windowsHide: true, timeout: 60000, ...options }, (err) => {
      resolve(err || null);
    });
  });
}

function resolveHardwarePrinter(printerName) {
  let cleanPrinter = (printerName || defaultPrinterName || '').trim();
  if (process.platform === 'win32' && (!cleanPrinter || isVirtualPrinter(cleanPrinter))) {
    const fallbackPhys = selectBestPhysicalPrinter(activePrinters, config.preferredPrinter);
    if (!fallbackPhys || isVirtualPrinter(fallbackPhys)) {
      throw new Error(\`No physical printer found (refusing virtual printer "\${cleanPrinter || 'Windows Default'}")\`);
    }
    cleanPrinter = fallbackPhys;
  }
  return cleanPrinter;
}

async function sendToPrinter(filePath, printerName, printConfig = {}, orderNumber = '') {
  const copies = parseInt(printConfig.copies, 10) || 1;
  const isColor = (printConfig.colorMode || '').toUpperCase() === 'COLOR';
  const isDuplex = (printConfig.printSide || '').toUpperCase() === 'DOUBLE';
  const rawOrient = (printConfig.orientation || 'AUTO').toUpperCase();
  const detectedOrient = (printConfig.detectedOrientation || 'PORTRAIT').toUpperCase();
  const notesStr = (printConfig.notes || '').toString();
  const scaleMode = notesStr.includes('ActualSize') ? 'noscale' : notesStr.includes('ShrinkFit') ? 'shrink' : 'fit';
  const rawPageRange = (printConfig.pageRange || 'all').toString().replace(/\\s+/g, '');
  const hasSpecificPages = rawPageRange && rawPageRange.toLowerCase() !== 'all' && /^([0-9,\\-]+|odd|even)$/i.test(rawPageRange);
  const cleanPrinter = resolveHardwarePrinter(printerName);
  const ext = path.extname(filePath).toLowerCase();
  const isImage = ['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tif', '.tiff', '.webp'].includes(ext);
  const manualDuplex = isDuplex && isManualDuplexPrinter(cleanPrinter);

  addLog('info', \`Spooling "\${path.basename(filePath)}" -> "\${cleanPrinter}" (\${copies} copies, \${isColor ? 'COLOR' : 'B&W'}, \${isDuplex ? (manualDuplex ? 'BOTH-SIDE MANUAL' : 'BOTH-SIDE AUTO') : 'SINGLE-SIDE'}, \${rawOrient})\`);

  if (process.platform === 'win32') {
    const absolutePath = path.resolve(filePath);
    const safePath = absolutePath.replace(/'/g, "''");
    const safePrinter = cleanPrinter.replace(/'/g, "''");

    if (isImage) {
      const printImagePass = async (pageEmitCount, driverCopies, duplexEnum) => {
        const landscapeRule =
          rawOrient === 'LANDSCAPE'
            ? '$script:wantLandscape = $true;'
            : rawOrient === 'PORTRAIT'
            ? '$script:wantLandscape = $false;'
            : '$script:wantLandscape = ($script:img.Width -gt $script:img.Height);';

        const psScript = \`
Add-Type -AssemblyName System.Drawing;
$doc = New-Object System.Drawing.Printing.PrintDocument;
if ('\${safePrinter}' -ne '') { $doc.PrinterSettings.PrinterName = '\${safePrinter}'; }
$doc.PrinterSettings.Copies = \${driverCopies};
$doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::\${duplexEnum};
$doc.DefaultPageSettings.Color = \${isColor ? '$true' : '$false'};
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);
$doc.PrinterSettings.DefaultPageSettings.Color = \${isColor ? '$true' : '$false'};
$doc.PrinterSettings.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);
$script:img = [System.Drawing.Image]::FromFile('\${safePath}');
try {
  $op = $script:img.PropertyItems | Where-Object { $_.Id -eq 0x0112 } | Select-Object -First 1;
  if ($op -and $op.Value.Length -ge 2) {
    $ov = [BitConverter]::ToUInt16($op.Value, 0);
    if ($ov -eq 6) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone); }
    elseif ($ov -eq 3) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate180FlipNone); }
    elseif ($ov -eq 8) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate270FlipNone); }
  }
} catch {}
\${landscapeRule}
$doc.DefaultPageSettings.Landscape = $script:wantLandscape;
$doc.PrinterSettings.DefaultPageSettings.Landscape = $script:wantLandscape;
$script:pagesRemaining = \${pageEmitCount};
$doc.add_QueryPageSettings({
  param($s, $e);
  $e.PageSettings.Landscape = $script:wantLandscape;
  $e.PageSettings.Color = \${isColor ? '$true' : '$false'};
  $e.PageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);
});
$doc.add_PrintPage({
  param($s, $e);
  if ($script:img) {
    $b = $e.MarginBounds;
    if ($script:wantLandscape -and $b.Height -gt $b.Width -and $script:img.Width -gt $script:img.Height) {
      $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone);
    } elseif (-not $script:wantLandscape -and $b.Width -gt $b.Height -and $script:img.Height -gt $script:img.Width) {
      $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone);
    }
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic;
    $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality;
    $scale = [Math]::Min($b.Width / $script:img.Width, $b.Height / $script:img.Height);
    $w = [int]($script:img.Width * $scale);
    $h = [int]($script:img.Height * $scale);
    $x = $b.X + [int](($b.Width - $w) / 2);
    $y = $b.Y + [int](($b.Height - $h) / 2);
    $e.Graphics.DrawImage($script:img, $x, $y, $w, $h);
  }
  $script:pagesRemaining--;
  $e.HasMorePages = ($script:pagesRemaining -gt 0);
});
$doc.Print();
$doc.Dispose();
if ($script:img) { $script:img.Dispose(); $script:img = $null; }
\`;
        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
        const err = await execAsync(\`powershell -NoProfile -EncodedCommand \${encoded}\`);
        if (err) {
          addLog('warn', 'Image PrintDocument fallback -> mspaint /pt');
          await execAsync(\`mspaint.exe /pt "\${absolutePath}" "\${cleanPrinter}"\`);
        }
      };

      if (isDuplex && copies >= 2) {
        if (manualDuplex) {
          const frontCopies = Math.ceil(copies / 2);
          const backCopies = Math.floor(copies / 2);
          await printImagePass(frontCopies, 1, 'Simplex');
          if (backCopies > 0) {
            await promptManualFlip(orderNumber, \`Side 1 printed (\${frontCopies} image copy). Flip page(s) to print Side 2 (\${backCopies}).\`);
            await printImagePass(backCopies, 1, 'Simplex');
          }
        } else {
          const hwDuplex = rawOrient === 'LANDSCAPE' ? 'Horizontal' : 'Vertical';
          await printImagePass(copies, 1, hwDuplex);
        }
      } else {
        if (isDuplex && copies === 1) {
          addLog('info', 'Note: 1-page image with 1 copy has no back page; printing 1 sheet cleanly.');
        }
        await printImagePass(1, copies, 'Simplex');
      }
      addLog('success', \`Image spooled cleanly to "\${cleanPrinter}".\`);
      return true;
    }

    let sumatraPath = resolveSumatraPath();
    if (!sumatraPath) {
      sumatraPath = await ensureSumatraPdf();
    }
    if (sumatraPath) {
      const effectivePdfOrient = rawOrient === 'AUTO' ? detectedOrient : rawOrient;
      const colorSetting = isColor ? 'color' : 'monochrome';

      const runSumatra = async (duplexFlag, rangeArg) => {
        const parts = [colorSetting, duplexFlag, scaleMode];
        if (effectivePdfOrient === 'LANDSCAPE') parts.push('landscape');
        else if (effectivePdfOrient === 'PORTRAIT') parts.push('portrait');
        if (copies > 1) parts.push(\`\${copies}x\`);
        if (rangeArg) parts.push(rangeArg);
        const settings = parts.join(',');
        const cmd = \`"\${sumatraPath}" -print-to "\${cleanPrinter}" -print-settings "\${settings}" -silent "\${absolutePath}"\`;
        addLog('info', \`SumatraPDF spool: [\${settings}]\`);
        const err = await execAsync(cmd);
        if (err) addLog('warn', \`SumatraPDF notice: \${err.message}\`);
      };

      if (isDuplex && manualDuplex) {
        const totalPages = getPdfPageCountSafe(absolutePath, printConfig);
        const selectedPages = expandPageRange(rawPageRange, totalPages);
        if (selectedPages.length >= 2) {
          const frontPages = selectedPages.filter((_, idx) => idx % 2 === 0);
          const backPages = selectedPages.filter((_, idx) => idx % 2 === 1);
          const frontRange = compressPageNumbers(frontPages);
          const backRange = compressPageNumbers(backPages);

          await runSumatra('simplex', frontRange);
          if (backRange) {
            await promptManualFlip(orderNumber, \`Side 1 printed (Pages: \${frontRange}). Flip stack & print Side 2 (Pages: \${backRange}).\`);
            await runSumatra('simplex', backRange);
          }
          addLog('success', \`2-pass manual duplex PDF printed to "\${cleanPrinter}".\`);
          return true;
        } else if (totalPages === 0 && !hasSpecificPages) {
          await runSumatra('simplex', 'odd');
          await promptManualFlip(orderNumber, 'Odd pages printed. Flip stack & print Even pages.');
          await runSumatra('simplex', 'even');
          addLog('success', \`2-pass odd/even duplex PDF printed to "\${cleanPrinter}".\`);
          return true;
        }
      }

      const duplexSetting = isDuplex ? (effectivePdfOrient === 'LANDSCAPE' ? 'duplexshort' : 'duplexlong') : 'simplex';
      await runSumatra(duplexSetting, hasSpecificPages ? rawPageRange.toLowerCase() : '');
      addLog('success', \`PDF spooled cleanly to "\${cleanPrinter}".\`);
      return true;
    }

    if (isDuplex && manualDuplex && orderNumber) {
      const frontPath = path.join(TEMP_DIR, \`\${orderNumber}_front.pdf\`);
      const backPath = path.join(TEMP_DIR, \`\${orderNumber}_back.pdf\`);
      await downloadFile(\`/api/agent/jobs/\${encodeURIComponent(orderNumber)}/prepared?pass=front\`, frontPath);
      const safeFront = frontPath.replace(/'/g, "''");
      await execAsync(\`powershell -NoProfile -Command "Start-Process -FilePath '\${safeFront}' -Verb PrintTo -ArgumentList '\${safePrinter}' -PassThru | ForEach-Object { Start-Sleep -Seconds 4; if (!$_.HasExited) { $_.Kill() } }"\`);
      await promptManualFlip(orderNumber, 'Side 1 printed via Windows PrintTo. Flip stack & print Side 2.');
      await downloadFile(\`/api/agent/jobs/\${encodeURIComponent(orderNumber)}/prepared?pass=back\`, backPath);
      const safeBack = backPath.replace(/'/g, "''");
      await execAsync(\`powershell -NoProfile -Command "Start-Process -FilePath '\${safeBack}' -Verb PrintTo -ArgumentList '\${safePrinter}' -PassThru | ForEach-Object { Start-Sleep -Seconds 4; if (!$_.HasExited) { $_.Kill() } }"\`);
      addLog('success', \`2-pass manual duplex PDF sent via Windows PrintTo to "\${cleanPrinter}".\`);
      return true;
    }

    const psPrint = \`powershell -NoProfile -Command "Start-Process -FilePath '\${safePath}' -Verb PrintTo -ArgumentList '\${safePrinter}' -PassThru | ForEach-Object { Start-Sleep -Seconds 4; if (!$_.HasExited) { $_.Kill() } }"\`;
    await execAsync(psPrint);
    addLog('success', \`Document sent via Windows PrintTo to "\${cleanPrinter}".\`);
    return true;
  } else {
    const lpOrient = rawOrient === 'LANDSCAPE' ? ' -o landscape' : rawOrient === 'PORTRAIT' ? ' -o portrait' : '';
    const lpDuplex = isDuplex
      ? rawOrient === 'LANDSCAPE'
        ? ' -o sides=two-sided-short-edge'
        : ' -o sides=two-sided-long-edge'
      : ' -o sides=one-sided';
    const lpPages = hasSpecificPages && /^[0-9,\\-]+$/.test(rawPageRange) ? \` -P "\${rawPageRange}"\` : '';
    await execAsync(\`lp -d "\${cleanPrinter}" -n \${copies}\${lpDuplex}\${lpOrient}\${lpPages} "\${filePath}"\`);
    return true;
  }
}

async function printTestPage() {
  const cleanPrinter = resolveHardwarePrinter(defaultPrinterName);
  const safePrinter = cleanPrinter.replace(/'/g, "''");
  const stamp = new Date().toLocaleString();
  const psScript = \`
Add-Type -AssemblyName System.Drawing;
$doc = New-Object System.Drawing.Printing.PrintDocument;
$doc.PrinterSettings.PrinterName = '\${safePrinter}';
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(45, 45, 45, 45);
$doc.add_PrintPage({
  param($s, $e);
  $g = $e.Graphics;
  $b = $e.MarginBounds;
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 3);
  $g.DrawRectangle($pen, $b.X, $b.Y, $b.Width, $b.Height);
  $fTitle = New-Object System.Drawing.Font('Arial', 22, [System.Drawing.FontStyle]::Bold);
  $fBody = New-Object System.Drawing.Font('Arial', 12, [System.Drawing.FontStyle]::Regular);
  $brush = [System.Drawing.Brushes]::Black;
  $g.DrawString('PRINTX PRINTER STATION v2.0 - TEST PAGE', $fTitle, $brush, $b.X + 24, $b.Y + 32);
  $g.DrawString('Active Printer: \${safePrinter}', $fBody, $brush, $b.X + 24, $b.Y + 86);
  $g.DrawString('Shop Slug: \${config.shopSlug.replace(/'/g, "''")}', $fBody, $brush, $b.X + 24, $b.Y + 114);
  $g.DrawString('Printed At: \${stamp.replace(/'/g, "''")}', $fBody, $brush, $b.X + 24, $b.Y + 142);
  $g.DrawString('Status: Hardware connection verified & ready for customer jobs!', $fBody, $brush, $b.X + 24, $b.Y + 186);
  $e.HasMorePages = $false;
});
$doc.Print();
$doc.Dispose();
\`;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const err = await execAsync(\`powershell -NoProfile -EncodedCommand \${encoded}\`);
  if (err) throw err;
  addLog('success', \`Test page sent to "\${cleanPrinter}".\`);
  return cleanPrinter;
}

async function pollPrintJobs() {
  if (isPollingJobs) return false;
  isPollingJobs = true;
  let processedAny = false;
  try {
    const jobs = await apiRequest(\`/api/agent/jobs?shopSlug=\${encodeURIComponent(config.shopSlug)}\`, 'GET');
    if (!Array.isArray(jobs) || jobs.length === 0) return false;

    for (const job of jobs) {
      if (processingJobs.has(job.orderNumber)) continue;
      processingJobs.add(job.orderNumber);
      processedAny = true;

      const nupTag = job.config?.pagesPerSheet > 1 ? \` \${job.config.pagesPerSheet}-Up\` : '';
      const modeTag = job.config?.handlingMode && job.config.handlingMode !== 'SIZE' && job.config.handlingMode !== 'MULTIPLE' ? \` \${job.config.handlingMode}\` : '';

      upsertJobRecord({
        orderNumber: job.orderNumber,
        documentName: job.documentName,
        copies: job.config?.copies || 1,
        colorMode: job.config?.colorMode || 'BW',
        printSide: job.config?.printSide || 'SINGLE',
        orientation: job.config?.orientation || 'AUTO',
        layoutBadge: \`\${nupTag}\${modeTag}\`.trim() || '1-Up',
        totalPages: job.config?.totalPages || 1,
        printerName: defaultPrinterName || 'Detecting...',
        status: 'PRINTING',
        error: '',
      });

      addLog('info', \`Order \${job.orderNumber}: "\${job.documentName}" (\${job.config?.copies || 1}x \${job.config?.colorMode} \${job.config?.printSide}\${nupTag}\${modeTag})\`);

      try {
        const targetPrinter = resolveHardwarePrinter(defaultPrinterName);
        await apiRequest('/api/agent/jobs/status', 'POST', {
          orderNumber: job.orderNumber,
          status: 'PRINTING',
          printerName: targetPrinter,
        });

        const rawKey = (job.fileKey || 'doc.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
        const extSafeKey = job.config?.isPreparedPdf && !rawKey.toLowerCase().endsWith('.pdf') ? \`\${rawKey}.pdf\` : rawKey;
        const localFilePath = path.join(TEMP_DIR, \`\${job.orderNumber}_\${extSafeKey}\`);
        await downloadFile(job.downloadUrl, localFilePath);

        if (config.autoPrint) {
          await sendToPrinter(localFilePath, targetPrinter, job.config, job.orderNumber);
        } else {
          addLog('warn', \`Auto-print paused: saved \${job.orderNumber} locally.\`);
        }

        await apiRequest('/api/agent/jobs/status', 'POST', {
          orderNumber: job.orderNumber,
          status: 'PRINTED',
          printerName: targetPrinter,
        });

        upsertJobRecord({
          orderNumber: job.orderNumber,
          printerName: targetPrinter,
          status: 'PRINTED',
          localFilePath,
          config: job.config,
        });
      } catch (jobErr) {
        addLog('error', \`Order \${job.orderNumber} failed: \${jobErr.message}\`);
        upsertJobRecord({
          orderNumber: job.orderNumber,
          status: 'FAILED',
          error: jobErr.message,
        });
        await apiRequest('/api/agent/jobs/status', 'POST', {
          orderNumber: job.orderNumber,
          status: 'FAILED',
          errorMessage: jobErr.message,
        });
      } finally {
        processingJobs.delete(job.orderNumber);
      }
    }
  } catch (err) {
    serverConnected = false;
  } finally {
    isPollingJobs = false;
  }
  return processedAny;
}

function scheduleNextPoll(delayMs) {
  setTimeout(async () => {
    const hadJobs = await pollPrintJobs();
    scheduleNextPoll(hadJobs ? 250 : Math.max(800, parseInt(config.pollIntervalMs, 10) || 1200));
  }, delayMs);
}

function buildStationHtml() {
  return \`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>PrintX Printer Station v2.0</title>
<style>
  :root { --bg:#f4f6f9; --card:#ffffff; --ink:#0f172a; --muted:#475569; --accent:#2563eb; --ok:#16a34a; --warn:#d97706; --bad:#dc2626; }
  * { box-sizing:border-box; margin:0; padding:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
  body { background:var(--bg); color:var(--ink); padding:20px; }
  .wrap { max-width:960px; margin:0 auto; display:grid; gap:16px; }
  .bar { display:flex; align-items:center; justify-content:space-between; background:var(--card); border:2px solid var(--ink); border-radius:14px; padding:14px 18px; box-shadow:4px 4px 0 var(--ink); }
  .brand { display:flex; align-items:center; gap:12px; }
  .logo { width:40px; height:40px; border-radius:10px; background:var(--ink); color:#fff; display:grid; place-items:center; font-weight:900; font-size:18px; }
  .title { font-size:18px; font-weight:800; letter-spacing:-0.3px; }
  .sub { font-size:12px; color:var(--muted); font-weight:600; }
  .pill { display:inline-flex; align-items:center; gap:6px; padding:6px 12px; border-radius:999px; border:2px solid var(--ink); font-size:12px; font-weight:800; background:#dcfce7; color:#14532d; }
  .pill.off { background:#fee2e2; color:#7f1d1d; }
  .dot { width:8px; height:8px; border-radius:50%; background:currentColor; }
  .grid { display:grid; grid-template-columns:1.2fr 0.8fr; gap:16px; }
  .card { background:var(--card); border:2px solid var(--ink); border-radius:14px; padding:16px; box-shadow:4px 4px 0 var(--ink); }
  .card h2 { font-size:14px; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); margin-bottom:12px; }
  select, button { font:inherit; border:2px solid var(--ink); border-radius:10px; padding:9px 12px; font-weight:700; cursor:pointer; }
  select { width:100%; background:#fff; }
  .row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:12px; }
  .btn { background:#fff; color:var(--ink); box-shadow:2px 2px 0 var(--ink); transition:transform .08s; }
  .btn:active { transform:translate(1px,1px); box-shadow:1px 1px 0 var(--ink); }
  .btn.primary { background:var(--ink); color:#fff; }
  .btn.green { background:#16a34a; color:#fff; }
  .btn.amber { background:#f59e0b; color:#000; font-size:15px; padding:12px 18px; }
  .badge { display:inline-block; padding:3px 8px; border:1.5px solid var(--ink); border-radius:6px; font-size:11px; font-weight:800; background:#e2e8f0; }
  .badge.ok { background:#dcfce7; color:#14532d; }
  .badge.warn { background:#fef3c7; color:#92400e; }
  .badge.bad { background:#fee2e2; color:#991b1b; }
  .flipBanner { background:#fef08a; border:3px solid var(--ink); border-radius:14px; padding:16px; box-shadow:5px 5px 0 var(--ink); display:none; align-items:center; justify-content:space-between; gap:12px; }
  .flipBanner.show { display:flex; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid #cbd5e1; }
  th { font-size:11px; text-transform:uppercase; color:var(--muted); }
  .logs { background:#0f172a; color:#e2e8f0; border-radius:10px; padding:10px 12px; font-family:Consolas,monospace; font-size:12px; max-height:170px; overflow:auto; line-height:1.45; }
  .log-warn { color:#fbbf24; }
  .log-error { color:#f87171; }
  .log-success { color:#4ade80; }
  @media (max-width:780px) { .grid { grid-template-columns:1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="bar">
    <div class="brand">
      <div class="logo">PX</div>
      <div>
        <div class="title">PRINTX PRINTER STATION v2.1</div>
        <div class="sub" id="shopMeta">Connecting...</div>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      <span class="badge" id="latencyBadge">-- ms</span>
      <div class="pill" id="connPill"><span class="dot"></span><span id="connText">Connecting</span></div>
    </div>
  </div>

  <div class="flipBanner" id="flipBanner">
    <div>
      <div style="font-weight:900;font-size:16px;">BOTH-SIDE PRINT PAUSE — FLIP PAPER NOW</div>
      <div id="flipMsg" style="font-size:13px;font-weight:600;margin-top:4px;"></div>
    </div>
    <button class="btn amber" onclick="confirmFlip()">Print Side 2 Now</button>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Hardware Printer (Virtual PDF Printers Blocked)</h2>
      <select id="printerSelect" onchange="changePrinter(this.value)"></select>
      <div class="row">
        <span class="badge ok" id="activeBadge">Active: --</span>
        <span class="badge warn" id="duplexBadge">Duplex: --</span>
      </div>
      <div class="row">
        <button class="btn primary" onclick="testPrint()">Print Test Page</button>
        <button class="btn" onclick="refreshPrinters()">Refresh Printers</button>
        <button class="btn" id="duplexToggleBtn" onclick="toggleManualDuplex()">Toggle 2-Pass Duplex</button>
        <button class="btn" id="autoToggleBtn" onclick="toggleAutoPrint()">Auto-Print: ON</button>
      </div>
    </div>

    <div class="card">
      <h2>Quick Guide</h2>
      <div style="font-size:13px;line-height:1.55;color:var(--muted);display:grid;gap:6px;">
        <div><strong>1.</strong> Virtual printers like <em>Microsoft Print to PDF</em> are auto-skipped.</div>
        <div><strong>2.</strong> <strong>Canon G3010</strong> uses 2-Pass Manual Duplex: Side 1 prints first, then flip sheets and click <strong>Print Side 2</strong>.</div>
        <div><strong>3.</strong> Click <strong>Print Test Page</strong> to verify ink, paper & USB anytime.</div>
      </div>
    </div>
  </div>

  <div class="card">
    <h2>Recent Print Jobs</h2>
    <table>
      <thead><tr><th>Order</th><th>Document</th><th>Config</th><th>Printer</th><th>Status</th><th>Action</th></tr></thead>
      <tbody id="jobsBody"><tr><td colspan="6" style="color:#64748b;">Waiting for incoming paid print jobs...</td></tr></tbody>
    </table>
  </div>

  <div class="card">
    <h2>Live Spooler Logs</h2>
    <div class="logs" id="logsBox"></div>
  </div>
</div>
<script>
let lastState = null;
async function api(path, method='GET', body=null) {
  const r = await fetch(path, { method, headers:{'Content-Type':'application/json'}, body: body ? JSON.stringify(body) : null });
  return r.json();
}
function esc(s){ return String(s||'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function applyState(s) {
  if (!s) return;
  const wasFlipping = !!(lastState && lastState.pendingFlip);
  lastState = s;
  document.getElementById('shopMeta').textContent = s.agentName + ' (' + s.shopSlug + ') • Live SSE Bridge';
  document.getElementById('latencyBadge').textContent = (s.lastPollLatencyMs ? s.lastPollLatencyMs + ' ms' : 'Ready');
  const pill = document.getElementById('connPill');
  pill.className = 'pill' + (s.serverConnected ? '' : ' off');
  document.getElementById('connText').textContent = s.serverConnected ? 'Cloud Connected' : 'Reconnecting...';

  const sel = document.getElementById('printerSelect');
  const prevVal = sel.value;
  sel.innerHTML = '';
  (s.printers || []).forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.disabled = !!p.isVirtual;
    opt.textContent = p.name + (p.isVirtual ? ' [VIRTUAL - BLOCKED]' : (p.isOnline ? ' [READY]' : ' [OFFLINE]'));
    if (p.name === s.activePrinter) opt.selected = true;
    sel.appendChild(opt);
  });
  if (!s.activePrinter && s.printers?.length && prevVal) sel.value = prevVal;

  document.getElementById('activeBadge').textContent = 'Active: ' + (s.activePrinter || 'NONE FOUND');
  document.getElementById('duplexBadge').textContent = s.manualDuplexMode ? 'Both-Side: 2-Pass Manual Flip' : 'Both-Side: Auto Hardware';
  document.getElementById('autoToggleBtn').textContent = 'Auto-Print: ' + (s.autoPrint ? 'ON' : 'PAUSED');

  const fb = document.getElementById('flipBanner');
  if (s.pendingFlip) {
    fb.classList.add('show');
    document.getElementById('flipMsg').textContent = 'Order ' + s.pendingFlip.orderNumber + ': ' + s.pendingFlip.message;
    if (!wasFlipping) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { const ac = new AC(), o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.25); }
      } catch(e){}
    }
  } else {
    fb.classList.remove('show');
  }

  const jb = document.getElementById('jobsBody');
  if (!s.jobs || s.jobs.length === 0) {
    jb.innerHTML = '<tr><td colspan="6" style="color:#64748b;">Waiting for incoming paid print jobs...</td></tr>';
  } else {
    jb.innerHTML = s.jobs.map(j => {
      const cls = j.status === 'PRINTED' ? 'ok' : j.status === 'FAILED' ? 'bad' : 'warn';
      const layoutTag = j.layoutBadge ? ' <span class="badge">' + esc(j.layoutBadge) + '</span>' : '';
      const btn = j.canReprint ? '<button class="btn" style="padding:4px 8px;font-size:11px;" onclick="reprint(\\\\''+esc(j.orderNumber)+'\\\\')">Reprint</button>' : '-';
      return '<tr><td><strong>'+esc(j.orderNumber)+'</strong></td><td>'+esc(j.documentName)+'</td><td>'+esc(j.copies)+'x '+esc(j.colorMode)+' '+esc(j.printSide)+layoutTag+'</td><td>'+esc(j.printerName)+'</td><td><span class="badge '+cls+'">'+esc(j.status)+'</span>'+(j.error?' <small style="color:#dc2626">'+esc(j.error)+'</small>':'')+'</td><td>'+btn+'</td></tr>';
    }).join('');
  }

  document.getElementById('logsBox').innerHTML = (s.logs || []).map(l => '<div class="log-'+esc(l.level)+'">['+esc(l.time)+'] '+esc(l.message)+'</div>').join('');
}
async function loadState() {
  try {
    applyState(await api('/api/state'));
  } catch (e) {}
}
async function changePrinter(name) { await api('/api/printer', 'POST', { printerName: name }); loadState(); }
async function refreshPrinters() { await api('/api/refresh-printers', 'POST'); loadState(); }
async function testPrint() { const r = await api('/api/test-print', 'POST'); if (!r.ok) alert(r.error || 'Test print failed'); loadState(); }
async function toggleManualDuplex() { if (!lastState) return; await api('/api/settings', 'POST', { manualDuplex: !lastState.manualDuplexMode }); loadState(); }
async function toggleAutoPrint() { if (!lastState) return; await api('/api/settings', 'POST', { autoPrint: !lastState.autoPrint }); loadState(); }
async function confirmFlip() { await api('/api/confirm-flip', 'POST'); loadState(); }
async function reprint(orderNumber) { await api('/api/reprint', 'POST', { orderNumber }); loadState(); }
loadState();
try {
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => { try { applyState(JSON.parse(ev.data)); } catch(e){} };
} catch(e){}
setInterval(loadState, 5000);
</script>
</body>
</html>\`;
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        resolve({});
      }
    });
  });
}

function startUiServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (req.method === 'GET' && reqPath === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(buildStationHtml());
      }
      if (req.method === 'GET' && reqPath === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(\`data: \${JSON.stringify(getSnapshot())}\\n\\n\`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'GET' && reqPath === '/api/state') {
        return res.end(JSON.stringify(getSnapshot()));
      }

      if (req.method === 'POST' && reqPath === '/api/printer') {
        const body = await readJsonBody(req);
        if (!body.printerName || isVirtualPrinter(body.printerName)) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ ok: false, error: 'Virtual printer cannot be selected.' }));
        }
        config.preferredPrinter = body.printerName;
        defaultPrinterName = body.printerName;
        saveConfig();
        addLog('success', \`Active hardware printer set to "\${body.printerName}" (saved).\`);
        sendHeartbeat();
        return res.end(JSON.stringify({ ok: true, activePrinter: defaultPrinterName }));
      }

      if (req.method === 'POST' && reqPath === '/api/settings') {
        const body = await readJsonBody(req);
        if (typeof body.autoPrint === 'boolean') config.autoPrint = body.autoPrint;
        if (typeof body.manualDuplex === 'boolean') config.manualDuplex = body.manualDuplex;
        saveConfig();
        addLog('info', \`Settings updated (autoPrint=\${config.autoPrint}, manualDuplex=\${config.manualDuplex}).\`);
        return res.end(JSON.stringify({ ok: true }));
      }

      if (req.method === 'POST' && reqPath === '/api/refresh-printers') {
        await detectPrinters();
        await sendHeartbeat();
        return res.end(JSON.stringify({ ok: true, printers: activePrinters, activePrinter: defaultPrinterName }));
      }

      if (req.method === 'POST' && reqPath === '/api/test-print') {
        try {
          const printerUsed = await printTestPage();
          return res.end(JSON.stringify({ ok: true, printer: printerUsed }));
        } catch (err) {
          addLog('error', 'Test print failed: ' + err.message);
          res.statusCode = 500;
          return res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      }

      if (req.method === 'POST' && reqPath === '/api/confirm-flip') {
        if (pendingFlipState && typeof pendingFlipState.resolve === 'function') {
          pendingFlipState.resolve();
          return res.end(JSON.stringify({ ok: true }));
        }
        return res.end(JSON.stringify({ ok: false }));
      }

      if (req.method === 'POST' && reqPath === '/api/reprint') {
        const body = await readJsonBody(req);
        const rec = jobHistory.find((j) => j.orderNumber === body.orderNumber);
        if (rec && rec.localFilePath && fs.existsSync(rec.localFilePath)) {
          sendToPrinter(rec.localFilePath, defaultPrinterName, rec.config || {}, rec.orderNumber).catch((e) =>
            addLog('error', 'Reprint failed: ' + e.message)
          );
          return res.end(JSON.stringify({ ok: true }));
        }
        res.statusCode = 404;
        return res.end(JSON.stringify({ ok: false, error: 'Order file not cached locally.' }));
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false }));
    });

    const tryListen = (port) => {
      server.once('error', () => tryListen(port + 1));
      server.listen(port, '127.0.0.1', () => {
        uiPort = port;
        resolve(port);
      });
    };
    tryListen(4321);
  });
}

function openDesktopAppWindow(url) {
  if (process.platform !== 'win32' || config.openUi === false) return;
  const browsers = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)', 'Microsoft\\\\Edge\\\\Application\\\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\\\Program Files', 'Microsoft\\\\Edge\\\\Application\\\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\\\Program Files', 'Google\\\\Chrome\\\\Application\\\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)', 'Google\\\\Chrome\\\\Application\\\\chrome.exe'),
  ];
  const exe = browsers.find((p) => fs.existsSync(p));
  try {
    if (exe) {
      const child = spawn(exe, [\`--app=\${url}\`, '--window-size=1020,760'], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      exec(\`start "" "\${url}"\`, { windowsHide: true });
    }
  } catch (e) {}
}

async function start() {
  console.clear();
  console.log('==================================================================');
  console.log(\`           PRINTX PRINTER STATION v\${AGENT_VERSION} - LIVE BRIDGE\`);
  console.log('==================================================================');

  await detectPrinters();
  await ensureSumatraPdf();
  console.log(\`Shop Slug       : \${config.shopSlug}\`);
  console.log(\`Server          : \${config.serverUrl}\`);
  console.log(\`Detected Printers (\${activePrinters.length}):\`);
  activePrinters.forEach((p, idx) => {
    const isDef = p.name === defaultPrinterName ? ' (DEFAULT / ACTIVE)' : '';
    const isVirt = p.isVirtual ? ' [VIRTUAL - SKIPPED]' : '';
    console.log(\`   \${idx + 1}. [\${p.isOnline ? 'ONLINE' : 'OFFLINE'}] \${p.name}\${isDef}\${isVirt}\`);
  });

  const port = await startUiServer();
  const appUrl = \`http://127.0.0.1:\${port}\`;
  console.log(\`Desktop App UI  : \${appUrl}\`);
  console.log('==================================================================\\n');
  addLog('success', \`Station v\${AGENT_VERSION} started. Active printer: \${defaultPrinterName || 'NONE'}\`);

  cleanupOldTempFiles();
  setInterval(cleanupOldTempFiles, 60 * 60 * 1000);

  openDesktopAppWindow(appUrl);
  await sendHeartbeat();
  setInterval(sendHeartbeat, config.heartbeatIntervalMs);
  scheduleNextPoll(150);
}

start();
`;

  const readmeTxt = `=======================================================
       PRINTX PRINTER STATION v2.1 - DESKTOP AGENT
=======================================================

SHOP NAME : ${shop.name}
SHOP SLUG : ${shop.slug}

QUICK SETUP:
----------------------------------------------
1. Right-click this ZIP file and click "Extract All..." to extract files to a folder.
2. Double-click "start-agent.bat".
3. PrintX Printer Station v2.1 will automatically install SumatraPDF.exe (if needed), block virtual PDF printers, and select your physical Canon/HP/Epson printer.
=======================================================`;

  zip.file('start-agent.bat', startBat);
  zip.file('agent.ps1', agentPs1);
  zip.file('agent.js', agentJs);
  zip.file('config.json', configJson);
  zip.file('README.txt', readmeTxt);

  const content = await zip.generateAsync({ type: 'blob' });
  const downloadUrl = URL.createObjectURL(content);
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = `printx-agent-${shop.slug}.zip`;
  a.click();
  URL.revokeObjectURL(downloadUrl);
}
