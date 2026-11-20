import { useEffect, useState } from 'react'
import { usePreferences } from '../../app/preferences'
import { DATA_SOURCE, repo } from '../../repo'

// İşler'de son seçilen düzen sunucuda tutulur (`GET/PUT /ui-prefs`, kullanıcı tercihleri); tarayıcı depolaması yedektir:
// sunucu yoksa ya da hata verirse yerel değer kullanılır. Sunucuda değer yoksa yerel değer bir kez sunucuya taşınır.

let hydration: Promise<void> | null = null

async function hydrate(): Promise<void> {
  try {
    const r = await repo.views.uiPrefs()
    if (!r.ok) return
    const local = usePreferences.getState().issuesView
    if (r.data.issues_view) {
      if (r.data.issues_view !== local) usePreferences.getState().setIssuesView(r.data.issues_view)
    } else if (local) {
      await repo.views.setUiPref('issues_view', local)
    }
  } catch {
    /* sunucu okunamadı: yerel değer geçerli */
  }
}

/** Sunucudaki son görünümü bir kez okuyup yerel tercihe işler. Dönüş: ilk düzen kararı verilebilir mi (mock: hemen). */
export function useIssuesViewSync(): boolean {
  const [ready, setReady] = useState(DATA_SOURCE !== 'http')
  useEffect(() => {
    if (DATA_SOURCE !== 'http') return
    let live = true
    hydration ??= hydrate()
    void hydration.then(() => {
      if (live) setReady(true)
    })
    return () => {
      live = false
    }
  }, [])
  return ready
}

/** Seçilen düzeni sunucuya yazar (hata sessizdir: yerel kopya zaten yazıldı). */
export function saveIssuesView(v: string): void {
  if (DATA_SOURCE !== 'http') return
  void repo.views.setUiPref('issues_view', v).catch(() => undefined)
}
