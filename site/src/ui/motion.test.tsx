import { act, render, renderHook } from '@testing-library/react'
import { useLastChange, useSlidingRows } from './motion'

function List({ ids }: { ids: string[] }) {
  const ref = useSlidingRows<HTMLUListElement>()
  return <ul ref={ref}>{ids.map((id) => <li key={id} id={id} />)}</ul>
}

test('a change is told for a while, then forgotten', () => {
  vi.useFakeTimers()
  const { result, rerender } = renderHook(({ v }: { v: number | null }) => useLastChange(v, 1000), { initialProps: { v: 5 as number | null } })
  expect(result.current).toBeNull()
  rerender({ v: 3 })
  expect(result.current).toBe(5)
  act(() => { vi.advanceTimersByTime(600) })
  rerender({ v: 2 })
  act(() => { vi.advanceTimersByTime(600) })
  expect(result.current).toBe(3)
  act(() => { vi.advanceTimersByTime(600) })
  expect(result.current).toBeNull()
  vi.useRealTimers()
})

test('only rows that change place slide, from where they were', () => {
  const moves: [string, unknown][] = []
  // jsdom has neither layout nor animations: rows are 10 px high.
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return [...this.parentElement!.children].indexOf(this) * 10
  })
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) {
    moves.push([this.id, (frames as { translate: string }[])[0]!.translate])
    return {} as Animation
  }
  const { rerender } = render(<List ids={['a', 'b', 'c']} />)
  rerender(<List ids={['a', 'b', 'c']} />)
  expect(moves).toEqual([])
  rerender(<List ids={['b', 'a', 'c']} />)
  expect(moves).toEqual([['b', '0 10px'], ['a', '0 -10px']])
})
