import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CsvExportButton } from './CsvExportButton'
import { CSV_BOM } from './csv'

// Düğmeye basınca süzülmüş satırlar BOM'lu CSV olarak indirilir; formül hücreleri kaçışlanır.
describe('CsvExportButton', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('görünen satırları Türkçe başlıklarla, dosya adı .csv ile indirir', () => {
    const parts: string[] = []
    const created: Blob[] = []
    class CapturingBlob {
      constructor(p: BlobPart[]) {
        parts.push(p.join(''))
      }
    }
    vi.stubGlobal('Blob', CapturingBlob)
    vi.stubGlobal('URL', { ...URL, createObjectURL: (b: Blob) => (created.push(b), 'blob:test'), revokeObjectURL: () => {} })
    const clicks: string[] = []
    const origClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicks.push(this.download)
    }
    try {
      render(
        <CsvExportButton
          filename="sorular"
          columns={[
            { header: 'No', value: (r: { key: string }) => r.key },
            { header: 'Soru', value: (r: { key: string; title: string }) => r.title },
          ]}
          rows={[{ key: 'S-1', title: '=cmd|"x"' }]}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'CSV indir' }))
    } finally {
      HTMLAnchorElement.prototype.click = origClick
    }
    expect(clicks).toEqual(['sorular.csv'])
    expect(parts).toEqual([`${CSV_BOM}No;Soru\r\nS-1;"'=cmd|""x"""\r\n`])
    expect(created).toHaveLength(1)
  })
})
