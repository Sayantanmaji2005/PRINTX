# =====================================================================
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
        (Join-Path $env:ProgramFiles "SumatraPDF\SumatraPDF.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "SumatraPDF\SumatraPDF.exe"),
        (Join-Path $env:LOCALAPPDATA "SumatraPDF\SumatraPDF.exe"),
        (Join-Path $env:USERPROFILE "OneDrive\Desktop\PRINTX\agent\SumatraPDF.exe"),
        (Join-Path $env:USERPROFILE "Desktop\PRINTX\agent\SumatraPDF.exe")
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
$shopSlug = "printx-shop"
$agentName = "Shop Counter PC"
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
    return ($name -match '(?i)(microsoft\s+print\s+to\s+pdf|microsoft\s+xps|onenote|send\s+to\s+onenote|^fax$|adobe\s+pdf|foxit.*pdf|cutepdf|bullzip|pdfcreator|nitro.*pdf|anydesk)')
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
    $clean = if ($rawRange) { ($rawRange -replace '\s+', '').ToLower() } else { "all" }
    if ($totalPages -le 0) { return @() }
    if ($clean -eq "" -or $clean -eq "all") { return @(1..$totalPages) }
    if ($clean -eq "odd") { return @(1..$totalPages | Where-Object { $_ % 2 -eq 1 }) }
    if ($clean -eq "even") { return @(1..$totalPages | Where-Object { $_ % 2 -eq 0 }) }
    $set = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($part in ($clean -split ',')) {
        if ($part -match '^(\d+)-(\d+)$') {
            $a = [int]$matches[1]; $b = [int]$matches[2]
            $lo = [Math]::Max(1, [Math]::Min($a, $b))
            $hi = [Math]::Min($totalPages, [Math]::Max($a, $b))
            for ($p = $lo; $p -le $hi; $p++) { [void]$set.Add($p) }
        } elseif ($part -match '^\d+$') {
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
    if ($printerName -match '(?i)(canon\s*(g[1-4]\d{3}|pixma\s*g|e[45]\d{2}|mg2\d{3}|ip\d{4})|hp\s*(deskjet\s*[12]|ink\s*tank\s*[34])|epson\s*(l[1-5]\d{2}|ecotank\s*l[1-3]))') {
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
                ($message + "`r`n`r`nFlip the printed pages, place them back in the paper tray, then click OK to print Side 2."),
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
        $pageMatches = [regex]::Matches($text, '/Type\s*/Page(?![sS])\b')
        if ($pageMatches.Count -gt 0) { return $pageMatches.Count }
        $countMatches = [regex]::Matches($text, '/Count\s+(\d+)')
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
    $rawPageRange = if ($printConfig.pageRange) { ($printConfig.pageRange.ToString() -replace '\s+', '') } else { "all" }
    $hasSpecificPages = ($rawPageRange -ne "" -and $rawPageRange.ToLower() -ne "all" -and $rawPageRange -match '^([0-9,\-]+|odd|even)$')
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
                Start-Process -FilePath "mspaint.exe" -ArgumentList "/pt `"$cleanPath`" `"$printerName`"" -Wait -WindowStyle Hidden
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
                    Start-Process -FilePath $sumatraExe -ArgumentList "-print-to `"$printerName`" -print-settings `"$frontSettings`" -silent `"$cleanPath`"" -Wait -WindowStyle Hidden
                    if ($backRange) {
                        Request-ManualFlip ("Side 1 printed (Pages: $frontRange). Flip printed stack & put back in tray for Side 2 (Pages: $backRange).")
                        Write-Host ("[DUPLEX] Manual-duplex Pass 2: Side 2 pages [$backRange]") -ForegroundColor Yellow
                        $backSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + "," + $backRange
                        Start-Process -FilePath $sumatraExe -ArgumentList "-print-to `"$printerName`" -print-settings `"$backSettings`" -silent `"$cleanPath`"" -Wait -WindowStyle Hidden
                    }
                    Write-Host "   [SUCCESS] PDF both-side manual duplex print completed." -ForegroundColor Green
                    return
                } elseif ($totalPages -eq 0 -and (-not $hasSpecificPages)) {
                    Write-Host ("[DUPLEX] Manual-duplex printer ($printerName) Pass 1: Odd pages") -ForegroundColor Yellow
                    $frontSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + ",odd"
                    Start-Process -FilePath $sumatraExe -ArgumentList "-print-to `"$printerName`" -print-settings `"$frontSettings`" -silent `"$cleanPath`"" -Wait -WindowStyle Hidden
                    Request-ManualFlip "Odd pages printed. Flip printed stack & reload tray for Even pages."
                    Write-Host ("[DUPLEX] Manual-duplex Pass 2: Even pages") -ForegroundColor Yellow
                    $backSettings = $colorSetting + ",simplex," + $scaleMode + $orientArg + $copiesArg + ",even"
                    Start-Process -FilePath $sumatraExe -ArgumentList "-print-to `"$printerName`" -print-settings `"$backSettings`" -silent `"$cleanPath`"" -Wait -WindowStyle Hidden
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

            Start-Process -FilePath $sumatraExe -ArgumentList "-print-to `"$printerName`" -print-settings `"$settings`" -silent `"$cleanPath`"" -Wait -WindowStyle Hidden
            Write-Host "   [SUCCESS] PDF print spooled successfully via engine." -ForegroundColor Green
            return
        } catch {
            Write-Host ("[WARNING] SumatraPDF notice: " + $_.Exception.Message) -ForegroundColor Yellow
        }
    }

    # C. Standard Windows Shell PrintTo fallback
    try {
        Start-Process -FilePath $cleanPath -Verb PrintTo -ArgumentList "`"$printerName`"" -PassThru -WindowStyle Hidden | Out-Null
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
