// openapi.json üretir: `npm run openapi -w packages/api-contract` (önce tsc -b).
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { generateOpenApiDocument } from '../dist/index.js'

const out = fileURLToPath(new URL('../openapi.json', import.meta.url))
writeFileSync(out, JSON.stringify(generateOpenApiDocument(), null, 2) + '\n')
console.log(`wrote ${out}`)
