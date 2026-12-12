/** A team member as the engines see them. */
export interface Driver {
  /** Account name. */
  user: string
  color: string
  /** Seconds driven this session (sum of their lap times). */
  drivenS: number
}
