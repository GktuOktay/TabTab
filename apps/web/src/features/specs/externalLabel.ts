import type { Spec } from '@tabtab/domain'

export const externalLabel = (e: NonNullable<Spec['externalSigned']>): string => (e.status === 'signed' ? "BookStack'te imzalandı" : "BookStack'te imzalanabilirdi")
