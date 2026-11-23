# Ajan kontrol listesi ({{PROJECT_CODE}})

Tam liste: Ajan standardı §8 (`docs/kilavuz/ajan-standardi.md`).

Oturum başı
- [ ] `get_context` bir kez alındı; yeni cevaplar ve netleştirmeler işlendi
- [ ] İş `list_available_work` ile seçildi, `claim_issue` alındı, `move_issue` ile doing
- [ ] İş imzasız spec yüzünden engelli değil

Sırasında
- [ ] `renew_claim` kira süresinin yarısı dolmadan
- [ ] Sorular `ask_question` ile: seçenekler + `recommended` + gerekçe (sohbet araçları kullanılmadı)
- [ ] Onay gereken her şey `request_approval` / `request_git_action`
- [ ] Kararlar ADR belgesi/spec olarak yazıldı; cevapla değişen `report_change_from_answer` ile bildirildi
- [ ] Kod gezinmesi graphify ile; yalnız gereken satırlar okundu

Bitişte
- [ ] `create_report` (≤ 25 satır) yazıldı, `move_issue` yapıldı
- [ ] `save_work_summary` (≤ 3200 karakter) yazıldı
- [ ] Claim bırakıldı (`release_claim`); dal `develop`'a gitti, `main`'e değil
