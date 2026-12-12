import { useCallback, useEffect, useState } from 'react'
import type { Lineup, Member } from '../api/client'
import { useAuth } from '../api/useAuth'

/** The team's lineup entry (my role, its category) and its members; an admin finds any team. */
export function useTeam(id: string) {
  const { client, user } = useAuth()
  const [lineup, setLineup] = useState<Lineup | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(() => {
    client.members(id).then(setMembers).catch((e: Error) => setError(e.message))
  }, [client, id])

  useEffect(() => {
    const find = (list: Lineup[]) => list.find((t) => t.id === id) ?? null
    client
      .myLineups()
      .then(async (mine) => find(mine) ?? (user?.isAdmin ? find(await client.allTeams()) : null))
      .then(setLineup)
      .catch((e: Error) => setError(e.message))
    reload()
  }, [client, id, user?.isAdmin, reload])

  return { lineup, members, error, reload }
}
