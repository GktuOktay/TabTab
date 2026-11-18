-- KA-35 komşu düzeltme: imza yöntemi (`passkey` | `demo`). Demo tohum verisi (`demo-seed`) gerçek WebAuthn doğrulaması
-- yapmaz; satırı `demo` işaretler ki arayüz "örnek imza" etiketini gösterebilsin ve hiçbir yerde geçerli imza sayılmasın.
-- Korunan tablo `signature`: yalnız varsayılanlı ADD COLUMN (§14.1); mevcut satırlar `passkey` kalır.
ALTER TABLE `signature` ADD COLUMN `method` text NOT NULL DEFAULT 'passkey' CHECK (`method` IN ('passkey','demo'));
