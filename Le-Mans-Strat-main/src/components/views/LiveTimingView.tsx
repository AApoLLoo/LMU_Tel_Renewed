import React, { useState, useMemo } from 'react';
import type { RawVehicle, TelemetryData } from '../../types';
import { CLASS_BORDER_STYLES, getClassKey } from '../../utils/carClasses';
import { formatLapTimeForTable } from '../../utils/helpers';
import { formatTimingGap, lapSectors } from '../../utils/timing';
import { MAX_LAPS_HYPERCAR, MAX_LAPS_DEFAULT } from '../../constants';

interface LiveTimingViewProps {
    telemetryData: TelemetryData;
    isHypercar: boolean;
    vehicles?: RawVehicle[];
}

const LiveTimingView: React.FC<LiveTimingViewProps> = ({ vehicles = [] }) => {
    const [filterClass, setFilterClass] = useState<string>('ALL');

    // Tri par position (memoized)
    const sortedVehicles = useMemo(() =>
        [...vehicles].sort((a, b) => (a.position || 999) - (b.position || 999)),
        [vehicles]
    );

    // Filtrage CORRIGÉ
    const filteredVehicles = sortedVehicles.filter(v => {
        if (filterClass === 'ALL') return true;

        const c = (v.class || "").toLowerCase();
        const f = filterClass.toLowerCase();

        if (f === 'hypercar') {
            return c.includes('hyper') || c.includes('lmh') || c.includes('lmdh') || c.includes('gtop');
        }
        if (f === 'gt3') {
            return c.includes('gt3') || c.includes('lmgt3') || c.includes('gte');
        }
        return c.includes(f);
    });

    return (
        <div className="h-full flex flex-col bg-[#0b0f19] overflow-hidden">

            {/* --- FILTRES --- */}
            <div className="flex gap-2 p-2 border-b border-white/10 bg-slate-900/50 shrink-0">
                {['ALL', 'HYPERCAR', 'LMP2', 'GT3'].map(cls => (
                    <button
                        key={cls}
                        onClick={() => setFilterClass(cls)}
                        className={`px-3 py-1 rounded text-[10px] font-bold transition-colors ${filterClass === cls ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'}`}
                    >
                        {cls}
                    </button>
                ))}
            </div>

            {/* --- TABLEAU --- */}
            <div className="flex-1 overflow-y-auto custom-scrollbar">
                <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-900 text-[10px] font-bold text-slate-500 uppercase sticky top-0 z-10 shadow-md">
                    <tr>
                        <th className="p-2 w-12 text-center">Pos</th>
                        <th className="p-2">Driver / Team</th>
                        <th className="p-2 w-20 text-right">Gap</th>
                        <th className="p-2 w-20 text-right">Int.</th>
                        <th className="p-2 w-24 text-right">Last Lap</th>
                        <th className="p-2 w-24 text-right">Best Lap</th>
                        <th className="p-2 w-24 text-right" title="LMU estimated lap time">Pace</th>
                        <th className="p-2 w-14 text-center">S1</th>
                        <th className="p-2 w-14 text-center">S2</th>
                        <th className="p-2 w-14 text-center">S3</th>
                        <th className="p-2 w-16 text-center">Stint</th>
                        <th className="p-2 w-16 text-center">Fuel</th>
                        <th className="p-2 w-10 text-center">Pit</th>
                    </tr>
                    </thead>
                    <tbody className="text-xs font-mono text-slate-300">
                    {filteredVehicles.map((v) => {
                        const isMe = v.is_player === 1;

                        // Style de ligne
                        let rowClass = "border-b border-white/5 hover:bg-white/5 transition-colors";
                        if (isMe) rowClass += " bg-indigo-900/20";
                        if (v.in_pits) rowClass += " text-purple-300";
                        if (v.status === 2) rowClass += " text-red-500 line-through opacity-50";

                        // Style catégorie
                        const catKey = getClassKey(v.class || "");

                        // Secteurs: tour en cours si déjà bouclés, sinon dernier tour complet
                        const sectors = lapSectors(v);

                        // Barre de fuel estimée
                        const maxLaps = v.class?.includes('Hyper') ? MAX_LAPS_HYPERCAR : MAX_LAPS_DEFAULT;
                        const fuelPct = Math.max(0, 100 - ((v.stint_laps || 0) / maxLaps * 100));
                        let fuelColor = 'bg-emerald-500';
                        if (fuelPct < 30) fuelColor = 'bg-yellow-500';
                        if (fuelPct < 10) fuelColor = 'bg-red-500 animate-pulse';

                        // Détection Secteur Actif (v.sector : 1, 2 ou 3)
                        const activeSectorBg = "bg-yellow-500/20 text-yellow-200 font-bold";

                        return (
                            <tr key={v.id ?? `${v.position}-${v.driver || v.vehicle || 'car'}`} className={`${rowClass} ${CLASS_BORDER_STYLES[catKey]}`}>
                                <td className="p-2 text-center font-bold text-white text-sm">{v.position}</td>
                                <td className="p-2">
                                    <div className="font-bold truncate max-w-[150px]">{v.driver}</div>
                                    <div className="text-[9px] text-slate-500 truncate">{v.vehicle}</div>
                                </td>
                                <td className="p-2 text-right text-yellow-400">{v.position === 1 ? 'Leader' : formatTimingGap(v.gap_leader, v.laps_behind_leader)}</td>
                                <td className="p-2 text-right text-slate-400">{formatTimingGap(v.gap_next, v.laps_behind_next)}</td>
                                <td className="p-2 text-right font-bold">{formatLapTimeForTable(v.last_lap)}</td>
                                <td className="p-2 text-right text-purple-400">{formatLapTimeForTable(v.best_lap)}</td>
                                <td className="p-2 text-right text-slate-400">{formatLapTimeForTable(v.est_lap_time)}</td>

                                {sectors.map((st, i) => (
                                    <td key={i}
                                        className={`p-2 text-center text-[10px] ${v.sector === i + 1 ? activeSectorBg : st.currentLap ? 'text-slate-300' : 'text-slate-500'}`}>
                                        {st.time !== null ? st.time.toFixed(1) : '-'}
                                    </td>
                                ))}

                                <td className="p-2 text-center text-slate-300">{v.stint_laps || 0}L</td>

                                <td className="p-2 align-middle">
                                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                                        <div className={`h-full ${fuelColor}`} style={{ width: `${fuelPct}%` }}></div>
                                    </div>
                                </td>

                                <td className="p-2 text-center">
                                    {v.in_garage_stall ? (
                                        <span className="bg-slate-600 text-white px-1 rounded text-[9px] font-bold">GAR</span>
                                    ) : v.in_pits ? (
                                        <span className="bg-purple-600 text-white px-1 rounded text-[9px] font-bold animate-pulse">IN</span>
                                    ) : (
                                        <span className="text-slate-600">{v.pit_stops}</span>
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default LiveTimingView;