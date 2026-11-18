# API istek ölçümü (http modu)

Üretildi: `e2e/tests/api-budget.spec.ts`. Bütçe: SPA geçişi ≤ 16, ilk yükleme ≤ 28 istek/sayfa. "SPA geçişi" = kabuk yüklü, istemci yönlendirmesiyle sayfaya geçiş (sayfanın kendi sorguları).

| Sayfa | Yol | İlk yükleme | SPA geçişi | SPA geçişi istekleri |
|---|---|---:|---:|---|
| Pano | `/` | 24 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| İşler | `/isler` | 24 | 13 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3<br>GET /agent-work/claims |
| İş detayı | `/isler/:id` | 25 | 14 | GET /issues/:id<br>GET /agent-work/claims<br>GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Döngüler | `/isler/cycle` | 23 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Modüller | `/isler/moduller` | 23 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Plan | `/plan` | 23 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Sorular | `/sorular` | 11 | 0 |  |
| Soru detayı | `/sorular/:id` | 12 | 1 | GET /questions/:id |
| Kararlar | `/kararlar` | 11 | 0 |  |
| Specler | `/specler` | 11 | 0 |  |
| Onaylar | `/onaylar` | 11 | 0 |  |
| Bildirimler | `/bildirimler` | 12 | 0 |  |
| Projeler | `/projeler` | 11 | 0 |  |
| Proje | `/projeler/:id` | 24 | 12 | GET /projects/:id/states ×3<br>GET /projects/:id/labels ×3<br>GET /projects/:id/cycles ×3<br>GET /projects/:id/modules ×3 |
| Ayarlar | `/ayarlar` | 11 | 1 | GET /me |
| Ayarlar/Denetim | `/ayarlar?t=denetim` | 13 | 2 | GET /audit?…<br>GET /audit/verify |

## İlk yükleme istekleri

- **Pano** (24): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **İşler** (24): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3; GET /agent-work/claims
- **İş detayı** (25): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /issues/:id; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /agent-work/claims; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Döngüler** (23): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Modüller** (23): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Plan** (23): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Sorular** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Soru detayı** (12): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /questions/:id; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Kararlar** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Specler** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Onaylar** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Bildirimler** (12): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /expectations?…
- **Projeler** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Proje** (24): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /approvals?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /events; GET /expectations?…; GET /projects/:id/states ×3; GET /projects/:id/labels ×3; GET /projects/:id/cycles ×3; GET /projects/:id/modules ×3
- **Ayarlar** (11): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events
- **Ayarlar/Denetim** (13): GET /me; GET /counters; GET /projects?…; GET /questions?…; GET /specs?…; GET /issues?…; GET /agents; GET /decisions?…; GET /notifications?…; GET /approvals?…; GET /events; GET /audit?…; GET /audit/verify
