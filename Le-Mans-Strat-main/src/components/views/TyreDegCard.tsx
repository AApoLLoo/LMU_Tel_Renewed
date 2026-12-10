import { useMemo } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import type { LapData } from '../../types';
import { splitTyreStints } from '../../engine/tyreDeg';

const MAX_STINTS = 3;
const COLORS = ['#6366f1', '#22c55e', '#f59e0b'];
const AXIS_TICK = { fontSize: 10, fill: '#94a3b8' };

const formatLapTime = (seconds: number): string => {
    const m = Math.floor(seconds / 60);
    const s = (seconds - m * 60).toFixed(1).padStart(4, '0');
    return `${m}:${s}`;
};

const formatSlope = (slope: number | null): string =>
    slope === null ? '—' : `${slope >= 0 ? '+' : ''}${slope.toFixed(2)} s/lap`;

export default function TyreDegCard({ lapHistory }: { lapHistory: LapData[] }) {
    const stints = useMemo(() => splitTyreStints(lapHistory).slice(-MAX_STINTS), [lapHistory]);

    // One row per tyre age, one field per stint (s1, s2, ...), as recharts expects a single array.
    const rows = useMemo(() => {
        const byAge = new Map<number, Record<string, number>>();
        for (const stint of stints) {
            for (const { age, lapTime } of stint.laps) {
                const row = byAge.get(age) ?? { age };
                row[`s${stint.stint}`] = lapTime;
                byAge.set(age, row);
            }
        }
        return [...byAge.values()].sort((a, b) => a.age - b.age);
    }, [stints]);

    return (
        <div className="rounded-xl border border-white/10 p-4 flex flex-col gap-2 bg-gradient-to-br from-slate-900 to-slate-950">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-indigo-400">Tyre degradation</h3>
            {stints.length === 0 ? (
                <p className="text-xs text-slate-500">No laps yet</p>
            ) : (
                <>
                    <ResponsiveContainer width="100%" height={160}>
                        <LineChart data={rows} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.3} vertical={false} />
                            <XAxis dataKey="age" type="number" domain={['dataMin', 'dataMax']} allowDecimals={false} stroke="#475569" tick={AXIS_TICK} />
                            <YAxis domain={['auto', 'auto']} width={44} stroke="#475569" tick={AXIS_TICK} tickFormatter={formatLapTime} />
                            <Tooltip
                                contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }}
                                labelFormatter={(age) => `Tyre age ${age}`}
                                formatter={(value) => (typeof value === 'number' ? formatLapTime(value) : String(value))}
                                isAnimationActive={false}
                            />
                            {stints.map((stint, i) => (
                                <Line
                                    key={stint.stint}
                                    dataKey={`s${stint.stint}`}
                                    name={`S${stint.stint}`}
                                    type="monotone"
                                    stroke={COLORS[i % COLORS.length]}
                                    strokeWidth={1.5}
                                    dot={{ r: 2 }}
                                    connectNulls
                                    isAnimationActive={false}
                                />
                            ))}
                        </LineChart>
                    </ResponsiveContainer>
                    <div className="flex flex-col gap-1">
                        {stints.map((stint, i) => (
                            <div key={stint.stint} className="flex items-center gap-2 text-[11px] text-slate-300">
                                <span className="w-2 h-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                                <span>S{stint.stint} {stint.compound}</span>
                                <span className="ml-auto font-mono text-slate-400">{formatSlope(stint.slope)}</span>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}
