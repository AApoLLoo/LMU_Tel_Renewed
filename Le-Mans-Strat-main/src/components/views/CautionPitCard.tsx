import { Flag } from 'lucide-react';
import type { CautionAction, CautionPhase, CautionPitCall } from '../../engine/cautionPit';

const PHASE_LABEL: Record<CautionPhase, string> = {
    CLOSED: 'Pits closed',
    LEAD_LAP: 'Lead lap only',
    OPEN: 'Pits open',
};

const ACTION_STYLE: Record<CautionAction, { title: string; border: string; text: string; pulse: string }> = {
    PIT_NOW: { title: 'BOX NOW', border: 'border-emerald-500/60', text: 'text-emerald-400', pulse: 'animate-pulse' },
    WAIT: { title: 'GET READY', border: 'border-amber-500/60', text: 'text-amber-400', pulse: '' },
    STAY_OUT: { title: 'STAY OUT', border: 'border-slate-600', text: 'text-slate-300', pulse: '' },
};

export default function CautionPitCard({ call }: { call: CautionPitCall }) {
    const style = ACTION_STYLE[call.action];
    return (
        <div className={`rounded-xl border p-4 flex flex-col gap-2 bg-gradient-to-br from-slate-900 to-slate-950 ${style.border}`}>
            <div className={`flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest ${style.text}`}>
                <Flag size={12} />
                Caution · {PHASE_LABEL[call.phase]}
            </div>
            <div className={`text-3xl font-black ${style.text} ${style.pulse}`}>{style.title}</div>
            {call.action === 'PIT_NOW' && (
                <div className="text-sm font-semibold text-emerald-300">+{call.timeGain.toFixed(0)} s vs green stop</div>
            )}
            <div className="text-xs text-slate-400">{call.reason}</div>
        </div>
    );
}
