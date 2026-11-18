import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino'

// Gizli alan maskeleme (spec-0001 §13, KA-27): token, çerez, assertion gövdesi log'a yazılmaz.
// pino `*` yalnız tek düzey eşler; bu yüzden başlık/gövde yolları ayrıca sayılır.
export const REDACT_PATHS: string[] = [
  'authorization',
  'cookie',
  'set-cookie',
  'headers.authorization',
  'headers.cookie',
  'headers["set-cookie"]',
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.authorization',
  '*.cookie',
  '*.assertion',
  '*.token',
  '*.enrollCode',
  '*.csrfToken',
  '*.*.assertion',
  '*.*.token',
  '*.*.enrollCode',
  '*.*.csrfToken',
  'body.assertion',
  'body.token',
  'body.enrollCode',
  'body.csrfToken',
]

export const REDACT_CENSOR = '[redacted]'

export function loggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR },
    // `level` sayı yerine ad; `pid`/`hostname` gürültüsü yok.
    formatters: { level: (label) => ({ level: label }) },
    base: null,
    timestamp: pino.stdTimeFunctions.isoTime,
  }
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return destination ? pino(loggerOptions(level), destination) : pino(loggerOptions(level))
}
