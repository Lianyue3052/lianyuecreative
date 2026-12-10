import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_BREAKDOWN_COLUMN_VIEWS,
  DEFAULT_JOURNAL_DAILY_PROMPTS,
  DEFAULT_MODES,
  DEFAULT_PROMPT_CATEGORIES,
  DEFAULT_SHORTCUTS,
  FONT_PAIRS,
  ROOM_GROUPS_ORDER,
  SECTION_DEFAULTS,
  getWorkspaceRoomMeta,
  isValidSidebarGroupId,
  normalizeThemeId,
  resolveThemePreset,
} from '../data/presets.ts';
import type {
  AppearanceSettings,
  JournalEncryptionMetadata,
  JournalPinHash,
  RoomGroupId,
  RoomView,
  SidebarGroupId,
  WorkspaceMode,
} from '../types/theme.ts';
import { setSettingDoc, stableSerialize } from '../utils/firestoreSync.ts';
import { SETTING_APPEARANCE } from '../utils/workspaceData.ts';

const LEGACY_STORAGE_KEY = 'atelier_board_appearance_v1';
const THEME_PREVIEW_CACHE_KEY = 'atelier_theme_preview_v1';
const APPEARANCE_DEBOUNCE_MS = 1500;

function normalizeJournalPinHash(raw: unknown): JournalPinHash | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<JournalPinHash>;
  if (
    typeof candidate.saltBase64 === 'string' &&
    candidate.saltBase64.length > 0 &&
    typeof candidate.hashBase64 === 'string' &&
    candidate.hashBase64.length > 0 &&
    typeof candidate.iterations === 'number' &&
    Number.isFinite(candidate.iterations) &&
    candidate.iterations >= 1000
  ) {
    return {
      saltBase64: candidate.saltBase64,
      hashBase64: candidate.hashBase64,
      iterations: Math.round(candidate.iterations),
    };
  }
  return null;
}

function normalizeJournalEncryption(
  raw: unknown
): JournalEncryptionMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<JournalEncryptionMetadata>;
  if (
    c.version !== 1 ||
    c.enabled !== true ||
    typeof c.kdfIterations !== 'number' ||
    !Number.isFinite(c.kdfIterations) ||
    c.kdfIterations < 600_000 ||
    typeof c.passphraseSaltBase64 !== 'string' ||
    !c.passphraseSaltBase64 ||
    typeof c.passphraseWrapIvBase64 !== 'string' ||
    !c.passphraseWrapIvBase64 ||
    typeof c.wrappedKeyByPassphraseBase64 !== 'string' ||
    !c.wrappedKeyByPassphraseBase64 ||
    typeof c.recoverySaltBase64 !== 'string' ||
    !c.recoverySaltBase64 ||
    typeof c.recoveryWrapIvBase64 !== 'string' ||
    !c.recoveryWrapIvBase64 ||
    typeof c.wrappedKeyByRecoveryBase64 !== 'string' ||
    !c.wrappedKeyByRecoveryBase64 ||
    typeof c.checkIvBase64 !== 'string' ||
    !c.checkIvBase64 ||
    typeof c.checkCiphertextBase64 !== 'string' ||
    !c.checkCiphertextBase64
  ) {
    return null;
  }
  const migrationState =
    c.migrationState === 'encrypting' || c.migrationState === 'decrypting'
      ? c.migrationState
      : 'idle';
  return {
    version: 1,
    enabled: true,
    kdfIterations: Math.round(c.kdfIterations),
    passphraseSaltBase64: c.passphraseSaltBase64,
    passphraseWrapIvBase64: c.passphraseWrapIvBase64,
    wrappedKeyByPassphraseBase64: c.wrappedKeyByPassphraseBase64,
    recoverySaltBase64: c.recoverySaltBase64,
    recoveryWrapIvBase64: c.recoveryWrapIvBase64,
    wrappedKeyByRecoveryBase64: c.wrappedKeyByRecoveryBase64,
    checkIvBase64: c.checkIvBase64,
    checkCiphertextBase64: c.checkCiphertextBase64,
    migrationState,
  };
}

