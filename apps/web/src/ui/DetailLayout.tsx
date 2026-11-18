import type { ReactNode } from 'react'
import { PageHeader, type PageHeaderProps } from './PageHeader'

export interface DetailLayoutProps {
  header: PageHeaderProps
  /** Anlatım gövdesi (uzun, zengin içerik). */
  children: ReactNode
  /** Sağda sabit eylem paneli (mobilde altta). Türe özel; yalnız CEO'ya görünür. */
  actions?: ReactNode
  /** Altta bağlantılar: nereden geldi, neyi doğurdu (neden zinciri). */
  links?: ReactNode
  /** En altta yorumlar. */
  comments?: ReactNode
}

/** Detay sayfası iskeleti: başlık + anlatım gövdesi + sağda sabit eylem paneli + bağlantılar + yorumlar. */
export function DetailLayout({ header, children, actions, links, comments }: DetailLayoutProps) {
  return (
    <>
      <PageHeader {...header} />
      <div className="dl">
        <div className="dl-main">{children}</div>
        {actions && (
          <aside className="dl-side" aria-label="Eylemler">
            {actions}
          </aside>
        )}
        {(links || comments) && (
          <div className="dl-below">
            {links && (
              <section className="dl-sec" aria-labelledby="dl-links">
                <h3 id="dl-links">Bağlantılar</h3>
                {links}
              </section>
            )}
            {comments && (
              <section className="dl-sec" aria-labelledby="dl-comments">
                <h3 id="dl-comments">Yorumlar</h3>
                {comments}
              </section>
            )}
          </div>
        )}
      </div>
    </>
  )
}
