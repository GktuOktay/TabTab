// Spec 0031 Ek D: unutulan `await`'i yakalayan yerel kurallar. Tür bilgisi gerekir (tsconfig.lint.json).
import ts from 'typescript'

const COMBINATORS = new Set(['all', 'allSettled', 'race'])
const CHAIN = new Set(['then', 'catch', 'finally'])

// Yalnız `Promise`/`PromiseLike`: Fastify'ın `reply` ve `app` nesneleri de `then` taşır ama beklenmez.
const isPromise = (type) => (type.isUnion() ? type.types.some(isPromise) : ['Promise', 'PromiseLike'].includes(type.symbol?.name))

const methodName = (node) => (node.type === 'MemberExpression' && !node.computed ? node.property.name : undefined)
const isCombinator = (node) =>
  node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.name === 'Promise' && COMBINATORS.has(methodName(node.callee))

/** `node` bir `Promise.all/allSettled/race` argümanı mı (dizi ve yayma içinden de). */
function inCombinator(node) {
  let n = node
  while (['ArrayExpression', 'SpreadElement', 'ConditionalExpression'].includes(n.parent.type)) n = n.parent
  return isCombinator(n.parent) && n.parent.arguments.includes(n)
}

/** `return`, aynı işlev içinde bir `try` deyiminin parçası mı. */
function inTry(node) {
  for (let n = node.parent; n && !/Function/.test(n.type); n = n.parent) if (n.type === 'TryStatement') return true
  return false
}

/** `await expect(p()).resolves|rejects...` */
function isAwaitedExpect(node) {
  const call = node.parent
  if (call.type !== 'CallExpression' || call.callee.name !== 'expect' || call.arguments[0] !== node) return false
  let n = call
  let settled = false
  while ((n.parent.type === 'MemberExpression' && n.parent.object === n) || (n.parent.type === 'CallExpression' && n.parent.callee === n)) {
    n = n.parent
    settled ||= ['resolves', 'rejects'].includes(methodName(n))
  }
  return settled && (n.parent.type === 'AwaitExpression' || n.parent.type === 'ReturnStatement')
}

function isHandled(node) {
  if (node.parent.type === 'MemberExpression' && node.parent.object === node && CHAIN.has(methodName(node.parent))) return true
  // Zincirin kendisi (`p().catch(log)`) yalnız ifade satırında çıplak kalabilir.
  if (CHAIN.has(methodName(node.callee)) && node.parent.type === 'ExpressionStatement') return true
  if (inCombinator(node) || isAwaitedExpect(node)) return true
  let n = node
  let logical = false
  for (;;) {
    const p = n.parent
    // `await (cache ??= p())`: atama da mantıksal işleç gibi yalnız `await` altında geçer.
    if (p.type === 'LogicalExpression' || (p.type === 'AssignmentExpression' && p.right === n)) logical = true
    else if (!(p.type === 'ChainExpression' || p.type === 'TSNonNullExpression' || p.type === 'TSSatisfiesExpression' || (p.type === 'ConditionalExpression' && p.test !== n))) break
    n = p
  }
  const p = n.parent
  if (p.type === 'AwaitExpression') return true
  // `return ok && p()` kırmızıdır: mantıksal işleç yalnız `await` altında geçer.
  if (logical) return false
  if (p.type === 'ArrowFunctionExpression') return p.body === n
  return p.type === 'ReturnStatement' && !inTry(p)
}

const promiseHandled = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      unhandled: 'Promise beklenmiyor: await, try dışında return, Promise.all/allSettled/race ya da then/catch/finally (spec 0031 Ek D).',
      callback: 'Promise dönen geri çağrı `() => T` bekleyen parametreye verilemez; imza `() => Promise<R>` olmalı (spec 0031 Ek D).',
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices
    const checker = services.program.getTypeChecker()
    /** Parametre, bildiriminde dönüşü çıplak tür değişkeni olan bir işlev mi. */
    const wantsPlain = (declaration, index) => {
      const param = declaration?.parameters?.filter((p) => p.name.getText() !== 'this')[index]
      if (!param) return false
      const type = checker.getNonNullableType(checker.getTypeAtLocation(param))
      return type.getCallSignatures().some((s) => {
        const r = s.getReturnType()
        if (!(r.flags & ts.TypeFlags.TypeParameter)) return false
        const bound = r.getConstraint()
        return !bound || !isPromise(bound)
      })
    }
    return {
      CallExpression(node) {
        if (isPromise(services.getTypeAtLocation(node)) && !isHandled(node)) context.report({ node, messageId: 'unhandled' })
        const mapper = ['map', 'flatMap'].includes(methodName(node.callee)) || (methodName(node.callee) === 'from' && node.callee.object.name === 'Array')
        if (mapper && inCombinator(node)) return
        const declaration = checker.getResolvedSignature(services.esTreeNodeToTSNodeMap.get(node))?.declaration
        node.arguments.forEach((arg, i) => {
          const returnsPromise = services.getTypeAtLocation(arg).getCallSignatures().some((s) => isPromise(s.getReturnType()))
          if (returnsPromise && wantsPlain(declaration, i)) context.report({ node: arg, messageId: 'callback' })
        })
      },
    }
  },
}

/** `src/work/**` (repo hariç): veri katmanı (`AsyncDb`) doğrudan çağrılmaz. Ada değil türe bakar: `Map.get` serbest. */
const noDataLayerCall = {
  meta: { type: 'problem', schema: [], messages: { query: 'Çekirdek kaynak servisleri veri katmanını çağıramaz; sorguyu repo.ts içinde Scope ile yazın (§20.7).' } },
  create(context) {
    const services = context.sourceCode.parserServices
    return {
      'CallExpression > MemberExpression.callee'(node) {
        if (!['get', 'all', 'run', 'tx'].includes(methodName(node))) return
        if (['AsyncDb', 'SqliteAsyncDb'].includes(services.getTypeAtLocation(node.object).symbol?.name)) context.report({ node, messageId: 'query' })
      },
    }
  },
}

export default { rules: { 'promise-handled': promiseHandled, 'no-data-layer-call': noDataLayerCall } }
