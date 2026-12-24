// Behind the home page: a circuit that draws itself, then three cars in the team's colours lapping at slightly different paces.
import type { CSSProperties } from 'react'

const LAP = 'M260 690C480 700 900 760 1180 770C1360 776 1450 700 1430 590C1412 490 1290 500 1210 440C1120 370 1300 290 1330 200C1355 110 1240 70 1130 110C980 165 960 330 820 340C690 348 680 200 540 150C400 100 250 130 190 240C130 350 250 400 240 500C234 570 110 580 120 640C128 685 190 688 260 690Z'
const CARS = [
  { color: '#2563eb', lapS: 26, at: 0.12 },
  { color: '#f8fafc', lapS: 27.5, at: 0.08 },
  { color: '#dc2626', lapS: 29, at: 0.04 },
]

export function HomeCircuit() {
  return (
    <svg aria-hidden viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 -z-10 h-full w-full">
      <path d={LAP} pathLength={1} className="track-draw" fill="none" stroke="#1c2841" strokeWidth={26} strokeLinecap="round" />
      <path d={LAP} pathLength={1} className="track-draw" fill="none" stroke="#0a101d" strokeWidth={21} strokeLinecap="round" />
      {CARS.map((c) => (
        <rect key={c.color} className="home-car" x={-13} y={-4} width={26} height={8} rx={4} fill={c.color}
          style={{ offsetPath: `path("${LAP}")`, offsetDistance: `${c.at * 100}%`, '--lap': `${c.lapS}s`, '--start': `${-c.at * c.lapS}s` } as CSSProperties} />
      ))}
    </svg>
  )
}