export function migrateAppearance(
  raw: Partial<AppearanceSettings> | null
): AppearanceSettings {
  if (!raw) return DEFAULT_APPEARANCE;
  const theme = normalizeThemeId(raw.theme);
  const modes =
    Array.isArray(raw.modes) && raw.modes.length > 0
      ? raw.modes.map((m) => ({
          ...m,
          defaultView:
            (m.defaultView as string) === 'roadmap'
              ? ('timeline' as const)
              : m.defaultView,
          theme: normalizeThemeId(m.theme),
          animationIntensity:
            m.animationIntensity === 'off' ||
            m.animationIntensity === 'subtle' ||
            m.animationIntensity === 'normal'
              ? m.animationIntensity
              : 'subtle',
        }))
      : DEFAULT_MODES;
  const rawShortcuts = (raw.shortcuts ?? {}) as Record<string, string>;
  const shortcuts = {
    ...DEFAULT_SHORTCUTS,
    ...(raw.shortcuts ?? {}),
    ...(rawShortcuts.roomRoadmap && !rawShortcuts.roomTimeline
      ? { roomTimeline: rawShortcuts.roomRoadmap }
      : {}),
  };

  const hasCustomImage =
    raw.backdropMode === 'image' && Boolean(raw.customImageUrl?.trim());

  const fontPair =
    raw.fontPair === 'editorial-serif' || raw.fontPair === 'editorial-sans'
      ? raw.fontPair
      : DEFAULT_APPEARANCE.fontPair;

  const animationIntensity =
    raw.animationIntensity === 'off' ||
    raw.animationIntensity === 'subtle' ||
    raw.animationIntensity === 'normal'
      ? raw.animationIntensity
      : DEFAULT_APPEARANCE.animationIntensity;

  const rawCategories = Array.isArray(raw.promptCategories)
    ? Array.from(
        new Set(raw.promptCategories.map((c) => String(c).trim()).filter(Boolean))
      )
    : [];
  const promptCategories =
    rawCategories.length > 0 ? rawCategories : DEFAULT_PROMPT_CATEGORIES;

  const sidebarCollapsedGroups: SidebarGroupId[] = Array.isArray(
    raw.sidebarCollapsedGroups
  )
    ? Array.from(new Set(raw.sidebarCollapsedGroups.filter(isValidSidebarGroupId)))
    : [];

  const pinnedRooms: RoomView[] = Array.isArray(raw.pinnedRooms)
    ? Array.from(
        new Set(
          raw.pinnedRooms.filter((id): id is RoomView =>
            Boolean(getWorkspaceRoomMeta(id))
          )
        )
      )
    : [];

  const hiddenRooms: RoomView[] = Array.isArray(raw.hiddenRooms)
    ? Array.from(
        new Set(
          raw.hiddenRooms.filter((id): id is RoomView =>
            Boolean(getWorkspaceRoomMeta(id))
          )
        )
      )
    : [];

  const roomOrderByGroup: Partial<Record<RoomGroupId, RoomView[]>> = {};
  if (raw.roomOrderByGroup && typeof raw.roomOrderByGroup === 'object') {
    for (const grp of ROOM_GROUPS_ORDER) {
      const arr = raw.roomOrderByGroup[grp];
      if (!Array.isArray(arr)) continue;
      const validIds = Array.from(
        new Set(
          arr.filter((id): id is RoomView => {
            const meta = getWorkspaceRoomMeta(id);
            return Boolean(meta && meta.group === grp);
          })
        )
      );
      if (validIds.length > 0) {
        roomOrderByGroup[grp] = validIds;
      }
    }
  }

  return {
    theme,
    sidebarCollapsed: Boolean(raw.sidebarCollapsed),
    sidebarCollapsedGroups,
    pinnedRooms,
    hiddenRooms,
    roomOrderByGroup,
    promptCategories,
    backdropMode: hasCustomImage ? 'image' : 'clean',
    customImageUrl: hasCustomImage ? String(raw.customImageUrl) : '',
    scrimOpacity:
      typeof raw.scrimOpacity === 'number'
        ? raw.scrimOpacity
        : DEFAULT_APPEARANCE.scrimOpacity,
    textSizePx:
      typeof raw.textSizePx === 'number'
        ? raw.textSizePx
        : DEFAULT_APPEARANCE.textSizePx,
    fontPair,
    cardDensity:
      raw.cardDensity === 'compact' || raw.cardDensity === 'comfortable'
        ? raw.cardDensity
        : DEFAULT_APPEARANCE.cardDensity,
    columnWidth:
      raw.columnWidth === 'narrow' ||
      raw.columnWidth === 'standard' ||
      raw.columnWidth === 'wide'
        ? raw.columnWidth
        : DEFAULT_APPEARANCE.columnWidth,
    weekStartsOn: raw.weekStartsOn === 'sunday' ? 'sunday' : 'monday',
    sundayReviewReminder: Boolean(raw.sundayReviewReminder),
    focusTimerEnabled: Boolean(raw.focusTimerEnabled),
    focusTimerSound: Boolean(raw.focusTimerSound),
    focusPresets:
      Array.isArray(raw.focusPresets) &&
      raw.focusPresets.length === 3 &&
      raw.focusPresets.every((n) => typeof n === 'number' && n > 0)
        ? [
            Math.round(raw.focusPresets[0]),
            Math.round(raw.focusPresets[1]),
            Math.round(raw.focusPresets[2]),
          ]
        : DEFAULT_APPEARANCE.focusPresets,
    focusBreakMinutes:
      typeof raw.focusBreakMinutes === 'number' && raw.focusBreakMinutes >= 1
        ? Math.round(raw.focusBreakMinutes)
        : DEFAULT_APPEARANCE.focusBreakMinutes,
    learningSkillLimit:
      typeof raw.learningSkillLimit === 'number' && raw.learningSkillLimit >= 1
        ? Math.min(20, Math.round(raw.learningSkillLimit))
        : DEFAULT_APPEARANCE.learningSkillLimit,
    studyNewCardsPerDay:
      typeof raw.studyNewCardsPerDay === 'number' && raw.studyNewCardsPerDay >= 0
        ? Math.min(500, Math.round(raw.studyNewCardsPerDay))
        : DEFAULT_APPEARANCE.studyNewCardsPerDay,
    studyReviewsPerDay:
      typeof raw.studyReviewsPerDay === 'number' && raw.studyReviewsPerDay >= 0
        ? Math.min(2000, Math.round(raw.studyReviewsPerDay))
        : DEFAULT_APPEARANCE.studyReviewsPerDay,
    studyGoalUnit: raw.studyGoalUnit === 'cards' ? 'cards' : 'minutes',
    studyDailyGoalTarget:
      typeof raw.studyDailyGoalTarget === 'number' &&
      raw.studyDailyGoalTarget >= 1
        ? Math.min(1000, Math.round(raw.studyDailyGoalTarget))
        : DEFAULT_APPEARANCE.studyDailyGoalTarget,
    filmShotSizes: Array.isArray(raw.filmShotSizes) ? raw.filmShotSizes : [],
    filmCameraAngles: Array.isArray(raw.filmCameraAngles)
      ? raw.filmCameraAngles
      : [],
    filmCameraMovements: Array.isArray(raw.filmCameraMovements)
      ? raw.filmCameraMovements
      : [],
    promptBuilderStillSections: Array.isArray(raw.promptBuilderStillSections)
      ? raw.promptBuilderStillSections
      : [],
    promptBuilderMotionSections: Array.isArray(raw.promptBuilderMotionSections)
      ? raw.promptBuilderMotionSections
      : [],
    animationsEnabled:
      typeof raw.animationsEnabled === 'boolean'
        ? raw.animationsEnabled
        : DEFAULT_APPEARANCE.animationsEnabled,
    animationIntensity,
    soundEnabled:
      typeof raw.soundEnabled === 'boolean'
        ? raw.soundEnabled
        : DEFAULT_APPEARANCE.soundEnabled,
    soundVolume:
      typeof raw.soundVolume === 'number'
        ? raw.soundVolume
        : DEFAULT_APPEARANCE.soundVolume,
    highContrast: Boolean(raw.highContrast),
    minTextSizePx:
      typeof raw.minTextSizePx === 'number'
        ? raw.minTextSizePx
        : DEFAULT_APPEARANCE.minTextSizePx,
    reducedMotionMode:
      raw.reducedMotionMode === 'reduce' ||
      raw.reducedMotionMode === 'motion' ||
      raw.reducedMotionMode === 'system'
        ? raw.reducedMotionMode
        : DEFAULT_APPEARANCE.reducedMotionMode,
    dyslexiaFont: Boolean(raw.dyslexiaFont),
    largeClickTargets: Boolean(raw.largeClickTargets),
    activeModeId: raw.activeModeId ?? DEFAULT_APPEARANCE.activeModeId,
    modes,
    shortcuts,
    todayWidgetOrder: Array.isArray(raw.todayWidgetOrder)
      ? raw.todayWidgetOrder
      : DEFAULT_APPEARANCE.todayWidgetOrder,
    journalPinHash: normalizeJournalPinHash(raw.journalPinHash),
    journalEncryption: normalizeJournalEncryption(raw.journalEncryption),
    journalAutoLockMinutes:
      typeof raw.journalAutoLockMinutes === 'number' &&
      Number.isFinite(raw.journalAutoLockMinutes) &&
      raw.journalAutoLockMinutes >= 1
        ? Math.min(240, Math.round(raw.journalAutoLockMinutes))
        : 5,
    journalCountInOverview: Boolean(raw.journalCountInOverview),
    journalIncludeInExport: Boolean(raw.journalIncludeInExport),
    journalDictationEnabled: Boolean(raw.journalDictationEnabled),
    journalMorningShortcutEnabled: Boolean(raw.journalMorningShortcutEnabled),
    journalMorningStartHour:
      typeof raw.journalMorningStartHour === 'number' &&
      Number.isFinite(raw.journalMorningStartHour)
        ? Math.max(0, Math.min(23, Math.round(raw.journalMorningStartHour)))
        : 5,
    journalMorningEndHour:
      typeof raw.journalMorningEndHour === 'number' &&
      Number.isFinite(raw.journalMorningEndHour)
        ? Math.max(0, Math.min(23, Math.round(raw.journalMorningEndHour)))
        : 10,
    journalDailyPrompts:
      Array.isArray(raw.journalDailyPrompts) && raw.journalDailyPrompts.length === 3
        ? [
            String(raw.journalDailyPrompts[0] ?? '').trim() ||
              DEFAULT_JOURNAL_DAILY_PROMPTS[0],
            String(raw.journalDailyPrompts[1] ?? '').trim() ||
              DEFAULT_JOURNAL_DAILY_PROMPTS[1],
            String(raw.journalDailyPrompts[2] ?? '').trim() ||
              DEFAULT_JOURNAL_DAILY_PROMPTS[2],
          ]
        : [...DEFAULT_JOURNAL_DAILY_PROMPTS],
    breakdownCharTrigger:
      typeof raw.breakdownCharTrigger === 'string' && raw.breakdownCharTrigger.trim()
        ? raw.breakdownCharTrigger.trim().slice(0, 2)
        : '@',
    breakdownPropTrigger:
      typeof raw.breakdownPropTrigger === 'string' && raw.breakdownPropTrigger.trim()
        ? raw.breakdownPropTrigger.trim().slice(0, 2)
        : '&',
    breakdownClipLimitSec:
      typeof raw.breakdownClipLimitSec === 'number' &&
      Number.isFinite(raw.breakdownClipLimitSec) &&
      raw.breakdownClipLimitSec >= 1
        ? Math.min(120, Math.round(raw.breakdownClipLimitSec * 10) / 10)
        : 10,
    breakdownWordsPerSec:
      typeof raw.breakdownWordsPerSec === 'number' &&
      Number.isFinite(raw.breakdownWordsPerSec) &&
      raw.breakdownWordsPerSec >= 0.5
        ? Math.min(10, Math.round(raw.breakdownWordsPerSec * 10) / 10)
        : 2.5,
    breakdownShotNumberStyle:
      raw.breakdownShotNumberStyle === 'S01.1' ||
      raw.breakdownShotNumberStyle === '1A' ||
      raw.breakdownShotNumberStyle === 'plain' ||
      raw.breakdownShotNumberStyle === 'legacy'
        ? raw.breakdownShotNumberStyle
        : 'S01.1',
    breakdownColumnViews:
      Array.isArray(raw.breakdownColumnViews) && raw.breakdownColumnViews.length > 0
        ? raw.breakdownColumnViews.map((v) => ({
            id: String(v.id || `view-${Math.random().toString(36).slice(2, 6)}`),
            name: String(v.name || 'Custom view'),
            columns: Array.isArray(v.columns) ? v.columns.map(String).filter(Boolean) : [],
            ...(v.builtIn ? { builtIn: true } : {}),
          }))
        : DEFAULT_BREAKDOWN_COLUMN_VIEWS,
  };
}

