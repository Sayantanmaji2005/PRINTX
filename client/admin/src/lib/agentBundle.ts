import JSZip from 'jszip';

export async function downloadAgentZip(shop: { name: string; slug: string }) {
  const zip = new JSZip();

  const configJson = JSON.stringify(
    {
      serverUrl: 'https://printx-cib8.onrender.com',
      shopSlug: shop.slug,
      agentName: `${shop.name} Counter PC`,
      pollIntervalMs: 3000,
      heartbeatIntervalMs: 10000,
      autoPrint: true,
      preferredPrinter: '',
    },
    null,
    2
  );

  const startBat = `@echo off
title PrintX Shop Printer Agent - Live Hardware Bridge
color 0B
cls
cd /d "%~dp0"

:loop
echo ======================================================================
echo             PRINTX AUTOMATED PRINTER CONNECTOR AGENT
echo                  Shop: ${shop.name}
echo                   Zero Setup - Auto Hardware Bridge
echo ======================================================================
echo.

where node >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    if exist "%~dp0agent.js" (
        echo [LAUNCH] Node.js runtime detected. Starting high-speed engine...
        node "%~dp0agent.js"
        goto restart_prompt
    )
)

echo [LAUNCH] Starting native Windows printer connector...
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
Write-Host "             PRINTX SHOP DESKTOP PRINTER AGENT                  " -ForegroundColor Cyan
Write-Host "             Automated Hardware Spooler (Native)                " -ForegroundColor Cyan
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$configPath = Join-Path $scriptDir "config.json"
$tempDir = Join-Path $scriptDir "temp_jobs"
$sumatraExe = Join-Path $scriptDir "SumatraPDF.exe"

if (-not (Test-Path $tempDir)) {
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
}

# 1. Load Configuration
$serverUrl = "https://printx-cib8.onrender.com"
$shopSlug = "${shop.slug}"
$agentName = "${shop.name} Counter PC"
$pollIntervalSec = 3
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
            $parts += if ($start -eq $prev) { "" + $start } else { "" + $start + "-" + $prev }
            $start = $sorted[$i]; $prev = $sorted[$i]
        }
    }
    $parts += if ($start -eq $prev) { "" + $start } else { "" + $start + "-" + $prev }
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
        Read-Host "Flip pages & reload paper tray, then press ENTER to print Side 2" | Out-Null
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
                    param($sender, $e)
                    $e.PageSettings.Landscape = $script:wantLandscape
                    $e.PageSettings.Color = $script:wantColorPrint
                    $e.PageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12)
                })

                $printDoc.add_PrintPage({
                    param($sender, $e)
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
                    Write-Host ('[DUPLEX] Manual-duplex printer (' + $printerName + '). Printing ' + $frontCopies + ' front page(s) first...') -ForegroundColor Yellow
                    & $runImagePrint $frontCopies 1 ([System.Drawing.Printing.Duplex]::Simplex)
                    if ($backCopies -gt 0) {
                        Request-ManualFlip ('Side 1 printed (' + $frontCopies + ' page(s)). Flip sheet(s) & reload tray to print Side 2 (' + $backCopies + ' page(s)).')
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
                $paintArgs = '/pt "' + $cleanPath + '" "' + $printerName + '"'
                Start-Process -FilePath "mspaint.exe" -ArgumentList $paintArgs -Wait -WindowStyle Hidden
                Write-Host "   [SUCCESS] Image printed via system Paint engine." -ForegroundColor Green
                return
            } catch {
                Write-Host ("[ERROR] Image spool error: " + $_.Exception.Message) -ForegroundColor Red
            }
        }
    }

    # B. If PDF and SumatraPDF exists, use silent high-speed engine
    if (Test-Path $sumatraExe) {
        try {
            $effectivePdfOrient = if ($rawOrient -eq "AUTO") { $detectedOrient } else { $rawOrient }
            $colorSetting = if ($mode -eq "COLOR") { "color" } else { "monochrome" }
            $orientArg = if ($effectivePdfOrient -eq "LANDSCAPE") { ",landscape" } elseif ($effectivePdfOrient -eq "PORTRAIT") { ",portrait" } else { "" }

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
                    Write-Host ('[DUPLEX] Manual-duplex printer (' + $printerName + ') Pass 1: Side 1 pages [' + $frontRange + ']') -ForegroundColor Yellow
                    $frontSettings = "copies=" + $copies + "," + $colorSetting + ",simplex," + $scaleMode + $orientArg + "," + $frontRange
                    $frontArgs = '-print-to "' + $printerName + '" -print-settings "' + $frontSettings + '" -silent "' + $cleanPath + '"'
                    Start-Process -FilePath $sumatraExe -ArgumentList $frontArgs -Wait -WindowStyle Hidden
                    if ($backRange) {
                        Request-ManualFlip ('Side 1 printed (Pages: ' + $frontRange + '). Flip printed stack & put back in tray for Side 2 (Pages: ' + $backRange + ').')
                        Write-Host ('[DUPLEX] Manual-duplex Pass 2: Side 2 pages [' + $backRange + ']') -ForegroundColor Yellow
                        $backSettings = "copies=" + $copies + "," + $colorSetting + ",simplex," + $scaleMode + $orientArg + "," + $backRange
                        $backArgs = '-print-to "' + $printerName + '" -print-settings "' + $backSettings + '" -silent "' + $cleanPath + '"'
                        Start-Process -FilePath $sumatraExe -ArgumentList $backArgs -Wait -WindowStyle Hidden
                    }
                    Write-Host "   [SUCCESS] PDF both-side manual duplex print completed." -ForegroundColor Green
                    return
                } elseif ($totalPages -eq 0 -and (-not $hasSpecificPages)) {
                    Write-Host ('[DUPLEX] Manual-duplex printer (' + $printerName + ') Pass 1: Odd pages') -ForegroundColor Yellow
                    $frontSettings = "copies=" + $copies + "," + $colorSetting + ",simplex," + $scaleMode + $orientArg + ",odd"
                    $frontArgs = '-print-to "' + $printerName + '" -print-settings "' + $frontSettings + '" -silent "' + $cleanPath + '"'
                    Start-Process -FilePath $sumatraExe -ArgumentList $frontArgs -Wait -WindowStyle Hidden
                    Request-ManualFlip "Odd pages printed. Flip printed stack & reload tray for Even pages."
                    Write-Host '[DUPLEX] Manual-duplex Pass 2: Even pages' -ForegroundColor Yellow
                    $backSettings = "copies=" + $copies + "," + $colorSetting + ",simplex," + $scaleMode + $orientArg + ",even"
                    $backArgs = '-print-to "' + $printerName + '" -print-settings "' + $backSettings + '" -silent "' + $cleanPath + '"'
                    Start-Process -FilePath $sumatraExe -ArgumentList $backArgs -Wait -WindowStyle Hidden
                    Write-Host "   [SUCCESS] PDF both-side manual duplex print completed." -ForegroundColor Green
                    return
                }
            }

            $duplexSetting = if ($side -eq "DOUBLE") {
                if ($effectivePdfOrient -eq "LANDSCAPE") { "duplexshort" } else { "duplexlong" }
            } else {
                "simplex"
            }
            $settings = "copies=" + $copies + "," + $colorSetting + "," + $duplexSetting + "," + $scaleMode + $orientArg
            if ($hasSpecificPages) { $settings += "," + $rawPageRange.ToLower() }

            $argList = '-print-to "' + $printerName + '" -print-settings "' + $settings + '" -silent "' + $cleanPath + '"'
            Start-Process -FilePath $sumatraExe -ArgumentList $argList -Wait -WindowStyle Hidden
            Write-Host "   [SUCCESS] PDF print spooled successfully via engine." -ForegroundColor Green
            return
        } catch {
            Write-Host ("[WARNING] SumatraPDF notice: " + $_.Exception.Message) -ForegroundColor Yellow
        }
    }

    # C. Standard Windows Shell PrintTo fallback
    try {
        $cleanPrinter = '"' + $printerName + '"'
        Start-Process -FilePath $cleanPath -Verb PrintTo -ArgumentList $cleanPrinter -PassThru -WindowStyle Hidden | Out-Null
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
 * PrintX Shop Desktop Agent
 * Automated Hardware Printer Bridge & Spooler for Xerox Stations
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { exec } = require('child_process');
const os = require('os');
const readline = require('readline');

// Load Configuration
const configPath = path.join(__dirname, 'config.json');
let config = {
  serverUrl: 'https://printx-cib8.onrender.com',
  shopSlug: '${shop.slug}',
  agentName: '${shop.name} Counter PC',
  pollIntervalMs: 3000,
  heartbeatIntervalMs: 10000,
  autoPrint: true,
  preferredPrinter: '',
};

if (fs.existsSync(configPath)) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    config = { ...config, ...JSON.parse(raw) };
  } catch (err) {
    console.error('Could not parse config.json, using defaults.');
  }
}

const TEMP_DIR = path.join(__dirname, 'temp_jobs');
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

let activePrinters = [];
let defaultPrinterName = '';
const processingJobs = new Set();

function isVirtualPrinter(name) {
  if (!name) return false;
  return /microsoft\\s+print\\s+to\\s+pdf|microsoft\\s+xps|onenote|send\\s+to\\s+onenote|^fax$|adobe\\s+pdf|foxit.*pdf|cutepdf|bullzip|pdfcreator|nitro.*pdf|anydesk/i.test(name);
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
      const psLines = [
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
        '$res | ConvertTo-Json -Compress'
      ].join(' ');
      const encoded = Buffer.from(psLines, 'utf16le').toString('base64');
      exec('powershell -NoProfile -EncodedCommand ' + encoded, { windowsHide: true }, (err, stdout) => {
        if (err || !stdout.trim()) {
          const fallback = [
            { name: 'Default Local Printer', driverName: 'Generic / Text Only', isDefault: true, isOnline: true }
          ];
          activePrinters = fallback;
          defaultPrinterName = selectBestPhysicalPrinter(fallback, config.preferredPrinter);
          return resolve(fallback);
        }

        try {
          let parsed = JSON.parse(stdout);
          if (!Array.isArray(parsed)) parsed = [parsed];

          activePrinters = parsed.map((p) => ({
            name: p.Name,
            driverName: p.DriverName || 'Standard Driver',
            isDefault: Boolean(p.Default),
            isOnline: !p.WorkOffline,
          }));

          defaultPrinterName = selectBestPhysicalPrinter(activePrinters, config.preferredPrinter);
          resolve(activePrinters);
        } catch (e) {
          resolve([]);
        }
      });
    } else {
      exec('lpstat -p -d', (err, stdout) => {
        const fallback = [
          { name: 'System Default Printer', driverName: 'CUPS Driver', isDefault: true, isOnline: true }
        ];
        activePrinters = fallback;
        defaultPrinterName = fallback[0].name;
        resolve(fallback);
      });
    }
  });
}

function apiRequest(endpoint, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint, config.serverUrl);
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;

    const options = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method: method,
      headers: {
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    };

    const req = client.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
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

    if (data) {
      req.write(JSON.stringify(data));
    }
    req.end();
  });
}

async function sendHeartbeat() {
  try {
    await detectPrinters();
    const payload = {
      shopSlug: config.shopSlug,
      agentName: config.agentName,
      hostname: os.hostname(),
      ipAddress: getLocalIpAddress(),
      version: '1.0.0',
      printers: activePrinters,
    };

    await apiRequest('/api/agent/heartbeat', 'POST', payload);
  } catch (err) {
    // Network retry
  }
}

function getLocalIpAddress() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function downloadFile(fileUrl, destinationPath) {
  return new Promise((resolve, reject) => {
    const url = new URL(fileUrl, config.serverUrl);
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;

    const file = fs.createWriteStream(destinationPath);
    client.get(url.toString(), (res) => {
      if (res.statusCode !== 200) {
        return reject(new Error('HTTP status ' + res.statusCode));
      }
      res.pipe(file);
      file.on('finish', () => {
        file.close(resolve);
      });
    }).on('error', (err) => {
      fs.unlink(destinationPath, () => {});
      reject(err);
    });
  });
}

function execAsync(cmd, options = {}) {
  return new Promise((resolve) => {
    exec(cmd, { windowsHide: true, ...options }, (err, stdout, stderr) => {
      resolve({ err, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function expandPageRange(rawRange, totalPages) {
  const total = Math.max(0, parseInt(totalPages, 10) || 0);
  const clean = (rawRange || 'all').toString().replace(/\\s+/g, '').toLowerCase();
  if (total <= 0) return [];
  if (!clean || clean === 'all') {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (clean === 'odd') {
    return Array.from({ length: total }, (_, i) => i + 1).filter((p) => p % 2 === 1);
  }
  if (clean === 'even') {
    return Array.from({ length: total }, (_, i) => i + 1).filter((p) => p % 2 === 0);
  }
  const set = new Set();
  for (const part of clean.split(',')) {
    const rangeMatch = part.match(/^(\\d+)-(\\d+)$/);
    if (rangeMatch) {
      const a = parseInt(rangeMatch[1], 10);
      const b = parseInt(rangeMatch[2], 10);
      const lo = Math.max(1, Math.min(a, b));
      const hi = Math.min(total, Math.max(a, b));
      for (let p = lo; p <= hi; p++) set.add(p);
    } else if (/^\\d+$/.test(part)) {
      const n = parseInt(part, 10);
      if (n >= 1 && n <= total) set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

function compressPageNumbers(nums) {
  if (!Array.isArray(nums) || nums.length === 0) return '';
  const sorted = Array.from(new Set(nums)).sort((a, b) => a - b);
  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      parts.push(start === prev ? String(start) : start + '-' + prev);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  parts.push(start === prev ? String(start) : start + '-' + prev);
  return parts.join(',');
}

function isManualDuplexPrinter(printerName) {
  if (!printerName) return false;
  return /(canon\\s*(g[1-4]\\d{3}|pixma\\s*g|e[45]\\d{2}|mg2\\d{3}|ip\\d{4})|hp\\s*(deskjet\\s*[12]|ink\\s*tank\\s*[34])|epson\\s*(l[1-5]\\d{2}|ecotank\\s*l[1-3]))/i.test(printerName);
}

function getPdfPageCountSafe(pdfPath, printConfig = {}) {
  const cfgPages = parseInt(printConfig.totalPages || printConfig.pageCount, 10);
  if (cfgPages > 0) return cfgPages;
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

function promptManualFlip(message) {
  try {
    process.stdout.write('\\x07');
  } catch (e) {}
  console.log('\\n================ MANUAL BOTH-SIDE PRINT ================');
  console.log(message);
  console.log('========================================================');
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      setTimeout(resolve, 20000);
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Flip pages & reload paper tray, then press ENTER for Side 2: ', () => {
      rl.close();
      resolve();
    });
  });
}

async function sendToPrinter(filePath, printerName, printConfig = {}) {
  const copies = parseInt(printConfig.copies) || 1;
  const isColor = (printConfig.colorMode || '').toUpperCase() === 'COLOR';
  const isDuplex = (printConfig.printSide || '').toUpperCase() === 'DOUBLE';
  const rawOrient = (printConfig.orientation || 'AUTO').toUpperCase();
  const detectedOrient = (printConfig.detectedOrientation || 'PORTRAIT').toUpperCase();
  const notesStr = (printConfig.notes || '').toString();
  const scaleMode = notesStr.includes('ActualSize') ? 'noscale' : notesStr.includes('ShrinkFit') ? 'shrink' : 'fit';
  const rawPageRange = (printConfig.pageRange || 'all').toString().replace(/\\s+/g, '');
  const hasSpecificPages = rawPageRange && rawPageRange.toLowerCase() !== 'all' && /^([0-9,\\-]+|odd|even)$/i.test(rawPageRange);
  let cleanPrinter = (printerName || '').trim();
  if (process.platform === 'win32' && (!cleanPrinter || isVirtualPrinter(cleanPrinter))) {
    const fallbackPhys = selectBestPhysicalPrinter(activePrinters, config.preferredPrinter);
    if (!fallbackPhys || isVirtualPrinter(fallbackPhys)) {
      throw new Error('No physical hardware printer detected (refusing virtual printer "' + (cleanPrinter || 'Windows Default') + '")');
    }
    cleanPrinter = fallbackPhys;
  }
  const ext = path.extname(filePath).toLowerCase();
  const isImage = ['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tif', '.tiff', '.webp'].includes(ext);

  console.log('[PRINT] Spooling: "' + (cleanPrinter || 'DEFAULT') + '" (Copies: ' + copies + ', Mode: ' + (isColor ? 'COLOR' : 'BW') + ', Duplex: ' + (isDuplex ? 'DOUBLE' : 'SINGLE') + ', Orientation: ' + rawOrient + ', Scale: ' + scaleMode + ', Pages: ' + (hasSpecificPages ? rawPageRange : 'ALL') + ')');

  if (process.platform === 'win32') {
    const absolutePath = path.resolve(filePath);
    const safePath = absolutePath.replace(/'/g, "''");
    const safePrinter = cleanPrinter.replace(/'/g, "''");
    const manualDuplex = isManualDuplexPrinter(cleanPrinter);

    if (isImage) {
      const runImagePass = async (pageEmitCount, driverCopies, duplexEnum) => {
        const landscapeRule = rawOrient === 'LANDSCAPE'
          ? '$script:wantLandscape = $true;'
          : rawOrient === 'PORTRAIT'
          ? '$script:wantLandscape = $false;'
          : '$script:wantLandscape = ($script:img.Width -gt $script:img.Height);';
        const psScript = [
          'Add-Type -AssemblyName System.Drawing;',
          '$doc = New-Object System.Drawing.Printing.PrintDocument;',
          'if (' + JSON.stringify(safePrinter) + ' -ne "") { $doc.PrinterSettings.PrinterName = ' + JSON.stringify(safePrinter) + '; }',
          '$doc.PrinterSettings.Copies = ' + driverCopies + ';',
          '$doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::' + duplexEnum + ';',
          '$doc.DefaultPageSettings.Color = ' + (isColor ? '$true' : '$false') + ';',
          '$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);',
          '$doc.PrinterSettings.DefaultPageSettings.Color = ' + (isColor ? '$true' : '$false') + ';',
          '$doc.PrinterSettings.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);',
          '$script:img = [System.Drawing.Image]::FromFile(' + JSON.stringify(safePath) + ');',
          'try { $op = $script:img.PropertyItems | Where-Object { $_.Id -eq 0x0112 } | Select-Object -First 1; if ($op -and $op.Value.Length -ge 2) { $ov = [BitConverter]::ToUInt16($op.Value, 0); if ($ov -eq 6) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone); } elseif ($ov -eq 3) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate180FlipNone); } elseif ($ov -eq 8) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate270FlipNone); } } } catch {}',
          landscapeRule,
          '$doc.DefaultPageSettings.Landscape = $script:wantLandscape;',
          '$doc.PrinterSettings.DefaultPageSettings.Landscape = $script:wantLandscape;',
          '$script:pagesRemaining = ' + pageEmitCount + ';',
          '$doc.add_QueryPageSettings({ param($s, $e); $e.PageSettings.Landscape = $script:wantLandscape; $e.PageSettings.Color = ' + (isColor ? '$true' : '$false') + '; $e.PageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12); });',
          '$doc.add_PrintPage({',
          '  param($s, $e);',
          '  if ($script:img) {',
          '    $b = $e.MarginBounds;',
          '    if ($script:wantLandscape -and $b.Height -gt $b.Width -and $script:img.Width -gt $script:img.Height) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone); }',
          '    elseif (-not $script:wantLandscape -and $b.Width -gt $b.Height -and $script:img.Height -gt $script:img.Width) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone); }',
          '    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic;',
          '    $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality;',
          '    $scale = [Math]::Min($b.Width / $script:img.Width, $b.Height / $script:img.Height);',
          '    $w = [int]($script:img.Width * $scale);',
          '    $h = [int]($script:img.Height * $scale);',
          '    $x = $b.X + [int](($b.Width - $w) / 2);',
          '    $y = $b.Y + [int](($b.Height - $h) / 2);',
          '    $e.Graphics.DrawImage($script:img, $x, $y, $w, $h);',
          '  }',
          '  $script:pagesRemaining--;',
          '  $e.HasMorePages = ($script:pagesRemaining -gt 0);',
          '});',
          '$doc.Print();',
          '$doc.Dispose();',
          'if ($script:img) { $script:img.Dispose(); $script:img = $null; }'
        ].join('\\n');

        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
        const { err } = await execAsync('powershell -NoProfile -EncodedCommand ' + encoded);
        if (err) {
          await execAsync('mspaint.exe /pt "' + safePath + '" "' + safePrinter + '"');
        }
      };

      if (isDuplex && copies >= 2) {
        if (manualDuplex) {
          const frontCopies = Math.ceil(copies / 2);
          const backCopies = Math.floor(copies / 2);
          console.log('[DUPLEX] Manual-duplex printer (' + cleanPrinter + '). Pass 1 printing ' + frontCopies + ' front page(s)...');
          await runImagePass(frontCopies, 1, 'Simplex');
          if (backCopies > 0) {
            await promptManualFlip('Side 1 printed (' + frontCopies + ' page(s)). Flip sheet(s) & reload tray for Side 2 (' + backCopies + ' page(s)).');
            await runImagePass(backCopies, 1, 'Simplex');
          }
        } else {
          const hwDuplex = rawOrient === 'LANDSCAPE' ? 'Horizontal' : 'Vertical';
          await runImagePass(copies, 1, hwDuplex);
        }
      } else {
        await runImagePass(1, copies, 'Simplex');
      }

      console.log('[AGENT] Image spooled successfully to ' + (safePrinter || 'default printer'));
      return true;
    }

    const sumatraPath = path.join(__dirname, 'SumatraPDF.exe');
    if (fs.existsSync(sumatraPath)) {
      const effectivePdfOrient = rawOrient === 'AUTO' ? detectedOrient : rawOrient;
      const orientSetting = effectivePdfOrient === 'LANDSCAPE' ? ',landscape' : effectivePdfOrient === 'PORTRAIT' ? ',portrait' : '';
      const colorSetting = isColor ? 'color' : 'monochrome';

      if (isDuplex && manualDuplex) {
        const totalPages = getPdfPageCountSafe(absolutePath, printConfig);
        const selectedPages = expandPageRange(rawPageRange, totalPages);
        if (selectedPages.length >= 2) {
          const frontPages = [];
          const backPages = [];
          for (let i = 0; i < selectedPages.length; i++) {
            if (i % 2 === 0) frontPages.push(selectedPages[i]);
            else backPages.push(selectedPages[i]);
          }
          const frontRange = compressPageNumbers(frontPages);
          const backRange = compressPageNumbers(backPages);

          const frontSettings = 'copies=' + copies + ',' + colorSetting + ',simplex,' + scaleMode + orientSetting + ',' + frontRange;
          const frontCmd = cleanPrinter
            ? '"' + sumatraPath + '" -print-to "' + cleanPrinter + '" -print-settings "' + frontSettings + '" -silent "' + absolutePath + '"'
            : '"' + sumatraPath + '" -print-to-default -print-settings "' + frontSettings + '" -silent "' + absolutePath + '"';
          console.log('[DUPLEX] Manual-duplex Pass 1: Side 1 pages [' + frontRange + ']');
          await execAsync(frontCmd, { timeout: 60000 });

          if (backRange) {
            await promptManualFlip('Side 1 printed (Pages: ' + frontRange + '). Flip stack & reload tray for Side 2 (Pages: ' + backRange + ').');
            const backSettings = 'copies=' + copies + ',' + colorSetting + ',simplex,' + scaleMode + orientSetting + ',' + backRange;
            const backCmd = cleanPrinter
              ? '"' + sumatraPath + '" -print-to "' + cleanPrinter + '" -print-settings "' + backSettings + '" -silent "' + absolutePath + '"'
              : '"' + sumatraPath + '" -print-to-default -print-settings "' + backSettings + '" -silent "' + absolutePath + '"';
            console.log('[DUPLEX] Manual-duplex Pass 2: Side 2 pages [' + backRange + ']');
            await execAsync(backCmd, { timeout: 60000 });
          }
          console.log('[AGENT] Both-side manual duplex PDF print completed.');
          return true;
        } else if (totalPages === 0 && !hasSpecificPages) {
          const frontSettings = 'copies=' + copies + ',' + colorSetting + ',simplex,' + scaleMode + orientSetting + ',odd';
          const frontCmd = cleanPrinter
            ? '"' + sumatraPath + '" -print-to "' + cleanPrinter + '" -print-settings "' + frontSettings + '" -silent "' + absolutePath + '"'
            : '"' + sumatraPath + '" -print-to-default -print-settings "' + frontSettings + '" -silent "' + absolutePath + '"';
          console.log('[DUPLEX] Manual-duplex Pass 1: Odd pages');
          await execAsync(frontCmd, { timeout: 60000 });
          await promptManualFlip('Odd pages printed. Flip stack & reload tray for Even pages.');
          const backSettings = 'copies=' + copies + ',' + colorSetting + ',simplex,' + scaleMode + orientSetting + ',even';
          const backCmd = cleanPrinter
            ? '"' + sumatraPath + '" -print-to "' + cleanPrinter + '" -print-settings "' + backSettings + '" -silent "' + absolutePath + '"'
            : '"' + sumatraPath + '" -print-to-default -print-settings "' + backSettings + '" -silent "' + absolutePath + '"';
          console.log('[DUPLEX] Manual-duplex Pass 2: Even pages');
          await execAsync(backCmd, { timeout: 60000 });
          console.log('[AGENT] Both-side manual duplex PDF print completed.');
          return true;
        }
      }

      const duplexSetting = isDuplex
        ? (effectivePdfOrient === 'LANDSCAPE' ? 'duplexshort' : 'duplexlong')
        : 'simplex';
      const pageRangeSetting = hasSpecificPages ? ',' + rawPageRange.toLowerCase() : '';
      const settings = 'copies=' + copies + ',' + colorSetting + ',' + duplexSetting + ',' + scaleMode + orientSetting + pageRangeSetting;
      const cmd = cleanPrinter
        ? '"' + sumatraPath + '" -print-to "' + cleanPrinter + '" -print-settings "' + settings + '" -silent "' + absolutePath + '"'
        : '"' + sumatraPath + '" -print-to-default -print-settings "' + settings + '" -silent "' + absolutePath + '"';

      console.log('[ENGINE] Executing hardware spool...');
      const { err } = await execAsync(cmd, { timeout: 60000 });
      if (err) console.warn('[AGENT] SumatraPDF notice: ' + err.message);
      else console.log('[AGENT] Document successfully queued in physical printer spooler.');
      return true;
    }

    const psPrint = cleanPrinter
      ? 'powershell -NoProfile -Command "Start-Process -FilePath ' + JSON.stringify(safePath) + ' -Verb PrintTo -ArgumentList ' + JSON.stringify(safePrinter) + ' -PassThru | ForEach-Object { Start-Sleep -Seconds 3; if (!$_.HasExited) { $_.Kill() } }"'
      : 'powershell -NoProfile -Command "Start-Process -FilePath ' + JSON.stringify(safePath) + ' -Verb Print -PassThru | ForEach-Object { Start-Sleep -Seconds 3; if (!$_.HasExited) { $_.Kill() } }"';

    await execAsync(psPrint);
    return true;
  } else {
    const lpOrient = rawOrient === 'LANDSCAPE' ? ' -o landscape' : rawOrient === 'PORTRAIT' ? ' -o portrait' : '';
    const lpDuplex = isDuplex
      ? (rawOrient === 'LANDSCAPE' ? ' -o sides=two-sided-short-edge' : ' -o sides=two-sided-long-edge')
      : ' -o sides=one-sided';
    const lpPages = hasSpecificPages && /^[0-9,\\-]+$/.test(rawPageRange) ? ' -P "' + rawPageRange + '"' : '';
    const lpCommand = cleanPrinter
      ? 'lp -d "' + cleanPrinter + '" -n ' + copies + lpDuplex + lpOrient + lpPages + ' "' + filePath + '"'
      : 'lp -n ' + copies + lpDuplex + lpOrient + lpPages + ' "' + filePath + '"';
    await execAsync(lpCommand);
    return true;
  }
}

async function pollPrintJobs() {
  try {
    const jobs = await apiRequest('/api/agent/jobs?shopSlug=' + encodeURIComponent(config.shopSlug), 'GET');

    if (Array.isArray(jobs) && jobs.length > 0) {
      for (const job of jobs) {
        if (processingJobs.has(job.orderNumber)) continue;
        processingJobs.add(job.orderNumber);

        console.log('\\n======================================================');
        console.log('[NEW ORDER] Paid Print Order Received: ' + job.orderNumber);
        console.log('[DOCUMENT]  ' + job.documentName);
        console.log('[CONFIG]    ' + job.config.copies + ' Copies | ' + job.config.colorMode + ' | ' + job.config.printSide);
        console.log('======================================================');

        try {
          await apiRequest('/api/agent/jobs/status', 'POST', {
            orderNumber: job.orderNumber,
            status: 'PRINTING',
            printerName: defaultPrinterName,
          });

          const localPdfPath = path.join(TEMP_DIR, job.orderNumber + '_' + job.fileKey);
          console.log('[DOWNLOAD] Downloading document...');
          await downloadFile(job.downloadUrl, localPdfPath);

          if (config.autoPrint) {
            await sendToPrinter(localPdfPath, defaultPrinterName, job.config);
          }

          await apiRequest('/api/agent/jobs/status', 'POST', {
            orderNumber: job.orderNumber,
            status: 'PRINTED',
            printerName: defaultPrinterName,
          });

          console.log('[SUCCESS] Order ' + job.orderNumber + ' printed successfully!\\n');
        } catch (jobErr) {
          console.error('[ERROR] Order ' + job.orderNumber + ' failed:', jobErr.message);
          await apiRequest('/api/agent/jobs/status', 'POST', {
            orderNumber: job.orderNumber,
            status: 'FAILED',
            errorMessage: jobErr.message,
          });
        } finally {
          processingJobs.delete(job.orderNumber);
        }
      }
    }
  } catch (err) {
    // Retry next interval
  }
}

async function start() {
  console.clear();
  console.log(
\`╔════════════════════════════════════════════════════════════╗
║             PRINTX SHOP DESKTOP PRINTER AGENT              ║
║         Automated Hardware Spooler for Xerox Stations      ║
╚════════════════════════════════════════════════════════════╝\`
  );

  console.log('📍 Connecting to Server : ' + config.serverUrl);
  console.log('🏪 Shop Slug           : ' + config.shopSlug);
  console.log('🖥️ Agent Name          : ' + config.agentName);

  await detectPrinters();
  console.log('\\n🖨️ Detected Hardware Printers (' + activePrinters.length + '):');
  activePrinters.forEach((p, idx) => {
    const isDef = p.name === defaultPrinterName ? ' (DEFAULT / ACTIVE)' : '';
    const isVirt = isVirtualPrinter(p.name) ? ' [VIRTUAL - SKIPPED]' : '';
    console.log('   ' + (idx + 1) + '. [' + (p.isOnline ? 'ONLINE' : 'OFFLINE') + '] ' + p.name + isDef + isVirt);
  });
  if (!defaultPrinterName) {
    console.warn('[WARNING] No physical printer selected! Connect your Canon/Epson/HP printer.');
  }

  console.log('\\n🚀 Agent is running and listening for customer print jobs...');
  console.log('   (Keep this window open on your shop computer)\\n');

  await sendHeartbeat();
  setInterval(sendHeartbeat, config.heartbeatIntervalMs);
  setInterval(pollPrintJobs, config.pollIntervalMs);
}

start();
`;

  const readmeTxt = `=======================================================
          PRINTX SHOP PRINTER CONNECTOR AGENT
=======================================================

SHOP NAME : ${shop.name}
SHOP SLUG : ${shop.slug}

QUICK SETUP:
----------------------------------------------
1. Right-click this ZIP file and click "Extract All..." to extract files to a folder.
2. Double-click "start-agent.bat".
3. That's it! The agent will automatically detect your connected Canon, HP, Epson, Brother, or any Xerox printer.

Whenever a customer pays for a print job via QR Standee, it will automatically print directly from your printer!
=======================================================
`;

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
