import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// worker_threads testleri derlenmiş `dist/jobs/worker-entry.js` ister; artımlı `tsc -b` ile güncel tutulur.
export default function setup(): void {
  const cwd = fileURLToPath(new URL('..', import.meta.url))
  execFileSync('npx', ['tsc', '-b'], { cwd, stdio: 'inherit' })
}
