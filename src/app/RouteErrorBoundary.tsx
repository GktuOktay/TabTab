import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { TriangleAlert } from 'lucide-react'
import { Button, EmptyState } from '../ui'
import { resetFailedPages } from './lazyPage'

/* ---------- hata sınırı ---------- */

interface Props {
  children: ReactNode
  /** Değişince hata temizlenir (adres değişimi). */
  resetKey?: string
}
interface State {
  error: Error | null
  attempt: number
}

class Boundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Sayfa çizilemedi', error, info.componentStack)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  retry = () => {
    resetFailedPages()
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))
  }

  render() {
    if (this.state.error) {
      return (
        <EmptyState
          icon={TriangleAlert}
          title="Sayfa yüklenemedi"
          description="Bağlantı kesilmiş ya da sayfa parçası alınamamış olabilir."
          action={<Button variant="primary" onClick={this.retry}>Yeniden dene</Button>}
        />
      )
    }
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
  }
}

/** Lazy rota yüklenemezse ya da sayfa çizilirken hata atarsa boş ekran yerine EmptyState + "Yeniden dene" gösterir. */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return <Boundary resetKey={pathname}>{children}</Boundary>
}
