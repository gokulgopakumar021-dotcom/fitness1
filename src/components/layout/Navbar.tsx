import { isProgressTab } from './ProgressSectionNav';
import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Flame,
  Dumbbell,
  TrendingUp,
  Apple,
  Activity,
  FileSpreadsheet,
  BarChart3,
  Settings,
  Sparkles,
  Play,
  Pause,
  Bot,
  Bluetooth,
  Menu,
  ChevronRight,
  Sun,
  Moon,
  History,
  Home,
  Video,
  Camera,
  Lightbulb,
  LineChart,
  CreditCard,
  Ruler,
} from 'lucide-react';
import { UserProfile, WorkoutSession } from '../../types';
import { useBluetoothGadget } from '../../context/BluetoothGadgetContext';
import { useTheme } from '../../context/ThemeContext';
import { Modal } from '../ui/Modal';
import { cn } from '../ui/cn';
import { BrandEmblem } from '../ui/BrandLogo';
import { SyncStatusBadge } from '../sync/SyncStatusBadge';
import { PremiumMark } from '../billing/PremiumLock';
import { isPremiumTab } from '../../lib/premiumFeatures';
import { usePremiumAccess } from '../../context/EntitlementContext';
import { requestOpenBilling } from '../../lib/billingGate';
import { planStatusLabel } from '../../lib/planStatus';
import { useBackToClose } from '../../hooks/useTabHistory';

export type NavTab =
  | 'home'
  | 'dashboard'
  | 'workouts'
  | 'mirror'
  | 'progression'
  | 'nutrition'
  | 'body'
  | 'plans'
  | 'reports'
  | 'timeline'
  | 'trainer'
  | 'videos'
  | 'settings';

interface HeaderProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: WorkoutSession | null;
  onResumeActiveSession: () => void;
  profile: UserProfile;
  isDemoMode: boolean;
  onClearDemoData: () => void;
  onToggleUnit: () => void;
}

export const NAV_ITEMS = [
  { id: 'home' as NavTab, label: 'Today', icon: Home },
  { id: 'dashboard' as NavTab, label: 'Insights', icon: Lightbulb },
  { id: 'workouts' as NavTab, label: 'Workouts', icon: Dumbbell },
  { id: 'mirror' as NavTab, label: 'Workout Mirror', icon: Camera },
  { id: 'trainer' as NavTab, label: 'Coach', icon: Bot },
  { id: 'videos' as NavTab, label: 'Exercises', icon: Video },
  { id: 'progression' as NavTab, label: 'Strength', icon: TrendingUp },
  { id: 'nutrition' as NavTab, label: 'Nutrition', icon: Apple },
  { id: 'body' as NavTab, label: 'Body', icon: Activity },
  { id: 'timeline' as NavTab, label: 'History', icon: History },
  { id: 'plans' as NavTab, label: 'Routines', icon: FileSpreadsheet },
  { id: 'reports' as NavTab, label: 'Analytics', icon: BarChart3 },
  { id: 'settings' as NavTab, label: 'Settings', icon: Settings },
];

const NAV_BY_ID = Object.fromEntries(NAV_ITEMS.map((i) => [i.id, i])) as Record<
  NavTab,
  (typeof NAV_ITEMS)[number]
>;

/** Descriptive subtitle shown next to a branded name. Workout Mirror keeps its name; "Form Check" says what it is. */
const NAV_SUBTITLE: Partial<Record<NavTab, string>> = { mirror: 'Form Check' };

/** Desktop sidebar grouping by task. Every NavTab appears exactly once; this only groups existing destinations. */
export const NAV_GROUPS: { label: string; items: NavTab[] }[] = [
  { label: 'Today', items: ['home'] },
  { label: 'Train', items: ['workouts', 'plans', 'videos', 'mirror'] },
  { label: 'Nutrition', items: ['nutrition'] },
  { label: 'Progress', items: ['progression', 'body', 'dashboard', 'timeline', 'reports'] },
  { label: 'Coach', items: ['trainer'] },
  { label: 'Settings', items: ['settings'] },
];

