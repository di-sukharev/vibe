import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

import { useUiTheme, type UiTheme } from '@/components/ui/theme';

type StackAlign = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
type StackJustify = 'start' | 'center' | 'end' | 'between';
type StackGap = 'none' | keyof UiTheme['spacing'];

export type StackProps = {
  align?: StackAlign;
  children: ReactNode;
  direction?: 'column' | 'row';
  gap?: StackGap;
  justify?: StackJustify;
  wrap?: boolean;
};

const alignMap: Record<StackAlign, ViewStyle['alignItems']> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
  baseline: 'baseline',
};

const justifyMap: Record<StackJustify, ViewStyle['justifyContent']> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  between: 'space-between',
};

export function Stack({
  align = 'stretch',
  children,
  direction = 'column',
  gap = 'md',
  justify = 'start',
  wrap = false,
}: StackProps) {
  const theme = useUiTheme();

  return (
    <View
      style={[
        styles.root,
        {
          alignItems: alignMap[align],
          flexDirection: direction,
          flexWrap: wrap ? 'wrap' : 'nowrap',
          gap: gap === 'none' ? 0 : theme.spacing[gap],
          justifyContent: justifyMap[justify],
        },
      ]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    minWidth: 0,
  },
});
