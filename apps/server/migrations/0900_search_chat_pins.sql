-- Genel arama genişlemesi (0900-0999 bandı): sohbet mesajları ve diyagram iğneleri FTS dizinine girer.
-- Şema değişikliği yok (search_fts/search_doc B3'te kuruldu); yalnız mevcut kayıtların doldurulması. Tetikleyiciler triggers.sql'dedir.
-- Görünürlük indekste tutulmaz: sohbet müşteri görünümüne hiç açılmaz, iğne diyagram ve sorusunun görünürlüğüyle sorguda süzülür.
INSERT INTO `search_doc` (`type`, `record_id`) SELECT 'chat', `id` FROM `chat_message`;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `title`, `body`) SELECT d.`id`, '', replace(replace(m.`body`, 'ı', 'i'), 'İ', 'I') FROM `search_doc` d JOIN `chat_message` m ON m.`id` = d.`record_id` WHERE d.`type` = 'chat';
--> statement-breakpoint
INSERT INTO `search_doc` (`type`, `record_id`) SELECT 'pin', `id` FROM `diagram_pin`;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `title`, `body`) SELECT d.`id`, replace(replace(q.`title`, 'ı', 'i'), 'İ', 'I'), replace(replace(q.`body`, 'ı', 'i'), 'İ', 'I') FROM `search_doc` d JOIN `diagram_pin` p ON p.`id` = d.`record_id` JOIN `question` q ON q.`id` = p.`question_id` WHERE d.`type` = 'pin';