/** Mobile: four destinations + "More". Each maps to an existing tab; `also` lists tabs that keep the item highlighted. */
const MOBILE_PRIMARY: { id: NavTab; label: string; icon: typeof Home; also: NavTab[] }[] = [
  { id: 'home', label: 'Today', icon: Home, also: [] },
  { id: 'workouts', label: 'Train', icon: Dumbbell, also: [] },
  { id: 'nutrition', label: 'Nutrition', icon: Apple, also: [] },
  { id: 'dashboard', label: 'Progress', icon: LineChart, also: ['progression', 'reports', 'timeline'] },
];

/** The More sheet. The first six are the secondary destinations; "Progress details" keeps the existing progress screens one tap away. */
const MOBILE_MORE: { id: NavTab; label: string; desc: string }[] = [
  { id: 'trainer', label: 'Coach', desc: 'Get guidance from Coach Iron.' },
  { id: 'mirror', label: 'Workout Mirror', desc: 'Check your form and count repetitions with your camera.' },
  { id: 'videos', label: 'Exercises', desc: 'Browse exercise videos and form guides.' },
  { id: 'plans', label: 'Routines', desc: 'Manage your workout plans.' },
  { id: 'body', label: 'Body', desc: 'Track weight and body measurements.' },
  { id: 'settings', label: 'Settings', desc: 'Manage your profile, preferences and account.' },
];
const MOBILE_MORE_PROGRESS: { id: NavTab; label: string; desc: string }[] = [
  { id: 'progression', label: 'Strength', desc: 'See suggested weight increases and your estimated one-rep max.' },
  { id: 'reports', label: 'Analytics', desc: 'Training volume, personal records and consistency.' },
  { id: 'timeline', label: 'History', desc: 'Your progress history and period comparisons.' },
];

const ThemeToggleIcon: React.FC<{ theme: 'dark' | 'light' }> = ({ theme }) =>
  theme === 'dark' ? (
    <Sun className="w-4 h-4 text-warning" aria-hidden />
  ) : (
    <Moon className="w-4 h-4 text-info" aria-hidden />
  );

const menuRow =
  'w-full flex items-center justify-between gap-3 min-h-[44px] px-3 rounded-lg text-sm text-left text-[var(--text-primary)] hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * Account menu behind the avatar. Holds the preferences that used to crowd the header (units, theme, Bluetooth gadgets) and the
 * account section (plan status read from the existing billing status, and a route to the existing billing screen).
 * Every control calls the same handler the header button used, so no setting has a second copy of its state.
 */
