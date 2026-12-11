// Extend the runner's own expect: jest-dom's 'vitest' entry is loaded from node_modules and could
// extend another instance, which intermittently left toHaveTextContent undefined in a test file.
import * as matchers from '@testing-library/jest-dom/matchers'
import { expect } from 'vitest'
import type {} from '@testing-library/jest-dom/vitest'

expect.extend(matchers)
