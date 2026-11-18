// Tek satır JSON günlük. Gizli değerler (token) bilinirse her çıktıdan silinir; token yine de hiçbir alana yazılmaz.

export interface Logger {
  info(msg: string, f?: Record<string, unknown>): void
  warn(msg: string, f?: Record<string, unknown>): void
  error(msg: string, f?: Record<string, unknown>): void
}

export function createLogger(write: (line: string) => void, secrets: () => string[] = () => []): Logger {
  const emit = (level: string, msg: string, f: Record<string, unknown> = {}): void => {
    let line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...f })
    for (const s of secrets()) if (s.length >= 8) line = line.split(s).join('[redacted]')
    write(line)
  }
  return { info: (m, f) => emit('info', m, f), warn: (m, f) => emit('warn', m, f), error: (m, f) => emit('error', m, f) }
}

export const silentLogger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined }
