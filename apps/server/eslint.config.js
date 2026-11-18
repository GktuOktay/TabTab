import globals from 'globals'
import { base, boundaries } from '../../eslint.base.js'

export default [...base({ patterns: boundaries.server, globals: globals.node })]
