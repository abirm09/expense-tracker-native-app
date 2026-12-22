import { Tabs } from 'expo-router';
import { LayoutDashboard, User, Wallet } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import * as React from 'react';
import { Platform } from 'react-native';

import { AiChatFab, TAB_BAR_HEIGHT } from '@/components/navigation/ai-chat-fab';
import { AppSidebar } from '@/components/navigation/app-sidebar';
import { Icon } from '@/components/ui/icon';
import { NAV_THEME } from '@/lib/theme';

/**
 * Hides the button of screens that are opened from elsewhere in the app. Not
 * `href: null`: since expo-router 58 that also redirects away from the screen.
 */
const HIDDEN = { display: 'none' } as const;

export default function TabLayout() {
  const { colorScheme } = useColorScheme();
  const theme = NAV_THEME[colorScheme ?? 'light'];
  const colors = theme.colors;

  return (
    <>
      <Tabs
        // Most screens are opened from the sidebar, not the tab bar. The
        // default `firstRoute` behaviour sent every back press (header back
        // button and Android hardware back) to Overview instead of the screen
        // the user came from, e.g. User Ledger → Overview instead of → Debts.
        backBehavior="history"
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colorScheme === 'dark' ? '#34d399' : '#059669',
          tabBarInactiveTintColor: colorScheme === 'dark' ? '#94a3b8' : '#64748b',
          tabBarStyle: {
            backgroundColor: colors.card,
            borderTopColor: colors.border,
            borderTopWidth: 1,
            height: TAB_BAR_HEIGHT,
            paddingBottom: Platform.OS === 'ios' ? 28 : 10,
            paddingTop: 8,
            zIndex: 0,
          },
          tabBarLabelStyle: {
            fontSize: 11,
            fontWeight: '600',
          },
        }}>
        {/* 3 Visible Bottom Navigation Tabs */}
        <Tabs.Screen
          name="index"
          options={{
            title: 'Overview',
            tabBarIcon: ({ color, size }) => (
              <Icon as={LayoutDashboard} color={color} size={size ?? 22} />
            ),
          }}
        />
        <Tabs.Screen
          name="accounts"
          options={{
            title: 'Accounts',
            tabBarIcon: ({ color, size }) => (
              <Icon as={Wallet} color={color} size={size ?? 22} />
            ),
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarIcon: ({ color, size }) => (
              <Icon as={User} color={color} size={size ?? 22} />
            ),
          }}
        />

        <Tabs.Screen
          name="debts"
          options={{
            title: 'Receivable & Payable',
            tabBarItemStyle: HIDDEN,
          }}
        />
        <Tabs.Screen
          name="debt-user"
          options={{
            title: 'User Ledger',
            tabBarItemStyle: HIDDEN,
          }}
        />
        <Tabs.Screen
          name="expenses"
          options={{
            title: 'Expenses',
            tabBarItemStyle: HIDDEN,
          }}
        />
        <Tabs.Screen
          name="income"
          options={{
            title: 'Income',
            tabBarItemStyle: HIDDEN,
          }}
        />
        <Tabs.Screen
          name="reports"
          options={{
            title: 'Reports',
            tabBarItemStyle: HIDDEN,
          }}
        />
        <Tabs.Screen
          name="ai-settings"
          options={{
            title: 'AI Settings',
            tabBarItemStyle: HIDDEN,
          }}
        />
      </Tabs>
      <AiChatFab />
      <AppSidebar />
    </>
  );
}
