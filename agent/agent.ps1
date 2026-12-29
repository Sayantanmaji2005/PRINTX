# =====================================================================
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
$shopSlug = "printx-shop"
$agentName = "Shop Counter PC"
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

# 2. Function to detect physical printers
function Get-ShopPrinters {
    try {
        $printers = Get-CimInstance Win32_Printer | Select-Object Name, DriverName, Default, WorkOffline
        $list = @()
        foreach ($p in $printers) {
            $list += @{
                name = $p.Name
                driverName = if ($p.DriverName) { $p.DriverName } else { "Standard Driver" }
                isDefault = [bool]$p.Default
                isOnline = -not [bool]$p.WorkOffline
            }
        }
        return $list
    } catch {
        return @(@{
            name = "Default Local Printer"
            driverName = "Generic Driver"
            isDefault = $true
            isOnline = $true
        })
    }
}

$activePrinters = Get-ShopPrinters
Write-Host ("[HARDWARE] Detected Printers (" + $activePrinters.Count + "):") -ForegroundColor Yellow
$defaultPrinter = ""
$idx = 1
foreach ($p in $activePrinters) {
    $tag = if ($p.isOnline) { "ONLINE" } else { "OFFLINE" }
    $def = if ($p.isDefault) { " (DEFAULT / ACTIVE)" } else { "" }
    if ($p.isDefault -and [string]::IsNullOrEmpty($defaultPrinter)) {
        $defaultPrinter = $p.name
    }
    $color = if ($p.isOnline) { [ConsoleColor]::White } else { [ConsoleColor]::DarkYellow }
    Write-Host ("   " + $idx + ". [" + $tag + "] " + $p.name + $def) -ForegroundColor $color
    $idx++
}

if ([string]::IsNullOrEmpty($defaultPrinter) -and $activePrinters.Count -gt 0) {
    $defaultPrinter = $activePrinters[0].name
}

if (-not [string]::IsNullOrEmpty($preferredPrinter)) {
    $defaultPrinter = $preferredPrinter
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

# 4. Silent Print Spooling Function
function Invoke-SilentPrint([string]$filePath, [string]$printerName, $printConfig) {
    $copies = if ($printConfig.copies) { [int]$printConfig.copies } else { 1 }
    $mode = if ($printConfig.colorMode) { $printConfig.colorMode } else { "BW" }
    $side = if ($printConfig.printSide) { $printConfig.printSide } else { "SINGLE" }
    $rawOrient = if ($printConfig.orientation) { $printConfig.orientation.ToString().ToUpper() } else { "AUTO" }
    $detectedOrient = if ($printConfig.detectedOrientation) { $printConfig.detectedOrientation.ToString().ToUpper() } else { "PORTRAIT" }
    $notesStr = if ($printConfig.notes) { $printConfig.notes.ToString() } else { "" }
    $scaleMode = if ($notesStr -match 'ActualSize') { "noscale" } elseif ($notesStr -match 'ShrinkFit') { "shrink" } else { "fit" }
    $rawPageRange = if ($printConfig.pageRange) { ($printConfig.pageRange.ToString() -replace '\s+', '') } else { "all" }
    $hasSpecificPages = ($rawPageRange -ne "" -and $rawPageRange.ToLower() -ne "all" -and $rawPageRange -match '^([0-9,\-]+|odd|even)$')
    $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
    $cleanPath = (Resolve-Path $filePath).Path
    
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
            $printDoc = New-Object System.Drawing.Printing.PrintDocument
            $printDoc.PrinterSettings.PrinterName = $printerName
            $printDoc.PrinterSettings.Copies = $copies
            $isColorBool = ($mode -ne "BW" -and $mode -ne "MONOCHROME")
            $printDoc.DefaultPageSettings.Color = $isColorBool
            $printDoc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12)
            $printDoc.PrinterSettings.DefaultPageSettings.Color = $isColorBool
            $printDoc.PrinterSettings.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12)
            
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
            $printDoc.DefaultPageSettings.Landscape = $script:wantLandscape
            $printDoc.PrinterSettings.DefaultPageSettings.Landscape = $script:wantLandscape
            $script:wantColorPrint = $isColorBool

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
                $e.HasMorePages = $false
            })
            
            $printDoc.Print()
            $printDoc.Dispose()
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
            $settings = "copies=" + $copies
            if ($mode -eq "COLOR") { $settings += ",color" } else { $settings += ",monochrome" }
            if ($side -eq "DOUBLE") { $settings += ",duplex" } else { $settings += ",simplex" }
            $settings += "," + $scaleMode
            if ($effectivePdfOrient -eq "LANDSCAPE") { $settings += ",landscape" } elseif ($effectivePdfOrient -eq "PORTRAIT") { $settings += ",portrait" }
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
