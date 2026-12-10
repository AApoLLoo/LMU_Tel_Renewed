import { CloudRain, Sun } from 'lucide-react';
import type { RainCall } from '../../engine/rainCall';

function formatEta(etaSeconds: number): string {
    const minutes = Math.round(etaSeconds / 60);
    if (minutes < 60) return `${minutes} min`;
    return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
}

export default function RainCallCard({ call }: { call: RainCall }) {
    const wetness = call.wetness.toFixed(0);
    let border: string;
    let text: string;
    let title: string;
    let detail: string;
    let pulse = false;
    let Icon = CloudRain;

    if (call.action === 'BOX_WETS') {
        border = 'border-blue-500/50';
        text = 'text-blue-400';
        title = 'BOX FOR WETS';
        detail = `Track ${wetness}% wet`;
        pulse = true;
    } else if (call.action === 'BOX_SLICKS') {
        border = 'border-amber-500/50';
        text = 'text-amber-400';
        title = 'BACK TO SLICKS';
        detail = `Track drying · ${wetness}% wet`;
        Icon = Sun;
    } else {
        const laps = call.etaLaps !== undefined ? ` (~${call.etaLaps} laps)` : '';
        border = 'border-sky-500/50';
        text = 'text-sky-400';
        title = `RAIN ${Math.round((call.rainChance ?? 0) * 100)}%`;
        detail = `in ~${formatEta(call.etaSeconds ?? 0)}${laps}`;
    }

    return (
        <div className={`rounded-xl border p-4 flex flex-col gap-2 bg-gradient-to-br from-slate-900 to-slate-950 ${border}`}>
            <div className="text-[10px] font-bold uppercase tracking-widest text-indigo-400">Tyre call</div>
            <div className={`flex items-center gap-2 ${text}`}>
                <Icon size={22} />
                <span className={`text-2xl font-black ${pulse ? 'animate-pulse' : ''}`}>{title}</span>
            </div>
            <div className="text-xs text-slate-400">{detail}</div>
        </div>
    );
}
