import { configure } from '@testing-library/react'

// A view's code is loaded when it is first shown: on a busy PC that alone takes more than the usual second.
configure({ asyncUtilTimeout: 4000 })
