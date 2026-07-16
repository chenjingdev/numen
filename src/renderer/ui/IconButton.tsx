import type { ButtonHTMLAttributes, ReactNode } from 'react'

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
  size?: 'small' | 'normal' | 'large'
  tone?: 'default' | 'danger'
  children: ReactNode
}

export function IconButton({
  label,
  active = false,
  size = 'normal',
  tone = 'default',
  children,
  className = '',
  ...props
}: IconButtonProps) {
  const sizeClass = size === 'normal' ? '' : size
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-active={active}
      data-tone={tone}
      className={`icon-button ${sizeClass} ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  )
}
