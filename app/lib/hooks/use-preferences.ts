import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';

export interface UserPreferences {
  naming_convention: 'awesome' | 'standard';
  theme: 'light' | 'dim' | 'dark' | 'system';
  notification_bundle: boolean;
  // Clarity Phase 7 (P2) — the Today section's list/board lens, persisted cross-device.
  today_view: 'list' | 'board';
  // Clarity Phase 3 (Reckoning, spec Q9/G10) — Today's energy filter chip, persisted
  // cross-device same as today_view above.
  energy_filter: 'all' | 'low_energy' | 'deep_work';
  // Home screen Slice 1: which first screen /dashboard renders. 'quest' is the Quest Board (owner only, task 5a0a0348).
  // 'hub' is dashboard version C as his first screen (owner only, task cc3d78d9).
  home_view: 'overlook' | 'home' | 'quest' | 'hub';
  // Automatic time tracking: the designer portal starts this person's timer when they open a page only while on.
  auto_time_tracking: boolean;
  // Recurring work tab: group labels this person collapsed, plus "__background:open" when the background section is open.
  recurring_collapsed_groups?: string[];
}

interface PreferencesResponse {
  preferences: UserPreferences;
}

export const preferencesKeys = {
  all: ['preferences'] as const,
  current: () => [...preferencesKeys.all, 'current'] as const,
};

export function usePreferences() {
  return useQuery({
    queryKey: preferencesKeys.current(),
    queryFn: () => apiClient.get<PreferencesResponse>('/users/me/preferences'),
    staleTime: Infinity, // Preferences rarely change
  });
}

export function useUpdatePreferences() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (updates: Partial<UserPreferences>) =>
      apiClient.patch<PreferencesResponse>('/users/me/preferences', updates),
    onSuccess: (data) => {
      queryClient.setQueryData(preferencesKeys.current(), data);
    },
  });
}
