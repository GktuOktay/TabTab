# API istek ölçümü (http modu)

Üretildi: `e2e/tests/api-budget.spec.ts`. Bütçe: SPA geçişi ≤ 16, ilk yükleme ≤ 36 istek/sayfa. "SPA geçişi" = kabuk yüklü, istemci yönlendirmesiyle sayfaya geçiş (sayfanın kendi sorguları).

| Sayfa | Yol | İlk yükleme | SPA geçişi | SPA geçişi istekleri |
|---|---|---:|---:|---|
| Pano | `/` | 21 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| İşler | `/isler` | 17 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| İş detayı | `/isler/:id` | 18 | 5 | GET /issues/:id<br>GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Döngüler | `/isler/cycle` | 17 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Modüller | `/isler/moduller` | 17 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Plan | `/plan` | 17 | 4 | GET /projects/:id/states<br>GET /projects/:id/labels<br>GET /projects/:id/cycles<br>GET /projects/:id/modules |
| Sorular | `/sorular` | 13 | 0 |  |
| Soru detayı | `/sorular/:id` | 19 | 3 | GET /questions/:id<br>GET /requirements?…<br>GET /goals?… |
| Kararlar | `/kararlar` | 13 | 0 |  |
| Specler | `/specler` | 13 | 0 |  |
| Onaylar | `/onaylar` | 13 | 0 |  |
| Bildirimler | `/bildirimler` | 17 | 0 |  |
| Projeler | `/projeler` | 16 | 0 |  |
| Proje | `/projeler/:id` | 2 | 1 | GET /me |
| Ayarlar | `/ayarlar` | 2 | 1 | GET /me |
| Ayarlar/Denetim | `/ayarlar?t=denetim` | 2 | 2 | GET /audit?…<br>GET /audit/verify |

## İlk yükleme istekleri

- **Pano** (21): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…; GET /deliveries?…; GET /reports?…; GET /risks?…; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **İşler** (17): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **İş detayı** (18): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /issues/:id; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Döngüler** (17): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Modüller** (17): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Plan** (17): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states; GET /projects/:id/labels; GET /projects/:id/cycles; GET /projects/:id/modules
- **Sorular** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Soru detayı** (19): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /questions/:id; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /requirements?…; GET /goals?…; GET /deliveries?…; GET /risks?…; GET /reports?…
- **Kararlar** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Specler** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Onaylar** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Bildirimler** (17): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…; GET /deliveries?…; GET /reports?…; GET /risks?…
- **Projeler** (16): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?… ×2; GET /documents?…; GET /agents; GET /phases?…; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /risks?… ×2
- **Proje** (2): GET /me ×2
- **Ayarlar** (2): GET /me ×2
- **Ayarlar/Denetim** (2): GET /me ×2