const AvatarMenu: React.FC<{
  profile: UserProfile;
  onSelectTab: (tab: NavTab) => void;
  onToggleUnit: () => void;
}> = ({ profile, onSelectTab, onToggleUnit }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { isConnected, liveHeartRate, setIsGadgetModalOpen } = useBluetoothGadget();
  const { theme, toggleTheme } = useTheme();
  const { status, loading } = usePremiumAccess();
  const plan = planStatusLabel(status);
  const nextUnit = profile.preferredUnit === 'kg' ? 'lbs' : 'kg';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="relative w-9 h-9 rounded-full bg-surface-2 border border-line-strong hover:border-[var(--text-muted)] text-[var(--text-primary)] text-xs font-bold flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        title="Account and preferences"
        aria-label={isConnected ? 'Account and preferences. Bluetooth gadget connected' : 'Account and preferences'}
      >
        {profile.name ? profile.name.slice(0, 1).toUpperCase() : 'A'}
        {isConnected && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-info ring-2 ring-[var(--bg-canvas)]" aria-hidden />}
      </button>

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label="Account and preferences"
          className="absolute right-0 top-[calc(100%+0.5rem)] z-50 w-[min(20rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-card bg-surface border border-line-strong shadow-2xl p-2 il-fade-in"
        >
          <p className="px-3 pt-1.5 pb-1 text-label font-semibold tracking-wide text-[var(--text-muted)]">Account</p>
          <div className="px-3 pb-1">
            <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{profile.name || 'Your account'}</p>
            {plan ? (
              <p className="text-xs text-[var(--text-secondary)]" data-plan-status>
                {plan}
              </p>
            ) : loading ? (
              <p className="text-xs text-[var(--text-secondary)]">Checking your plan…</p>
            ) : null}
          </div>
          <button type="button" className={menuRow} onClick={run(() => requestOpenBilling())}>
            <span className="flex items-center gap-3">
              <CreditCard className="w-4 h-4 text-[var(--text-muted)]" aria-hidden />
              Manage plan
            </span>
            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" aria-hidden />
          </button>

          <p className="px-3 pt-3 pb-1 text-label font-semibold tracking-wide text-[var(--text-muted)]">Preferences</p>
          <button type="button" className={menuRow} onClick={onToggleUnit} aria-label={`Unit: ${profile.preferredUnit}. Tap to switch to ${nextUnit}`}>
            <span className="flex items-center gap-3">
              <Ruler className="w-4 h-4 text-[var(--text-muted)]" aria-hidden />
              Units
            </span>
            <span className="text-xs font-semibold uppercase text-volt-adaptive">{profile.preferredUnit}</span>
          </button>
          <button
            type="button"
            className={menuRow}
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            <span className="flex items-center gap-3">
              <ThemeToggleIcon theme={theme} />
              {theme === 'dark' ? 'Light theme' : 'Dark theme'}
            </span>
          </button>
          <button
            type="button"
            className={menuRow}
            onClick={run(() => setIsGadgetModalOpen(true))}
            aria-label={
              isConnected
                ? liveHeartRate
                  ? `Bluetooth gadgets. Connected, heart rate ${liveHeartRate} BPM`
                  : 'Bluetooth gadgets. Connected'
                : 'Connect Bluetooth gadget'
            }
          >
            <span className="flex items-center gap-3">
              <Bluetooth className="w-4 h-4 text-[var(--text-muted)]" aria-hidden />
              Bluetooth gadgets
            </span>
            <span className="text-xs text-[var(--text-secondary)] tabular">
              {isConnected ? (liveHeartRate ? `${liveHeartRate} BPM` : 'Connected') : 'Connect'}
            </span>
          </button>

          <div className="mt-2 pt-2 border-t border-line">
            <button type="button" className={menuRow} onClick={run(() => onSelectTab('settings'))}>
              <span className="flex items-center gap-3">
                <Settings className="w-4 h-4 text-[var(--text-muted)]" aria-hidden />
                Settings
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const TopHeader: React.FC<HeaderProps> = ({
  currentTab,
  onSelectTab,
  activeSession,
  onResumeActiveSession,
  profile,
  isDemoMode,
  onClearDemoData,
  onToggleUnit
}) => {
  return (
    <header className="sticky top-0 z-40 bg-[var(--header-bg)] backdrop-blur-xl border-b border-line safe-area-pt">
      <div className="flex items-center justify-between gap-2 h-14 px-3 sm:px-4 lg:px-6 max-w-7xl mx-auto">
        {/* Brand */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="flex items-center gap-2.5 select-none shrink-0"
            aria-label="Iron Log AI home"
          >
            <BrandEmblem className="h-7 sm:h-8" />
            <span className="flex items-baseline gap-2">
              <span className="text-[15px] sm:text-[17px] font-extrabold italic tracking-tight text-[var(--text-primary)] leading-none">
                IRON LOG <span className="text-accent">AI</span>
              </span>
              <span className="hidden xl:inline text-xs font-medium text-[var(--text-muted)]">Train smarter. Build stronger.</span>
            </span>
          </button>

          {isDemoMode && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-warning/10 border border-warning/30 text-warning text-xs font-semibold">
              <Sparkles className="w-3 h-3" aria-hidden />
              Demo
              {/* Progress pages carry their own banner with the Clear action: one Clear per page. */}
              {!isProgressTab(currentTab) && (
                <button
                  type="button"
                  onClick={onClearDemoData}
                  className="underline underline-offset-2 hover:opacity-80 transition-opacity ml-0.5"
                  title="Remove demo data (your own data is kept)"
                >
                  Clear
                </button>
              )}
            </span>
          )}
        </div>

        {/* Right actions: sync status, return-to-workout pill, account menu */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <SyncStatusBadge />
          {activeSession && currentTab !== 'workouts' && (
            <button
              type="button"
              onClick={onResumeActiveSession}
              className={cn(
                'flex items-center gap-1.5 h-9 px-3 rounded-full text-xs font-semibold transition-colors min-w-0',
                activeSession.isPaused
                  ? 'bg-danger/10 border border-danger/30 text-danger hover:bg-danger/20'
                  : 'bg-accent text-accent-ink hover:bg-accent-hover'
              )}
              aria-label={`${activeSession.isPaused ? 'Resume paused' : 'Return to active'} workout ${activeSession.dayName}`}
            >
              {activeSession.isPaused ? (
                <Pause className="w-3.5 h-3.5 shrink-0" aria-hidden />
              ) : (
                <Play className="w-3.5 h-3.5 shrink-0 fill-current" aria-hidden />
              )}
              <span className="truncate max-w-[84px] sm:max-w-[160px]">
                {activeSession.isPaused ? 'Paused · ' : ''}
                {activeSession.dayName}
              </span>
            </button>
          )}

          <AvatarMenu profile={profile} onSelectTab={onSelectTab} onToggleUnit={onToggleUnit} />
        </div>
      </div>
    </header>
  );
};

export const DesktopSidebar: React.FC<{
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: WorkoutSession | null;
}> = ({ currentTab, onSelectTab, activeSession }) => {
  return (
    <aside
      className="hidden lg:flex flex-col w-60 shrink-0 border-r border-line sticky top-14 self-start h-[calc(100dvh-3.5rem)] overflow-y-auto py-5 px-4 select-none"
      aria-label="Primary"
    >
      <nav className="space-y-5" aria-label="Main">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-3 mb-1.5 text-label font-semibold tracking-wide text-[var(--text-muted)]">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((id) => {
                const item = NAV_BY_ID[id];
                const Icon = item.icon;
                const isActive = currentTab === id;
                const isWorkoutActive = id === 'workouts' && activeSession !== null;
                const subtitle = NAV_SUBTITLE[id];
                return (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => onSelectTab(id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'relative w-full flex items-center gap-3 min-h-10 px-3 rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        isActive
                          ? 'bg-surface-2 text-[var(--text-primary)] font-semibold'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-surface'
                      )}
                    >
                      {isActive && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-accent" aria-hidden />}
                      <Icon
                        className={cn('w-4 h-4 shrink-0', isActive ? 'text-volt-adaptive' : 'text-[var(--text-muted)]')}
                        aria-hidden
                      />
                      <span className="truncate">{item.label}</span>
                      {subtitle && <span className="truncate text-label font-normal text-[var(--text-muted)]">{subtitle}</span>}
                      {isPremiumTab(id) && <PremiumMark className="ml-auto" />}
                      {isWorkoutActive && (
                        <span className="ml-auto flex items-center gap-1 text-label font-semibold text-volt-adaptive">
                          <span className="w-1.5 h-1.5 rounded-full bg-accent" aria-hidden />
                          Live
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
};

export const MobileBottomNav: React.FC<{
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: WorkoutSession | null;
}> = ({ currentTab, onSelectTab, activeSession }) => {
  const [moreOpen, setMoreOpen] = useState(false);
  // Back closes the sheet instead of leaving the screen.
  useBackToClose(moreOpen, () => setMoreOpen(false));
  const moreIds = [...MOBILE_MORE, ...MOBILE_MORE_PROGRESS].map((t) => t.id);
  const primaryActive = MOBILE_PRIMARY.some((p) => p.id === currentTab || p.also.includes(currentTab));
  // More is highlighted only for the destinations that live in it, so exactly one item is ever active.
  const moreActive = !primaryActive && moreIds.includes(currentTab);

  const itemClass = (active: boolean) =>
    cn(
      'relative flex flex-col items-center justify-center gap-0.5 min-h-[56px] min-w-0 flex-1 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
      active ? 'text-volt-adaptive' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
    );

  const renderMoreItem = (item: { id: NavTab; label: string; desc: string }) => {
    const Icon = NAV_BY_ID[item.id].icon;
    const isActive = currentTab === item.id;
    const subtitle = NAV_SUBTITLE[item.id];
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => {
            setMoreOpen(false);
            onSelectTab(item.id);
          }}
          aria-current={isActive ? 'page' : undefined}
          className={cn(
            'w-full flex items-center justify-between gap-3 min-h-[60px] p-3 rounded-xl border text-left transition-colors',
            isActive ? 'bg-accent/10 border-accent/40' : 'bg-surface-2 border-line hover:border-line-strong'
          )}
        >
          <span className="flex items-center gap-3 min-w-0">
            <span
              className={cn(
                'w-10 h-10 rounded-lg flex items-center justify-center shrink-0',
                isActive ? 'bg-accent text-accent-ink' : 'bg-surface text-[var(--text-secondary)] border border-line'
              )}
              aria-hidden
            >
              <Icon className="w-5 h-5" />
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-[var(--text-primary)]">
                {item.label}
                {subtitle && <span className="text-xs font-normal text-[var(--text-muted)]">{subtitle}</span>}
                {isPremiumTab(item.id) && <PremiumMark />}
              </span>
              <span className="block text-xs text-[var(--text-secondary)]">{item.desc}</span>
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden />
        </button>
      </li>
    );
  };

  return (
    <>
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--header-bg)] backdrop-blur-xl border-t border-line px-2 pt-1.5 safe-area-pb"
        aria-label="Primary"
      >
        <div className="flex items-stretch justify-between max-w-md mx-auto gap-0.5">
          {MOBILE_PRIMARY.map(({ id, label, icon: Icon, also }) => {
            const isActive = currentTab === id || also.includes(currentTab);
            const isWorkout = id === 'workouts' && activeSession !== null;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={itemClass(isActive)}
              >
                <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.9} aria-hidden />
                <span className="text-label font-medium leading-none truncate max-w-full px-0.5">{label}</span>
                {isWorkout && (
                  <span
                    className="absolute top-2 right-[calc(50%-18px)] w-2 h-2 rounded-full bg-accent ring-2 ring-[var(--bg-canvas)]"
                    aria-label="Workout in progress"
                  />
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-current={moreActive ? 'page' : undefined}
            className={itemClass(moreActive)}
          >
            <Menu className="w-5 h-5" strokeWidth={moreActive ? 2.4 : 1.9} aria-hidden />
            <span className="text-label font-medium leading-none">More</span>
          </button>
        </div>
      </nav>

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="More" description="Coach, Workout Mirror and the rest of Iron Log AI" size="sm">
        <ul className="space-y-2">{MOBILE_MORE.map(renderMoreItem)}</ul>
        <p className="mt-4 mb-2 text-label font-semibold tracking-wide text-[var(--text-muted)]">Progress details</p>
        <ul className="space-y-2">{MOBILE_MORE_PROGRESS.map(renderMoreItem)}</ul>
      </Modal>
    </>
  );
};
