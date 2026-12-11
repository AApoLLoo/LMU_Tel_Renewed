import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'

const control = 'min-h-10 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 text-slate-100 focus:border-blue-400 focus:outline-none'

export function TextField({ label, ...rest }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-bold uppercase tracking-wider text-slate-300">{label}</span>
      <input className={control} {...rest} />
    </label>
  )
}

export function SelectField({ label, children, ...rest }: { label: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-bold uppercase tracking-wider text-slate-300">{label}</span>
      <select className={control} {...rest}>{children}</select>
    </label>
  )
}
