// Keeps this computer from falling asleep while the robot is out: its map is
// recorded here. The screen may still go dark. Returns what lets it sleep again.
import { spawn } from 'node:child_process';

export function keepAwake() {
  if (process.platform !== 'win32') return () => {};
  // Windows counts the wish for as long as the program that made it runs, so a
  // small one waits in the background, and ends with this one at the latest.
  const script = `$k = Add-Type -Name K -Namespace W -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
[void]$k::SetThreadExecutionState([uint32]2147483649)
while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 5 }`;
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, stdio: 'ignore' });
  child.on('error', () => {});
  return () => child.kill();
}
