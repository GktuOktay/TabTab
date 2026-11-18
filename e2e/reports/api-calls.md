# API istek ölçümü (http modu)

Üretildi: `e2e/tests/api-budget.spec.ts`. Bütçe: SPA geçişi ≤ 16, ilk yükleme ≤ 28 istek/sayfa. "SPA geçişi" = kabuk yüklü, istemci yönlendirmesiyle sayfaya geçiş (sayfanın kendi sorguları).

| Sayfa | Yol | İlk yükleme | SPA geçişi | SPA geçişi istekleri |
|---|---|---:|---:|---|
| Pano | `/` | 16 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| İşler | `/isler` | 15 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| İş detayı | `/isler/:id` | 16 | 5 | GET /issues/:id<br>GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Döngüler | `/isler/cycle` | 15 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Modüller | `/isler/moduller` | 15 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Plan | `/plan` | 15 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Sorular | `/sorular` | 11 | 0 |  |
| Soru detayı | `/sorular/:id` | 12 | 1 | GET /questions/:id |
| Kararlar | `/kararlar` | 11 | 0 |  |
| Specler | `/specler` | 11 | 0 |  |
| Onaylar | `/onaylar` | 11 | 0 |  |
| Bildirimler | `/bildirimler` | 12 | 0 |  |
| Projeler | `/projeler` | 11 | 0 |  |
| Proje | `/projeler/:id` | 16 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Ayarlar | `/ayarlar` | 11 | 0 |  |
| Ayarlar/Denetim | `/ayarlar?t=denetim` | 13 | 2 | GET /audit?…<br>GET /audit/verify |

## İlk yükleme istekleri

- **Pano** (16): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **İşler** (15): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **İş detayı** (16): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /issues/:id; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Döngüler** (15): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Modüller** (15): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Plan** (15): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Sorular** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Soru detayı** (12): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /questions/:id; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Kararlar** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Specler** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Onaylar** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Bildirimler** (12): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…
- **Projeler** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Proje** (16): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /approvals?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /events; GET /expectations?…; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Ayarlar** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Ayarlar/Denetim** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /audit?…; GET /audit/verify
