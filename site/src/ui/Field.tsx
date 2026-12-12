import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'

const control = 'h-10 w-full rounded-lg border border-[rgba(238,240,245,0.12)] bg-ink-card px-3 text-fg-1 focus:border-fbt focus:outline-none focus:ring-[3px] focus:ring-fbt/20'

export function TextField({ label, ...rest }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs text-fg-3">{label}</span>
      <input className={control} {...rest} />
    </label>
  )
}

export function SelectField({ label, children, ...rest }: { label: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs text-fg-3">{label}</span>
      <select className={control} {...rest}>{children}</select>
    </label>
  )
}
