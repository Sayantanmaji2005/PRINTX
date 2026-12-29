/**
 * PrintX Shop Desktop Agent
 * Automated Hardware Printer Bridge & Spooler for Xerox Stations
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { exec, execSync } = require('child_process');
const os = require('os');
const readline = require('readline');

// Load Configuration
const configPath = path.join(__dirname, 'config.json');
let config = {
  serverUrl: process.env.SERVER_URL || 'https://printx-cib8.onrender.com',
  shopSlug: process.env.SHOP_SLUG || 'printx-shop',
  agentName: process.env.AGENT_NAME || 'Shop Counter PC',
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
    console.error('⚠️ Could not parse config.json, using defaults.');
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
  return /microsoft\s+print\s+to\s+pdf|microsoft\s+xps|onenote|send\s+to\s+onenote|^fax$|adobe\s+pdf|foxit.*pdf|cutepdf|bullzip|pdfcreator|nitro.*pdf|anydesk/i.test(name);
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

/**
 * 1. Discover local hardware printers on Windows / OS
 */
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
        '$res | ConvertTo-Json -Compress'
      ].join(' ');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      exec(`powershell -NoProfile -EncodedCommand ${encoded}`, { windowsHide: true }, (err, stdout) => {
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
      // Linux / macOS CUPS lpstat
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

/**
 * Helper to make HTTP JSON requests
 */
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

/**
 * 2. Send Heartbeat to Cloud Server
 */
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

    const res = await apiRequest('/api/agent/heartbeat', 'POST', payload);
    // console.log(`[${new Date().toLocaleTimeString()}] 💓 Heartbeat synced (${activePrinters.length} printers online)`);
  } catch (err) {
    console.error(`[${new Date().toLocaleTimeString()}] ⚠️ Server connection error: ${err.message}`);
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

/**
 * 3. Download PDF file from server
 */
function downloadFile(fileUrl, destinationPath) {
  return new Promise((resolve, reject) => {
    const url = new URL(fileUrl, config.serverUrl);
    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;

    const file = fs.createWriteStream(destinationPath);
    client.get(url.toString(), (res) => {
      if (res.statusCode !== 200) {
        return reject(new Error(`Failed to download file, HTTP ${res.statusCode}`));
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

function expandPageRange(rawRange, totalPages) {
  const total = Math.max(1, parseInt(totalPages, 10) || 1);
  const clean = (rawRange || 'all').toString().replace(/\s+/g, '').toLowerCase();
  if (!clean || clean === 'all') {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (clean === 'odd') {
    return Array.from({ length: total }, (_, i) => i + 1).filter((n) => n % 2 === 1);
  }
  if (clean === 'even') {
    return Array.from({ length: total }, (_, i) => i + 1).filter((n) => n % 2 === 0);
  }
  const set = new Set();
  for (const part of clean.split(',')) {
    if (!part) continue;
    if (part.includes('-')) {
      const [aStr, bStr] = part.split('-');
      const a = parseInt(aStr, 10);
      const b = parseInt(bStr, 10);
      if (!isNaN(a) && !isNaN(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(total, Math.max(a, b));
        for (let i = start; i <= end; i++) set.add(i);
      }
    } else {
      const num = parseInt(part, 10);
      if (!isNaN(num) && num >= 1 && num <= total) set.add(num);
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
      parts.push(start === end ? `${start}` : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  parts.push(start === end ? `${start}` : `${start}-${end}`);
  return parts.join(',');
}

function isManualDuplexPrinter(printerName) {
  if (config.manualDuplex === true) return true;
  if (config.manualDuplex === false) return false;
  const name = (printerName || '').toLowerCase();
  // Common manual-duplex inkjet models (Canon G10xx/G20xx/G30xx, Epson L31xx/L32xx, HP DeskJet/InkTank 3xx/4xx)
  if (/g[123]0\d{2}|g3010|g2010|g1010|l31\d{2}|l32\d{2}|deskjet|ink\s*tank\s*[34]\d{2}/i.test(name)) {
    return true;
  }
  return false;
}

function promptManualFlip(message) {
  return new Promise((resolve) => {
    process.stdout.write('\u0007');
    console.log('\n==============================================================');
    console.log('🔄 [MANUAL BOTH-SIDE PRINT] ' + message);
    console.log('   Flip the printed stack, place it back in the printer tray,');
    console.log('   and press [ENTER] to print the Back sides...');
    console.log('==============================================================');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('>>> Press [ENTER] when ready: ', () => {
      rl.close();
      resolve();
    });
  });
}

function execAsync(cmd, options = {}) {
  return new Promise((resolve) => {
    exec(cmd, { windowsHide: true, timeout: 45000, ...options }, (err) => {
      resolve(err || null);
    });
  });
}

/**
 * 4. Silent Print Execution on OS
 */
async function sendToPrinter(filePath, printerName, printConfig = {}) {
  const copies = parseInt(printConfig.copies) || 1;
  const isColor = (printConfig.colorMode || '').toUpperCase() === 'COLOR';
  const isDuplex = (printConfig.printSide || '').toUpperCase() === 'DOUBLE';
  const rawOrient = (printConfig.orientation || 'AUTO').toUpperCase();
  const detectedOrient = (printConfig.detectedOrientation || 'PORTRAIT').toUpperCase();
  const notesStr = (printConfig.notes || '').toString();
  const scaleMode = notesStr.includes('ActualSize')
    ? 'noscale'
    : notesStr.includes('ShrinkFit')
    ? 'shrink'
    : 'fit';
  const rawPageRange = (printConfig.pageRange || 'all').toString().replace(/\s+/g, '');
  const hasSpecificPages = rawPageRange && rawPageRange.toLowerCase() !== 'all' && /^([0-9,\-]+|odd|even)$/i.test(rawPageRange);
  const totalPages = parseInt(printConfig.totalPages || printConfig.pageCount) || 1;
  let cleanPrinter = (printerName || '').trim();
  if (!cleanPrinter || isVirtualPrinter(cleanPrinter)) {
    const fallbackPhys = selectBestPhysicalPrinter(activePrinters, config.preferredPrinter);
    if (!fallbackPhys || isVirtualPrinter(fallbackPhys)) {
      throw new Error(`No physical hardware printer detected (refusing virtual printer "${cleanPrinter || 'Windows Default'}")`);
    }
    cleanPrinter = fallbackPhys;
  }
  const ext = path.extname(filePath).toLowerCase();
  const isImage = ['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tif', '.tiff', '.webp'].includes(ext);
  const manualDuplex = isDuplex && isManualDuplexPrinter(cleanPrinter);

  console.log(`🖨️ Spooling to printer: "${cleanPrinter || 'DEFAULT'}" (Copies: ${copies}, Mode: ${isColor ? 'COLOR' : 'BW'}, Duplex: ${isDuplex ? (manualDuplex ? 'DOUBLE (MANUAL 2-PASS)' : 'DOUBLE (AUTO)') : 'SINGLE'}, Orientation: ${rawOrient}, Scale: ${scaleMode}, Pages: ${hasSpecificPages ? rawPageRange : 'ALL'})`);

  if (process.platform === 'win32') {
    const absolutePath = path.resolve(filePath);
    const safePath = absolutePath.replace(/'/g, "''").replace(/"/g, '""');
    const safePrinter = cleanPrinter.replace(/'/g, "''").replace(/"/g, '""');

    if (isImage) {
      const printImagePass = async (passCopies, useHardwareDuplex) => {
        const landscapeRule =
          rawOrient === 'LANDSCAPE'
            ? '$script:wantLandscape = $true;'
            : rawOrient === 'PORTRAIT'
            ? '$script:wantLandscape = $false;'
            : '$script:wantLandscape = ($script:img.Width -gt $script:img.Height);';

        const duplexLine = useHardwareDuplex
          ? '$doc.PrinterSettings.Duplex = if ($script:wantLandscape) { [System.Drawing.Printing.Duplex]::Horizontal } else { [System.Drawing.Printing.Duplex]::Vertical };'
          : '$doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Simplex;';

        const psScript = `
Add-Type -AssemblyName System.Drawing;
$doc = New-Object System.Drawing.Printing.PrintDocument;
if ('${safePrinter}' -ne '') { $doc.PrinterSettings.PrinterName = '${safePrinter}'; }
$doc.PrinterSettings.Copies = 1;
$doc.DefaultPageSettings.Color = ${isColor ? '$true' : '$false'};
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);
$doc.PrinterSettings.DefaultPageSettings.Color = ${isColor ? '$true' : '$false'};
$doc.PrinterSettings.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12, 12, 12, 12);
$script:img = [System.Drawing.Image]::FromFile('${safePath}');
try {
  $orientProp = $script:img.PropertyItems | Where-Object { $_.Id -eq 0x0112 } | Select-Object -First 1;
  if ($orientProp -and $orientProp.Value.Length -ge 2) {
    $ov = [BitConverter]::ToUInt16($orientProp.Value, 0);
    if ($ov -eq 6) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone); }
    elseif ($ov -eq 3) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate180FlipNone); }
    elseif ($ov -eq 8) { $script:img.RotateFlip([System.Drawing.RotateFlipType]::Rotate270FlipNone); }
  }
} catch {}
${landscapeRule}
${duplexLine}
$doc.DefaultPageSettings.Landscape = $script:wantLandscape;
$doc.PrinterSettings.DefaultPageSettings.Landscape = $script:wantLandscape;
$script:pagesRemaining = ${passCopies};
$doc.add_QueryPageSettings({
  param($s, $e);
  $e.PageSettings.Landscape = $script:wantLandscape;
  $e.PageSettings.Color = ${isColor ? '$true' : '$false'};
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
if ($script:img) {
  $script:img.Dispose();
  $script:img = $null;
}
`;
        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
        const err = await execAsync(`powershell -NoProfile -EncodedCommand ${encoded}`);
        if (err) {
          console.warn(`⚠️ .NET image print fallback, trying mspaint...`);
          await execAsync(`mspaint.exe /pt "${safePath}" "${safePrinter}"`);
        }
      };

      if (isDuplex && copies >= 2 && manualDuplex) {
        const frontCopies = Math.ceil(copies / 2);
        const backCopies = Math.floor(copies / 2);
        await printImagePass(frontCopies, false);
        await promptManualFlip(`Image Front sides (${frontCopies} copies) printed!`);
        if (backCopies > 0) await printImagePass(backCopies, false);
      } else {
        await printImagePass(copies, isDuplex && copies >= 2 && !manualDuplex);
      }
      console.log(`✅ [HARDWARE] Image document spooled successfully to ${safePrinter}!`);
      return true;
    }

    const sumatraPath = path.join(__dirname, 'SumatraPDF.exe');
    if (fs.existsSync(sumatraPath)) {
      const effectivePdfOrient = rawOrient === 'AUTO' ? detectedOrient : rawOrient;
      const orientSetting = effectivePdfOrient === 'LANDSCAPE' ? ',landscape' : effectivePdfOrient === 'PORTRAIT' ? ',portrait' : '';

      const runSumatra = async (duplexFlag, rangeArg) => {
        const pageRangeSetting = rangeArg ? `,${rangeArg}` : '';
        const settings = `copies=${copies},${isColor ? 'color' : 'monochrome'},${duplexFlag},${scaleMode}${orientSetting}${pageRangeSetting}`;
        const cmd = cleanPrinter
          ? `"${sumatraPath}" -print-to "${cleanPrinter}" -print-settings "${settings}" -silent "${absolutePath}"`
          : `"${sumatraPath}" -print-to-default -print-settings "${settings}" -silent "${absolutePath}"`;

        console.log(`[ENGINE] Executing hardware spool: ${cmd}`);
        const err = await execAsync(cmd);
        if (err) console.warn(`⚠️ SumatraPDF print notice: ${err.message}`);
      };

      const selectedPages = expandPageRange(rawPageRange, totalPages);
      if (isDuplex && selectedPages.length >= 2 && manualDuplex) {
        const frontPages = selectedPages.filter((_, idx) => idx % 2 === 0);
        const backPages = selectedPages.filter((_, idx) => idx % 2 === 1);
        const frontRange = compressPageNumbers(frontPages);
        const backRange = compressPageNumbers(backPages);

        await runSumatra('simplex', frontRange);
        await promptManualFlip(`Front sides (Pages: ${frontRange}) printed!`);
        if (backRange) {
          await runSumatra('simplex', backRange);
        }
      } else {
        const duplexFlag = isDuplex
          ? effectivePdfOrient === 'LANDSCAPE'
            ? 'duplexshort'
            : 'duplexlong'
          : 'simplex';
        const pageRangeArg = hasSpecificPages ? rawPageRange.toLowerCase() : '';
        await runSumatra(duplexFlag, pageRangeArg);
      }

      console.log(`✅ [HARDWARE] Document successfully spooled to printer!`);
      return true;
    }

    // Fallback: PowerShell PrintTo if SumatraPDF is missing
    const psPrint = cleanPrinter
      ? `powershell -NoProfile -Command "Start-Process -FilePath ${JSON.stringify(safePath)} -Verb PrintTo -ArgumentList ${JSON.stringify(safePrinter)} -PassThru | ForEach-Object { Start-Sleep -Seconds 3; if (!$_.HasExited) { $_.Kill() } }"`
      : `powershell -NoProfile -Command "Start-Process -FilePath ${JSON.stringify(safePath)} -Verb Print -PassThru | ForEach-Object { Start-Sleep -Seconds 3; if (!$_.HasExited) { $_.Kill() } }"`;

    await execAsync(psPrint);
    console.log(`ℹ️ Spooled via Windows default handler.`);
    return true;
  } else {
    // Linux / Mac lp command
    const lpOrient = rawOrient === 'LANDSCAPE' ? ' -o landscape' : rawOrient === 'PORTRAIT' ? ' -o portrait' : '';
    const lpDuplex = isDuplex
      ? rawOrient === 'LANDSCAPE'
        ? ' -o sides=two-sided-short-edge'
        : ' -o sides=two-sided-long-edge'
      : ' -o sides=one-sided';
    const lpPages = hasSpecificPages && /^[0-9,\-]+$/.test(rawPageRange) ? ` -P "${rawPageRange}"` : '';
    const lpCommand = cleanPrinter
      ? `lp -d "${cleanPrinter}" -n ${copies}${lpOrient}${lpDuplex}${lpPages} "${filePath}"`
      : `lp -n ${copies}${lpOrient}${lpDuplex}${lpPages} "${filePath}"`;
    await execAsync(lpCommand);
    return true;
  }
}

/**
 * 5. Main Poll Cycle for Incoming Paid Print Jobs
 */
async function pollPrintJobs() {
  try {
    const jobs = await apiRequest(`/api/agent/jobs?shopSlug=${encodeURIComponent(config.shopSlug)}`, 'GET');

    if (Array.isArray(jobs) && jobs.length > 0) {
      for (const job of jobs) {
        if (processingJobs.has(job.orderNumber)) continue;
        processingJobs.add(job.orderNumber);

        console.log(`\n======================================================`);
        console.log(`🔔 NEW PAID PRINT ORDER RECEIVED: ${job.orderNumber}`);
        console.log(`📄 Document: ${job.documentName}`);
        console.log(`⚙️ Config: ${job.config.copies} Copies | ${job.config.colorMode} | ${job.config.printSide} | Pages: ${job.config.totalPages}`);
        console.log(`======================================================`);

        try {
          // A. Mark Status PRINTING
          await apiRequest('/api/agent/jobs/status', 'POST', {
            orderNumber: job.orderNumber,
            status: 'PRINTING',
            printerName: defaultPrinterName,
          });

          // B. Download PDF
          const localPdfPath = path.join(TEMP_DIR, `${job.orderNumber}_${job.fileKey}`);
          console.log(`📥 Downloading document from server...`);
          await downloadFile(job.downloadUrl, localPdfPath);

          // C. Send to physical hardware printer
          if (config.autoPrint) {
            await sendToPrinter(localPdfPath, defaultPrinterName, job.config);
          } else {
            console.log(`ℹ️ Auto-print is disabled in config. Saved to ${localPdfPath}`);
          }

          // D. Mark Status PRINTED
          await apiRequest('/api/agent/jobs/status', 'POST', {
            orderNumber: job.orderNumber,
            status: 'PRINTED',
            printerName: defaultPrinterName,
          });

          console.log(`✅ [ORDER ${job.orderNumber}] PRINT COMPLETED SUCCESSFULLY!`);
        } catch (jobErr) {
          console.error(`❌ [ORDER ${job.orderNumber}] Print failed:`, jobErr.message);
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
    // Silent fail on server network interruption
  }
}

/**
 * Start Agent
 */
async function start() {
  console.clear();
  console.log(`
╔════════════════════════════════════════════════════════════╗
║             PRINTX SHOP DESKTOP PRINTER AGENT              ║
║         Automated Hardware Spooler for Xerox Stations      ║
╚════════════════════════════════════════════════════════════╝
`);

  console.log(`📍 Connecting to Server : ${config.serverUrl}`);
  console.log(`🏪 Shop Slug           : ${config.shopSlug}`);
  console.log(`🖥️ Agent Name          : ${config.agentName}`);

  await detectPrinters();
  console.log(`\n🖨️ Detected Hardware Printers (${activePrinters.length}):`);
  activePrinters.forEach((p, idx) => {
    const isDef = p.name === defaultPrinterName ? ' (DEFAULT / ACTIVE)' : '';
    const isVirt = isVirtualPrinter(p.name) ? ' [VIRTUAL - SKIPPED]' : '';
    console.log(`   ${idx + 1}. [${p.isOnline ? 'ONLINE' : 'OFFLINE'}] ${p.name}${isDef}${isVirt}`);
  });
  if (!defaultPrinterName) {
    console.warn('⚠️ WARNING: No physical printer selected! Connect your Canon/Epson/HP USB printer.');
  }

  console.log(`\n🚀 Agent is running and listening for customer print jobs...`);
  console.log(`   (Keep this window open on your shop computer)\n`);

  // Initial heartbeat
  await sendHeartbeat();

  // Periodic heartbeat
  setInterval(sendHeartbeat, config.heartbeatIntervalMs);

  // Periodic job poll
  setInterval(pollPrintJobs, config.pollIntervalMs);
}

start();
