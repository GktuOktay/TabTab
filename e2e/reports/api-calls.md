# API istek ölçümü (http modu)

Üretildi: `e2e/tests/api-budget.spec.ts`. Bütçe: SPA geçişi ≤ 16, ilk yükleme ≤ 36 istek/sayfa. "SPA geçişi" = kabuk yüklü, istemci yönlendirmesiyle sayfaya geçiş (sayfanın kendi sorguları).

| Sayfa | Yol | İlk yükleme | SPA geçişi | SPA geçişi istekleri |
|---|---|---:|---:|---|
| Pano | `/` | 29 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| İşler | `/isler` | 25 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| İş detayı | `/isler/:id` | 26 | 13 | GET /issues/:id<br>GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Döngüler | `/isler/cycle` | 25 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Modüller | `/isler/moduller` | 25 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Plan | `/plan` | 25 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Sorular | `/sorular` | 13 | 0 |  |
| Soru detayı | `/sorular/:id` | 2 | 0 |  |
| Kararlar | `/kararlar` | 13 | 0 |  |
| Specler | `/specler` | 13 | 0 |  |
| Onaylar | `/onaylar` | 13 | 0 |  |
| Bildirimler | `/bildirimler` | 29 | 0 |  |
| Projeler | `/projeler` | 2 | 0 |  |
| Proje | `/projeler/:id` | 2 | 0 |  |
| Ayarlar | `/ayarlar` | 2 | 0 |  |
| Ayarlar/Denetim | `/ayarlar?t=denetim` | 2 | 0 |  |

## İlk yükleme istekleri

- **Pano** (29): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…; GET /deliveries?…; GET /reports?…; GET /risks?…; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **İşler** (25): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **İş detayı** (26): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /issues/:id; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Döngüler** (25): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Modüller** (25): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Plan** (25): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Sorular** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Soru detayı** (2): GET /me ×2
- **Kararlar** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Specler** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Onaylar** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Bildirimler** (29): GET /me; GET /counters; GET /projects?…; GET /questions?… ×2; GET /specs?… ×2; GET /issues?… ×2; GET /documents?… ×2; GET /agents; GET /phases?… ×2; GET /decisions?… ×2; GET /notifications?… ×2; GET /approvals?… ×2; GET /events; GET /expectations?… ×2; GET /deliveries?… ×2; GET /reports?… ×2; GET /risks?… ×2
- **Projeler** (2): GET /me ×2
- **Proje** (2): GET /me ×2
- **Ayarlar** (2): GET /me ×2
- **Ayarlar/Denetim** (2): GET /me ×2
