import type { ButtonHTMLAttributes } from 'react'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

const variants: Record<Variant, string> = {
  primary: 'bg-blue-600 hover:bg-blue-500 text-white border-blue-400/40',
  secondary: 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600/70',
  danger: 'bg-red-600 hover:bg-red-500 text-white border-red-400/40',
  ghost: 'bg-transparent hover:bg-white/10 text-slate-300 border-transparent',
}

export function Button({ variant = 'secondary', className = '', type = 'button', ...rest }: { variant?: Variant } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`min-h-10 rounded-lg border px-4 py-2 text-sm font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70 ${variants[variant]} ${className}`}
      {...rest}
    />
  )
}
