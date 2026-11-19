import { Download } from 'lucide-react'
import { Button } from './Button'
import { downloadCsv, toCsv, type CsvColumn } from './csv'

export interface CsvExportButtonProps<T> {
  /** İndirilen dosyanın adı (`.csv` yoksa eklenir). */
  filename: string
  columns: readonly CsvColumn<T>[]
  /** Süzgeç ve sıralamadan geçmiş, ekranda görünen satırlar. */
  rows: readonly T[]
}

/** Liste toolbar'ı için: görünen (süzülmüş) satırları CSV olarak indirir. */
export function CsvExportButton<T>({ filename, columns, rows }: CsvExportButtonProps<T>) {
  return (
    <Button size="sm" onClick={() => downloadCsv(filename, toCsv(columns, rows))}>
      <Download size={16} strokeWidth={1.75} aria-hidden="true" />
      CSV indir
    </Button>
  )
}
