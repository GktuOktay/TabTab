import kullanim from '../../../../../docs/kilavuz/kullanim.md?raw'
import kurulum from '../../../../../docs/kilavuz/kurulum.md?raw'
import sss from '../../../../../docs/kilavuz/sss.md?raw'
import mcp from '../../../../../docs/kilavuz/mcp-baglantisi.md?raw'
import standart from '../../../../../docs/kilavuz/ajan-standardi.md?raw'
import api from '../../../../../docs/kilavuz/api-anahtarlari.md?raw'
import penpot from '../../../../../docs/kilavuz/penpot.md?raw'
import gecis from '../../../../../docs/kilavuz/gecis.md?raw'
import tasima from '../../../../../docs/kilavuz/tasima.md?raw'
import runner from '../../../../../docs/kilavuz/runner.md?raw'
import { GUIDE_META, type GuideMeta } from './guideMeta'
import { parseMarkdown, sections, type Block, type Section } from './parse'

/** Kılavuzlar derleme sırasında pakete girer (Vite `?raw`); çalışma zamanında ağ isteği yoktur. */
const RAW: Record<string, string> = { kullanim, kurulum, sss, 'mcp-baglantisi': mcp, 'ajan-standardi': standart, 'api-anahtarlari': api, penpot, gecis, tasima, runner }

export interface Guide extends GuideMeta {
  blocks: Block[]
  sections: Section[]
}

export const GUIDES: Guide[] = GUIDE_META.map((m) => {
  const blocks = parseMarkdown(RAW[m.slug] ?? '')
  return { ...m, blocks, sections: sections(blocks) }
})
