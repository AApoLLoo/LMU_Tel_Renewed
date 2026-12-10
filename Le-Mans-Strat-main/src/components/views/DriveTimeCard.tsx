import { useMemo } from 'react';
import type { ChangeEvent } from 'react';
import type { Driver } from '../../types';
import { calculateDriveTime } from '../../engine/driveTime';
import type { DriveTimeRow } from '../../engine/driveTime';

interface DriveTimeCardProps {
    drivers: Driver[];
    activeDriverId: number | string;
    raceTimeRemaining: number;
    minSeconds: number;
    maxSeconds: number;
    onChangeLimits: (minSeconds: number, maxSeconds: number) => void;
}

const formatHM = (seconds: number): string => {
    const totalMinutes = Math.floor(Math.max(0, seconds) / 60);
    const m = totalMinutes % 60;
    return `${Math.floor(totalMinutes / 60)}:${m.toString().padStart(2, '0')}`;
};

const StatusBadge = ({ row }: { row: DriveTimeRow }) => {
    if (row.status === 'NEAR_MAX') {
        return <span className="text-[10px] font-bold text-amber-400">{Math.ceil((row.toMax ?? 0) / 60)} min left</span>;
    }
    if (row.status === 'OVER_MAX') {
        return <span className="text-[10px] font-bold text-red-400">OVER MAX</span>;
    }
    if (row.status === 'NEEDS_TIME') {
        return <span className="text-[10px] font-bold text-slate-400">needs {formatHM(row.toMin)}</span>;
    }
    return null;
};

export default function DriveTimeCard({ drivers, activeDriverId, raceTimeRemaining, minSeconds, maxSeconds, onChangeLimits }: DriveTimeCardProps) {
    const { rows, minAtRisk } = useMemo(
        () => calculateDriveTime({ drivers, activeDriverId, raceTimeRemaining, minSeconds, maxSeconds }),
        [drivers, activeDriverId, raceTimeRemaining, minSeconds, maxSeconds],
    );

    if (drivers.length === 0) return null;

    const maxDriven = Math.max(...rows.map(r => r.driven), 0);
    const barBase = maxSeconds > 0 ? maxSeconds : maxDriven;

    const handleHours = (isMin: boolean) => (e: ChangeEvent<HTMLInputElement>) => {
        const hours = e.target.valueAsNumber;
        if (Number.isNaN(hours)) return;
        const seconds = Math.round(Math.max(0, hours) * 3600);
        if (isMin) onChangeLimits(seconds, maxSeconds);
        else onChangeLimits(minSeconds, seconds);
    };

    return (
        <div className="rounded-xl border border-white/10 p-4 flex flex-col gap-2 bg-gradient-to-br from-slate-900 to-slate-950">
            <div className="text-[10px] font-bold uppercase tracking-widest text-indigo-400">Drive time</div>

            {minAtRisk && <div className="text-xs font-bold text-red-400">Minimums no longer reachable</div>}

            {rows.map(row => {
                const pct = barBase > 0 ? Math.min(100, (row.driven / barBase) * 100) : 0;
                return (
                    <div key={row.id} className="flex flex-col gap-1">
                        <div className="flex items-center gap-2 text-xs">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: row.color }} />
                            <span className={`truncate ${row.isActive ? 'font-bold text-white' : 'text-slate-300'}`}>{row.name}</span>
                            {row.isActive && <span className="text-[9px] font-bold text-emerald-400 border border-emerald-400/40 rounded px-1">IN CAR</span>}
                            <span className="ml-auto font-mono text-slate-300">{formatHM(row.driven)}</span>
                        </div>
                        <div className="h-1 rounded bg-slate-800 overflow-hidden">
                            <div className="h-full" style={{ width: `${pct}%`, backgroundColor: row.color }} />
                        </div>
                        <StatusBadge row={row} />
                    </div>
                );
            })}

            <div className="flex items-center gap-3 pt-1 text-[10px] text-slate-400">
                <label className="flex items-center gap-1">
                    Min h
                    <input type="number" step={0.25} min={0} value={minSeconds / 3600} onChange={handleHours(true)}
                        className="w-16 bg-slate-950 border border-white/10 rounded px-1 text-xs text-white" />
                </label>
                <label className="flex items-center gap-1">
                    Max h
                    <input type="number" step={0.25} min={0} value={maxSeconds / 3600} onChange={handleHours(false)}
                        className="w-16 bg-slate-950 border border-white/10 rounded px-1 text-xs text-white" />
                </label>
            </div>
        </div>
    );
}
