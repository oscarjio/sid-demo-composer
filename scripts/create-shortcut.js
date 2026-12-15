'use strict';

/**
 * create-shortcut.js
 *
 * Creates:
 *   1. SID Demo Composer.vbs  — launcher in the project root (no console window)
 *   2. %USERPROFILE%\Desktop\SID Demo Composer.lnk — Desktop shortcut
 *   3. (optional) Start Menu shortcut
 *
 * Uses PowerShell to create the .lnk file (built into every modern Windows).
 */

const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const LAUNCHER_VBS = path.join(ROOT, 'SID Demo Composer.vbs');
const DESKTOP = path.join(process.env.USERPROFILE || 'C:\\Users\\Public', 'Desktop');
const START_MENU = path.join(
  process.env.APPDATA || 'C:\\Users\\Public\\AppData\\Roaming',
  'Microsoft', 'Windows', 'Start Menu', 'Programs'
);

// Step 1: Write the VBS launcher (hides console window)
function writeLauncher() {
  const vbs = [
    "' SID Demo Composer launcher (no console window).",
    "' Finds its own folder, so it keeps working if the project is moved.",
    'Dim shell, fso, root',
    'Set shell = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'root = fso.GetParentFolderName(WScript.ScriptFullName)',
    "' ELECTRON_RUN_AS_NODE (set by some editors/tools) makes electron.exe run as plain Node and exit silently.",
    'On Error Resume Next',
    'shell.Environment("Process").Remove "ELECTRON_RUN_AS_NODE"',
    'On Error GoTo 0',
    'shell.CurrentDirectory = root',
    'shell.Run Chr(34) & root & "\\node_modules\\electron\\dist\\electron.exe" & Chr(34) & " .", 0, False',
    'Set shell = Nothing',
    ''
  ].join('\r\n');
  fs.writeFileSync(LAUNCHER_VBS, vbs, 'latin1');
  console.log(`[OK] Wrote launcher: ${LAUNCHER_VBS}`);
}

// Step 2: Create a .lnk using PowerShell
function createLnk(lnkPath, targetVbs) {
  const ps = `
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut('${lnkPath.replace(/'/g, "''")}')
$Shortcut.TargetPath = 'wscript.exe'
$Shortcut.Arguments = '"${targetVbs.replace(/'/g, "''")}"'
$Shortcut.WorkingDirectory = '${ROOT.replace(/'/g, "''")}'
$Shortcut.Description = 'SID Demo Composer — C64 SID tune generator'
$Shortcut.WindowStyle = 1
$Shortcut.Save()
`;
  try {
    execSync(`powershell -NoProfile -NonInteractive -Command "${ps.replace(/\n/g, ' ').replace(/"/g, '\\"')}"`, {
      stdio: 'pipe',
      timeout: 15000
    });
    console.log(`[OK] Created shortcut: ${lnkPath}`);
  } catch (e) {
    // Fallback: try with a temp ps1 file
    const tmpPs1 = path.join(ROOT, '_tmp_shortcut.ps1');
    try {
      fs.writeFileSync(tmpPs1, ps, 'utf8');
      execSync(`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${tmpPs1}"`, {
        stdio: 'pipe',
        timeout: 15000
      });
      console.log(`[OK] Created shortcut (via ps1): ${lnkPath}`);
    } catch (e2) {
      console.error(`[WARN] Could not create shortcut at ${lnkPath}: ${e2.message}`);
    } finally {
      try { fs.unlinkSync(tmpPs1); } catch {}
    }
  }
}

function main() {
  console.log('=== SID Demo Composer — create-shortcut ===\n');

  // Warn if electron not installed yet
  if (!fs.existsSync(ELECTRON_EXE)) {
    console.warn(`[WARN] Electron not found at ${ELECTRON_EXE}`);
    console.warn('       Run npm install first. Shortcut will still be created but may not work yet.');
  }

  // 1. Write VBS launcher
  writeLauncher();

  // 2. Desktop shortcut
  const desktopLnk = path.join(DESKTOP, 'SID Demo Composer.lnk');
  createLnk(desktopLnk, LAUNCHER_VBS);

  // 3. Start Menu shortcut (best-effort)
  try {
    if (fs.existsSync(START_MENU)) {
      const startLnk = path.join(START_MENU, 'SID Demo Composer.lnk');
      createLnk(startLnk, LAUNCHER_VBS);
    }
  } catch {}

  console.log('\nDone. Run "npm start" to launch the app.');
}

main();
