import type { ReactNode } from 'react';

import { Stack } from '@/components/stack';

type InlineGroupProps = {
  children: ReactNode;
  wrap?: boolean;
};

export function InlineGroup({ children, wrap = true }: InlineGroupProps) {
  return (
    <Stack align="center" direction="row" gap="md" wrap={wrap}>
      {children}
    </Stack>
  );
}
