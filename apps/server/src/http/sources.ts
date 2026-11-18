import { BlockList, isIP } from 'node:net'

// Kaynak adresi izin listesi (B-8): Bearer ve git webhook'u yalnız yapılandırılmış yerel adreslerden kabul edilir.

export function bearerSources(list: readonly string[]): (ip: string) => boolean {
  const bl = new BlockList()
  for (const e of list) {
    const [addr, prefix] = e.split('/') as [string, string | undefined]
    const fam = isIP(addr) === 6 ? 'ipv6' : 'ipv4'
    if (prefix === undefined) bl.addAddress(addr, fam)
    else bl.addSubnet(addr, Number(prefix), fam)
  }
  return (ip) => {
    const v4mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
    const addr = v4mapped ? v4mapped[1]! : ip
    const fam = isIP(addr)
    return fam !== 0 && bl.check(addr, fam === 6 ? 'ipv6' : 'ipv4')
  }
}
