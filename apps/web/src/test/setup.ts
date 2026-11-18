import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

/* jsdom'da olmayan tarayıcı API'leri (@xyflow/react, ölçüm kullanan bileşenler). */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub)
vi.stubGlobal(
  'DOMMatrixReadOnly',
  class {
    m22 = 1
    constructor() {}
  },
)

afterEach(() => {
  cleanup()
  localStorage.clear()
})

// Tam paralel koşuda (yük altında) http-modu ekranları 1 sn'de çizilemeyebiliyor; findBy/waitFor için 15 sn (soğuk tembel parça yükleme).
import { configure } from '@testing-library/react'
configure({ asyncUtilTimeout: 15_000 })
