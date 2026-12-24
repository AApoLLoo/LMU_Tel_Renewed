// The pit wall's reading and the selected stint, shared by the race band and the views: computed once, kept across tabs.
import { createContext, useContext, useState, type ReactNode } from 'react'
import { useWall, type WallData } from './useWall'

interface Shared { wall: WallData | null; selected: number | null; select: (stintId: number | null) => void }

const WallContext = createContext<Shared | null>(null)

export function WallProvider({ children }: { children: ReactNode }) {
  const wall = useWall()
  const [selected, select] = useState<number | null>(null)
  return <WallContext.Provider value={{ wall, selected, select }}>{children}</WallContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSharedWall(): Shared {
  const v = useContext(WallContext)
  if (!v) throw new Error('useSharedWall outside WallProvider')
  return v
}
