import { cva, type VariantProps } from 'class-variance-authority'
import type { PropsWithChildren } from 'react'

const stackVariants = cva('flex min-w-0', {
  variants: {
    direction: {
      column: 'flex-col',
      row: 'flex-row',
    },
    gap: {
      none: 'gap-0',
      xs: 'gap-1',
      sm: 'gap-2',
      md: 'gap-4',
      lg: 'gap-6',
      xl: 'gap-8',
    },
    align: {
      start: 'items-start',
      center: 'items-center',
      end: 'items-end',
      stretch: 'items-stretch',
      baseline: 'items-baseline',
    },
    justify: {
      start: 'justify-start',
      center: 'justify-center',
      end: 'justify-end',
      between: 'justify-between',
    },
    wrap: {
      true: 'flex-wrap',
      false: 'flex-nowrap',
    },
  },
  defaultVariants: {
    direction: 'column',
    gap: 'md',
    align: 'stretch',
    justify: 'start',
    wrap: false,
  },
})

type StackElement = 'div' | 'section' | 'nav' | 'header' | 'footer' | 'ul' | 'ol'

export type StackProps = PropsWithChildren<
  VariantProps<typeof stackVariants> & {
    as?: StackElement
  }
>

export function Stack({
  align,
  as: Comp = 'div',
  children,
  direction,
  gap,
  justify,
  wrap,
}: StackProps) {
  return (
    <Comp className={stackVariants({ align, direction, gap, justify, wrap })}>
      {children}
    </Comp>
  )
}
