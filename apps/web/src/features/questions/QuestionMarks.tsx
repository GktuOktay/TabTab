import { isAgentQuestion, questionRuleViolations, recommendsSomething, type Question, type QuestionRuleCode } from '@tabtab/domain'
import { useCustomerView } from '../../data'
import { Lozenge } from '../../ui'

// spec-0042 §4: işaretler saklanan alanlardan, sunucuyla aynı kural işleviyle hesaplanır. `kind`ın açık gönderildiği saklanmadığı için "Şık yok" yoktur.
const MARK: Record<Exclude<QuestionRuleCode, 'options_missing'>, string> = {
  recommendation_missing: 'Öneri yok',
  source_missing: 'Kaynak yok',
  rollback_missing: 'Geri dönüş maliyeti yok',
  question_multiple: 'Birden çok soru',
  question_too_long: '8 satırdan uzun',
}

export function QuestionMarks({ q }: { q: Question }) {
  const customerView = useCustomerView()
  if (customerView) return null
  const marked = isAgentQuestion(q.askedBy) && (q.status === 'open' || q.status === 'clarification_requested')
  const codes = marked
    ? questionRuleViolations({ ...q, hasRecommended: q.recommendedOptionId !== null || recommendsSomething(q.recommendedValue), explicitSingle: false, optionCount: q.options.length }).filter((c) => c !== 'options_missing')
    : []
  const cost = q.rollbackCost?.trim()
  return (
    <>
      {codes.length > 0 && (
        <div className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap">
          {codes.map((c) => (
            <Lozenge key={c} tone="warn">
              {MARK[c]}
            </Lozenge>
          ))}
        </div>
      )}
      {cost && <p className="qa-muted">{`Geri dönüş maliyeti: ${cost}`}</p>}
    </>
  )
}
