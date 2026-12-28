// Secrets that an agent may use without reading them: tokens, passwords, keys.
// The value stays in the vault. A small script asks the door for it and starts one command with it in its environment, so it does not pass through the chat or the model.
// This keeps a value out of sight, it does not lock it: whoever may use a secret can also print it.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LocalHarness, Secret } from './keep.ts'

const place = (data: string, id: string): string => join(data, 'secrets', id + (process.platform === 'win32' ? '.ps1' : '.sh'))
/** A script for each agent, because each one has a key of its own. Returns how to write it in a command. */
export function helper(data: string, h: LocalHarness, base: string): string {
  const file = place(data, h.id), win = process.platform === 'win32'
  mkdirSync(join(data, 'secrets'), { recursive: true, mode: 0o700 })
  // The key of the agent goes through a pipe and not in the arguments, which every program on the computer can list.
  writeFileSync(file, win ? `# Written by Airflow. Runs one command with some secrets in its environment.
$ErrorActionPreference = 'Stop'
$i = [array]::IndexOf($args, 'run')
if ($i -lt 1 -or $i -ge $args.Count - 1) { [Console]::Error.WriteLine('usage: <this script> NAME [NAME...] run command [arguments]'); exit 2 }
foreach ($name in $args[0..($i - 1)]) {
  try { $value = Invoke-RestMethod -Method Post -Uri '${base}/secret' -Headers @{ Authorization = 'Bearer ${h.token}' } -ContentType 'application/json' -Body (ConvertTo-Json @{ name = $name }) } catch { [Console]::Error.WriteLine("Airflow did not give the secret $name"); exit 3 }
  [Environment]::SetEnvironmentVariable($name, $value.value, 'Process')
}
$command = $args[$i + 1]
$rest = @(); if ($args.Count -gt $i + 2) { $rest = $args[($i + 2)..($args.Count - 1)] }
$ErrorActionPreference = 'Continue'
& $command @rest
exit $LASTEXITCODE
` : `#!/bin/sh
# Written by Airflow. Runs one command with some secrets in its environment.
use() { echo 'usage: <this script> NAME [NAME...] run command [arguments]' >&2; exit 2; }
[ "$1" = run ] && use
while [ $# -gt 0 ] && [ "$1" != run ]; do
  case "$1" in ''|[0-9]*|*[!A-Z0-9_]*) use ;; esac
  value=$(printf 'header = "Authorization: Bearer ${h.token}"\\n' | curl -sf -m 10 -K - -d "{\\"name\\":\\"$1\\",\\"plain\\":true}" '${base}/secret'; s=$?; echo x; exit $s) || { echo "Airflow did not give the secret $1" >&2; exit 3; }
  export "$1=\${value%x}"
  shift
done
[ $# -gt 1 ] || use
shift
unset value
exec "$@"
`, { mode: 0o700 })
  if (!win) chmodSync(file, 0o700)
  return win ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${file.replaceAll('\\', '/')}"` : `'${file.replaceAll("'", "'\\''")}'`
}
export const dropHelper = (data: string, id: string): void => rmSync(place(data, id), { force: true })
export const secretsOf = (all: Secret[] | undefined, id: string): Secret[] => (all ?? []).filter((x) => x.agents.includes(id))
