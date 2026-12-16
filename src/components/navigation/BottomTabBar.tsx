import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { canopyTokens } from '../../theme/tokens';

/**
 * PatchWork bottom navigation shell.
 *
 * Kept intentionally small and platform-safe: every destination is at least
 * 44px tall, labels remain monospaced telemetry chrome, and focus is conveyed
 * through both color and a persistent geometric active indicator.
 */
export default function BottomTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();

  return (
    <View
      testID="patchwork-bottom-tab-bar"
      style={[styles.container, { paddingBottom: Math.max(insets.bottom, 8) }]}
    >
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const focused = state.index === index;
        const color = focused ? canopyTokens.colors.primaryCyan : canopyTokens.colors.blueprintGrid;
        const label = typeof options.tabBarLabel === 'string'
          ? options.tabBarLabel
          : options.title ?? route.name;

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });

          if (!focused && !event.defaultPrevented) {
            navigation.navigate(route.name, route.params);
          }
        };

        const onLongPress = () => {
          navigation.emit({ type: 'tabLongPress', target: route.key });
        };

        return (
          <Pressable
            key={route.key}
            testID={`bottom-tab-${route.name.toLowerCase()}`}
            accessibilityRole="button"
            accessibilityState={focused ? { selected: true } : {}}
            accessibilityLabel={label}
            onPress={onPress}
            onLongPress={onLongPress}
            style={styles.tabItem}
          >
            <View style={[styles.activeIndicator, focused && styles.activeIndicatorVisible]} />
            {options.tabBarIcon?.({ focused, color, size: focused ? 20 : 18 })}
            <Text style={[styles.label, { color }]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: canopyTokens.colors.terminalCanvas,
    borderTopWidth: 1,
    borderTopColor: canopyTokens.colors.blueprintGrid,
    paddingTop: 4,
  },
  tabItem: {
    flex: 1,
    minHeight: 56,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
  },
  activeIndicator: {
    position: 'absolute',
    top: -5,
    width: 28,
    height: 2,
    backgroundColor: 'transparent',
  },
  activeIndicatorVisible: {
    backgroundColor: canopyTokens.colors.primaryCyan,
  },
  label: {
    fontFamily: 'monospace',
    fontSize: 8,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
});
