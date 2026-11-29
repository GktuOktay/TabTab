import type { TourStep } from '../../ui'
import { PAGE_GUIDE, type PageGuideId } from './pageGuide'

const rows = (ids: PageGuideId[]) => ids.map((id) => ({ label: PAGE_GUIDE[id].title, text: PAGE_GUIDE[id].short }))

/** Başlangıç turu adımları. Hedefler `data-tour` öznitelikleriyle bulunur (Sidebar, Topbar). */
export const STARTER_STEPS: TourStep[] = [
  {
    id: 'hosgeldin',
    title: 'TabTab\'a hoş geldin',
    body: 'TabTab, insanların ve yapay zekâ ajanlarının bir projeyi birlikte yürüttüğü masadır. Ajanlar işi yapar, sorularını sorar; kararlar ve onaylar her zaman sende kalır.',
    does: 'Bekleyenleri cevapla, imzala; geri kalanı ajanlar yürütür.',
  },
  {
    id: 'proje',
    target: '[data-tour="scope"]',
    title: 'Proje seçici',
    body: 'Tüm sayfalar seçtiğin projeye göre süzülür. "Tüm projeler" dersen hepsini bir arada görürsün.',
    does: 'Çalışmak istediğin projeyi buradan seç.',
  },
  {
    id: 'pano',
    target: '[data-tour="nav-pano"]',
    title: PAGE_GUIDE.pano.title,
    body: PAGE_GUIDE.pano.purpose,
    does: PAGE_GUIDE.pano.does,
  },
  {
    id: 'calisma',
    target: '[data-tour="nav-calisma"]',
    title: 'Çalışma grubu',
    body: 'İşin kendisi burada yürür: kim neyi yapıyor, hangi aşamada.',
    list: rows(['isler', 'kanban', 'plan', 'ajanlar']),
  },
  {
    id: 'bilgi',
    target: '[data-tour="nav-bilgi"]',
    title: 'Bilgi grubu',
    body: 'Projenin hafızası: sorular, kararlar, şartnameler, belgeler ve raporlar.',
    list: rows(['sorular', 'kararlar', 'specler', 'belgeler', 'mimari', 'raporlar']),
  },
  {
    id: 'musteri',
    target: '[data-tour="nav-musteri"]',
    title: 'Müşteri grubu',
    body: 'Müşteriye ne verildiği ve ne riskte olduğu. Aşağıdaki "Müşteri görünümü" anahtarı ekranı müşteriye gösterilebilir hâle getirir: yalnız müşteriye açık kayıtlar kalır.',
    list: rows(['isterler', 'teslimler', 'riskler']),
  },
  {
    id: 'ustcubuk',
    target: '[data-tour="topbar"]',
    title: 'Üst çubuk',
    body: 'Ortadaki kutu arama ve komut paletidir (⌘K / Ctrl K). Sağdaki rozetler sorular, onaylar, beklenenler ve bildirimler için açık sayıyı gösterir; tıklayınca ilgili listeyi açar.',
    does: 'Rozeti sıfırlamak, günün işini bitirmektir.',
  },
  {
    id: 'ayarlar',
    target: '[data-tour="nav-foot"]',
    title: 'Ayarlar ve Yardım',
    body: 'Ayarlar\'da bildirim, tema, ajan erişimi ve güvenlik; Yardım\'da sade kılavuzlar var.',
    does: 'Bu turu istediğin zaman Yardım sayfasından ya da hesap menüsünden yeniden başlatabilirsin.',
  },
]
