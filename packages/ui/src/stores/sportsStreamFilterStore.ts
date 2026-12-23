// Language filter for suggested match streams (Norwegian / Scandinavian / English), kept across restarts.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { LANGUAGE_GROUPS, type LanguageGroup } from '../services/sports/channelLabels';

interface SportsStreamFilterState {
  /** Chosen groups; empty means every stream, unknown language included. */
  languageGroups: LanguageGroup[];
  toggleLanguageGroup: (group: LanguageGroup) => void;
  clearLanguageGroups: () => void;
}

export const useSportsStreamFilterStore = create<SportsStreamFilterState>()(
  persist(
    (set) => ({
      languageGroups: [],
      toggleLanguageGroup: (group) =>
        set((s) => ({
          languageGroups: s.languageGroups.includes(group)
            ? s.languageGroups.filter((g) => g !== group)
            : LANGUAGE_GROUPS.filter((g) => g === group || s.languageGroups.includes(g)),
        })),
      clearLanguageGroups: () => set({ languageGroups: [] }),
    }),
    {
      name: 'sports-stream-language-filter',
      version: 1,
      partialize: (s) => ({ languageGroups: s.languageGroups }),
      merge: (persisted, current) => {
        const groups = (persisted as { languageGroups?: unknown })?.languageGroups;
        const valid = Array.isArray(groups) ? LANGUAGE_GROUPS.filter((g) => groups.includes(g)) : [];
        return { ...current, languageGroups: valid };
      },
    }
  )
);
