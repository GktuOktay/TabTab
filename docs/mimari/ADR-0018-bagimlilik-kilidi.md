# ADR-0018: Bağımlılık kilidi doğrudan bağımlılıktan her istekte okunur

- Durum: Kabul (Accepted) · Tarih: 2026-12-30
- İlgili: ADR-0003 (ajan sınırı ve MCP), ADR-0014 (veri katmanı) · Spec: 0043

## Bağlam
Sıralı işlerde ajan, ön koşulu bitmeden sonraki işe başlamamalıdır. Kural ajanın isteğine değil sunucuya bağlıdır; CEO sıralamayı bilerek aşabilir.

## Karar

### Veri kaynağı
Bağımlılık, var olan `blocked_by` / `blocks` ilişkisidir; ikinci bir kaynak tutulmaz. Açık bağımlılık, durumu `done` olmayan doğrudan bağımlılıktır; iptal ve arşiv sonucu değiştirmez. İşe ayrı bir durum yazılmaz.

### Kuralın yeri
Kurallar `packages/domain/src/rules/issues.ts` içinde saf fonksiyonlardır. Güncelleme ve sahiplenme aynı kilit fonksiyonunu çağırır; alınabilir iş listesi aynı koşulu SQL'de uygular. Ajan başlamamış işi başlatamaz; `doing` ve `review` durumundaki iş devam edip biter. CEO başlatabilir; yanıtta uyarı (`openDependencies`) döner.

Döngü, ekleme anında `WITH RECURSIVE ... UNION` sorgusuyla derinlik sınırı olmadan aranır. `relates` / `duplicate` olan çifte bağımlılık eklemek o ilişkinin yerine geçer.

### Görev alanları
`issue.task_json`: boş olabilen tek JSON metni (migration 4100). Alanlar: `taskCode`, `verifyCmd`, `fileOwnership`, `skillsRequired`, `checklist`, `deliverableRefs`. Yazarken ve okurken REST şemasıyla doğrulanır; okunamayan değer boş sayılır. `verifyCmd` çalıştırılmaz. Ekranda düz metindir.

### Alt kodlar
409 `rule_violation`: `dependency_open`, `cycle_in_dependency`, `dependency_protected`, `verify_cmd_protected`. `dependency_open` metni yalnız görünen anahtarları ve görünmeyenlerin sayısını taşır.

### MCP yüzeyi
Yeni araç yoktur. `update_issue` yaması `addDependsOn` alır (yalnız ekler). `create_issue` / `update_issue` `task` alır; `get_issue` `openDependencies` ve `untrusted.task` döner.

## Elenen seçenekler
- İşe `blocked` durumu yazmak: zincirleme güncelleme ve geri alma gerektirir; `blocked` spec imzasına ayrılmıştır.
- Bellekte sınırlı derinlikte döngü araması.
- Yeni `issue_task` tablosu ya da altı ayrı sütun: alanlar sorgulanmaz ve süzülmez.
- Yeni MCP aracı: iki MCP ucu aynı araç tanımını kullanır, masa ucunun bayt sınırı dardır.

## Sonuçlar
- Kilit, güncellemeyle birlikte etkindir; açık bağımlılığı olan işlerde ajan 409 alır.
- Kilit, bağımlılık `done` olunca ya da CEO ilişkiyi kaldırınca kalkar.
- Şema eklemelidir; eski sürüm yeni veriyi açmaz.
