import type { ButtonHTMLAttributes } from 'react'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

const variants: Record<Variant, string> = {
  primary: 'bg-fg-1 text-ink-bg hover:bg-white',
  secondary: 'bg-ink-raised text-fg-1 border border-line hover:bg-[#222735]',
  danger: 'bg-neg text-white hover:bg-[#ec5b60]',
  ghost: 'bg-transparent text-fg-2 hover:bg-ink-raised hover:text-fg-1',
}

export function Button({ variant = 'secondary', className = '', type = 'button', ...rest }: { variant?: Variant } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-[13px] font-medium transition-colors duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fbt ${variants[variant]} ${className}`}
      {...rest}
    />
  )
}