function readCachedPreviewAppearanceOnce(): Partial<AppearanceSettings> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const cached = localStorage.getItem(THEME_PREVIEW_CACHE_KEY);
    if (cached) return JSON.parse(cached) as Partial<AppearanceSettings>;
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) return JSON.parse(legacy) as Partial<AppearanceSettings>;
  } catch {
    // Ignore read error
  }
  return null;
}

export interface UseAppearanceOptions {
  uid: string | null;
  remoteAppearance?: Partial<AppearanceSettings> | null;
  remoteHydrated?: boolean;
}

export function useAppearance(options: UseAppearanceOptions) {
  const { uid, remoteAppearance, remoteHydrated = false } = options;

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [settings, setSettings] = useState<AppearanceSettings>(() => {
    const cached = readCachedPreviewAppearanceOnce();
    return cached ? migrateAppearance(cached) : DEFAULT_APPEARANCE;
  });
  const [isAppearanceSyncing, setIsAppearanceSyncing] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const uidRef = useRef<string | null>(uid);
  uidRef.current = uid;
  const dirtyRef = useRef(false);
  const lastCommittedHashRef = useRef<string>(stableSerialize(DEFAULT_APPEARANCE));
  const debounceTimerRef = useRef<number | null>(null);

  const flushPendingAppearance = useCallback(async () => {
    if (debounceTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const activeUid = uidRef.current;
    if (!activeUid || !dirtyRef.current) {
      setIsAppearanceSyncing(false);
      return;
    }
    const current = settingsRef.current;
    const nextHash = stableSerialize(current);
    dirtyRef.current = false;
    if (nextHash === lastCommittedHashRef.current) {
      setIsAppearanceSyncing(false);
      return;
    }
    setIsAppearanceSyncing(true);
    try {
      await setSettingDoc(activeUid, SETTING_APPEARANCE, current);
      lastCommittedHashRef.current = nextHash;
    } finally {
      setIsAppearanceSyncing(false);
    }
  }, []);

  // Reset local state cleanly on user switch / sign out
  useEffect(() => {
    if (debounceTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    dirtyRef.current = false;
    setIsAppearanceSyncing(false);
    if (!uid) {
      const cached = readCachedPreviewAppearanceOnce();
      const base = cached ? migrateAppearance(cached) : DEFAULT_APPEARANCE;
      lastCommittedHashRef.current = stableSerialize(base);
      setSettings(base);
    }
  }, [uid]);

  // Apply incoming Firestore snapshot when not overwriting mid-edit
  useEffect(() => {
    if (!uid || !remoteHydrated) return;
    if (dirtyRef.current) return;

    if (remoteAppearance) {
      const migrated = migrateAppearance(remoteAppearance);
      const hash = stableSerialize(migrated);
      lastCommittedHashRef.current = hash;
      if (stableSerialize(settingsRef.current) !== hash) {
        setSettings(migrated);
      }
    } else {
      // Fresh cloud account with no appearance doc yet: keep defaults in memory without writing on load
      lastCommittedHashRef.current = stableSerialize(DEFAULT_APPEARANCE);
    }
  }, [remoteAppearance, remoteHydrated, uid]);

  // Flush pending appearance changes when tab hides
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingAppearance();
      }
    };
    const onPageHide = () => {
      void flushPendingAppearance();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [flushPendingAppearance]);

  const scheduleAppearanceSave = useCallback(
    (next: AppearanceSettings) => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(
            THEME_PREVIEW_CACHE_KEY,
            JSON.stringify({ theme: next.theme, fontPair: next.fontPair })
          );
        }
      } catch {
        // Ignore storage preview cache errors
      }
      if (!uidRef.current) return;
      const hash = stableSerialize(next);
      if (hash === lastCommittedHashRef.current) {
        dirtyRef.current = false;
        setIsAppearanceSyncing(false);
        return;
      }
      dirtyRef.current = true;
      setIsAppearanceSyncing(true);
      if (debounceTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void flushPendingAppearance();
      }, APPEARANCE_DEBOUNCE_MS);
    },
    [flushPendingAppearance]
  );

  const commitLocalSettings = useCallback(
    (updater: (prev: AppearanceSettings) => AppearanceSettings) => {
      const next = updater(settingsRef.current);
      settingsRef.current = next;
      setSettings(next);
      scheduleAppearanceSave(next);
    },
    [scheduleAppearanceSave]
  );

  const resolvedTheme = resolveThemePreset(settings.theme, systemPrefersDark);

  useEffect(() => {
    const root = document.documentElement;
    const isDark = resolvedTheme.isDark;
    const tokens = resolvedTheme.tokens;

    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    root.setAttribute('data-theme', resolvedTheme.id);
    root.setAttribute('data-contrast', settings.highContrast ? 'high' : 'normal');
    root.setAttribute('data-dyslexia', settings.dyslexiaFont ? 'true' : 'false');
    root.setAttribute(
      'data-large-targets',
      settings.largeClickTargets ? 'true' : 'false'
    );

    // Exact Paper (#D9480F) and Ink (#F4743B) accents
    root.style.setProperty('--accent', tokens.accent);
    root.style.setProperty('--accent-hover', tokens.accentHover);
    root.style.setProperty('--accent-soft', tokens.accentSoft);
    root.style.setProperty('--accent-contrast', tokens.accentContrast);

    root.style.setProperty('--bg-page', tokens.bgPage);
    root.style.setProperty('--bg-card', tokens.bgCard);
    root.style.setProperty('--bg-subtle', tokens.bgSubtle);
    root.style.setProperty('--text-primary', tokens.textPrimary);
    root.style.setProperty('--text-secondary', tokens.textSecondary);
    root.style.setProperty('--text-muted', tokens.textMuted);

    if (!settings.highContrast) {
      root.style.setProperty('--border-hairline', tokens.borderHairline);
      root.style.setProperty('--border-strong', tokens.borderStrong);
    } else {
      root.style.removeProperty('--border-hairline');
      root.style.removeProperty('--border-strong');
    }

    root.style.setProperty('--shadow-overlay', tokens.shadowOverlay);

    const effectiveTextSize = Math.max(settings.minTextSizePx, settings.textSizePx);
    root.style.setProperty('--text-base', `${effectiveTextSize}px`);
    root.style.setProperty('--text-min', `${settings.minTextSizePx}px`);

    const pair =
      FONT_PAIRS.find((f) => f.id === settings.fontPair) ?? FONT_PAIRS[0];
    if (settings.dyslexiaFont) {
      const lexend = "'Lexend', -apple-system, BlinkMacSystemFont, sans-serif";
      root.style.setProperty('--font-display', lexend);
      root.style.setProperty('--font-sans', lexend);
    } else {
      root.style.setProperty('--font-display', pair.displayFont);
      root.style.setProperty('--font-sans', pair.bodyFont);
    }
  }, [resolvedTheme, settings]);

  const updateSettings = useCallback(
    (patch: Partial<AppearanceSettings>) => {
      commitLocalSettings((prev) => ({ ...prev, ...patch }));
    },
    [commitLocalSettings]
  );

  const replaceAppearance = useCallback(
    (next: Partial<AppearanceSettings>) => {
      commitLocalSettings(() => migrateAppearance(next));
    },
    [commitLocalSettings]
  );

  const resetAppearance = useCallback(() => {
    commitLocalSettings((prev) => ({
      ...DEFAULT_APPEARANCE,
      journalEncryption: prev.journalEncryption ?? null,
      journalPinHash: prev.journalPinHash ?? null,
    }));
  }, [commitLocalSettings]);

  const resetSection = useCallback(
    (section: keyof typeof SECTION_DEFAULTS) => {
      commitLocalSettings((prev) => ({
        ...prev,
        ...SECTION_DEFAULTS[section],
      }));
    },
    [commitLocalSettings]
  );

  const applyMode = useCallback(
    (modeId: string): WorkspaceMode | null => {
      let matched: WorkspaceMode | null = null;
      commitLocalSettings((prev) => {
        const mode = prev.modes.find((m) => m.id === modeId);
        if (!mode) return prev;
        matched = mode;
        return {
          ...prev,
          activeModeId: mode.id,
          theme: mode.theme,
          cardDensity: mode.density,
          animationIntensity: mode.animationIntensity,
          animationsEnabled: mode.animationIntensity !== 'off',
        };
      });
      return matched;
    },
    [commitLocalSettings]
  );

  const createMode = useCallback(
    (name: string, defaultView: WorkspaceMode['defaultView']) => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const newMode: WorkspaceMode = {
        id: `mode-${Date.now().toString(36)}`,
        name: trimmed,
        theme: settingsRef.current.theme,
        density: settingsRef.current.cardDensity,
        animationIntensity: settingsRef.current.animationIntensity,
        defaultView,
        builtIn: false,
      };
      commitLocalSettings((prev) => ({
        ...prev,
        activeModeId: newMode.id,
        modes: [...prev.modes, newMode],
      }));
      return newMode;
    },
    [commitLocalSettings]
  );

  const renameMode = useCallback(
    (modeId: string, nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed) return;
      commitLocalSettings((prev) => ({
        ...prev,
        modes: prev.modes.map((m) =>
          m.id === modeId ? { ...m, name: trimmed } : m
        ),
      }));
    },
    [commitLocalSettings]
  );

  const updateModeSettings = useCallback(
    (modeId: string, patch: Partial<WorkspaceMode>) => {
      commitLocalSettings((prev) => ({
        ...prev,
        modes: prev.modes.map((m) =>
          m.id === modeId ? { ...m, ...patch } : m
        ),
      }));
    },
    [commitLocalSettings]
  );

  const deleteMode = useCallback(
    (modeId: string) => {
      commitLocalSettings((prev) => {
        const target = prev.modes.find((m) => m.id === modeId);
        if (!target || target.builtIn || prev.modes.length <= 1) return prev;
        const remaining = prev.modes.filter((m) => m.id !== modeId);
        return {
          ...prev,
          modes: remaining,
          activeModeId:
            prev.activeModeId === modeId ? remaining[0].id : prev.activeModeId,
        };
      });
    },
    [commitLocalSettings]
  );

  return {
    settings,
    resolvedTheme,
    isDarkTheme: resolvedTheme.isDark,
    isAppearanceSyncing,
    flushPendingAppearance,
    updateSettings,
    replaceAppearance,
    resetAppearance,
    resetSection,
    applyMode,
    createMode,
    renameMode,
    updateModeSettings,
    deleteMode,
  };
}
