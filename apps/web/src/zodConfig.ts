import { z } from 'zod'

// zod, şema kurulurken `new Function('')` ile eval yoklaması yapar; Trusted Types/script-src altında bu, yakalanan bir hata olsa da
// CSP ihlali raporlar. JIT kapalı: davranış aynı, yalnız hızlı yol yok. Bu modül api-contract'tan ÖNCE yüklenmelidir (main.tsx ilk import).
z.config({ jitless: true })
