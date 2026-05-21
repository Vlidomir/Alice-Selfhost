import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function speak(text) {
  if (process.env.SPEAK_ENABLED === 'false') {
    return Promise.resolve();
  }

  if (process.platform !== 'win32') {
    console.log(`[speak skipped: unsupported platform] ${text}`);
    return Promise.resolve();
  }

  const safeText = String(text || '').trim();
  if (!safeText) {
    return Promise.resolve();
  }

  return speakWithTempScript(safeText);
}

async function speakWithTempScript(text) {
  const scriptDir = join(tmpdir(), 'open-claw-alice');
  const scriptPath = join(scriptDir, `speak-${process.pid}-${Date.now()}.ps1`);
  const escapedText = text.replace(/'/g, "''");
  const command = `
Add-Type -AssemblyName System.Speech;
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer;
$speaker.Rate = 0;
$speaker.Volume = 100;
$speaker.Speak('${escapedText}');
`;

  await mkdir(scriptDir, { recursive: true });
  await writeFile(scriptPath, command, 'utf16le');
  return runPowerShellFile(scriptPath);
}

function runPowerShellFile(scriptPath) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath
    ], {
      windowsHide: true
    });

    let stderr = '';
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr || `PowerShell exited with code ${code}`));
      }
    });
  });
}
