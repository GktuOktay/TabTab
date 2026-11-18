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
