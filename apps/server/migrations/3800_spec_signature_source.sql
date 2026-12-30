-- spec-0046 REQ-1: projenin spec imza kaynağı.
ALTER TABLE `project` ADD `spec_signature_source` text DEFAULT 'tabtab' NOT NULL CHECK (`spec_signature_source` IN ('tabtab','git'));
