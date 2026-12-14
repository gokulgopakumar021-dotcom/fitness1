import React, { useState, useEffect, useRef, useCallback } from 'react';
import { PreferredUnit, UserProfile, WorkoutSession } from './types';
import { db } from './storage/db';
import {
  TopHeader,
  DesktopSidebar,
  MobileBottomNav,
  NavTab
} from './components/layout/Navbar';
import { HomeView } from './components/home/HomeView';
import { DashboardView } from './components/dashboard/DashboardView';
import { WorkoutSessionTracker } from './components/workouts/WorkoutSessionTracker';
import { ProgressSectionNav, isProgressTab } from './components/layout/ProgressSectionNav';
import { ProgressionView } from './components/progression/ProgressionView';
import { NutritionView } from './components/nutrition/NutritionView';
import { BodyMetricsView } from './components/body/BodyMetricsView';
import { PlansUploadView } from './components/plans/PlansUploadView';
import { ReportsView } from './components/reports/ReportsView';
import { ProgressTimelineView } from './components/timeline/ProgressTimelineView';
import { SettingsView } from './components/settings/SettingsView';
import { VideoLibraryView } from './components/video/VideoLibraryView';
import { WorkoutMirrorContainer } from './components/workoutMirror/WorkoutMirrorContainer';
import { AiTrainerView } from './components/trainer/AiTrainerView';
import { FloatingTrainerWidget } from './components/trainer/FloatingTrainerWidget';
import { BluetoothGadgetProvider } from './context/BluetoothGadgetContext';
import { BluetoothGadgetModal } from './components/bluetooth/BluetoothGadgetModal';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { EntitlementProvider, usePremiumAccess } from './context/EntitlementContext';
import { isPremiumTab, PREMIUM_TAB_FEATURE } from './lib/premiumFeatures';
import { useTabHistory, useBackToClose } from './hooks/useTabHistory';
import { PremiumPreviewSheet } from './components/billing/PremiumPreviewSheet';
import { AuthGate } from './components/auth/AuthGate';
import { SyncProvider, useSync } from './sync/SyncProvider';
import { LegacyDataClaim } from './components/settings/LegacyDataClaim';
import { shouldPromptLegacyClaim } from './storage/legacyData';
import { useReminders } from './hooks/useReminders';
import { BillingRefusalNotice } from './components/billing/BillingRefusalNotice';
import { BillingOnboardingGate } from './components/billing/BillingOnboardingGate';
import { FitnessOnboarding } from './components/onboarding/FitnessOnboarding';
import { evaluateFirstRun, OPEN_FIRST_RUN_EVENT } from './utils/firstRun';
import { OPEN_BILLING_EVENT, PREMIUM_PREVIEW_EVENT, requestOpenBilling, requestPremiumPreview } from './lib/billingGate';
import { PolicyUpdateNotice } from './components/legal/PolicyUpdateNotice';
import { AgeEligibilityProvider } from './context/AgeEligibilityContext';
import { AgeEligibilityGate } from './components/legal/AgeEligibilityGate';

/** The private application. Only ever mounted by AuthGate, after storage is scoped to the signed-in account. */
export function AppShell() {
  useReminders();
  // Premium locks: a premium tab (Coach, Workout Mirror, Exercises) is not opened while the account has no active trial or paid access;
  // a preview of the feature opens instead, and its "See plans" action goes to the existing billing screen. Display only: the server
  // still refuses every AI request without entitlement, and nothing here grants access.
  const { locked: premiumLocked } = usePremiumAccess();
  const premiumLockedRef = useRef(premiumLocked);
  premiumLockedRef.current = premiumLocked;
  const premiumFeatureOf = (tab: NavTab) => (PREMIUM_TAB_FEATURE as Record<string, string>)[tab];

  // The selected tab lives in the URL hash so Back / Forward (and Android Back) move between destinations. This shell only mounts after
  // sign-in, so authentication links are never touched. Back / Forward into a locked premium tab shows the preview instead.
  // Workout Mirror keeps its unsaved report in component state, so anything that would unmount it must wait for the person.
  const [mirrorUnsaved, setMirrorUnsaved] = useState(false);
  const mirrorUnsavedRef = useRef(false);
  const handleMirrorUnsavedChange = useCallback((unsaved: boolean) => {
    mirrorUnsavedRef.current = unsaved;
    setMirrorUnsaved(unsaved);
  }, []);
  const [currentTab, goTo, leaveGuard] = useTabHistory(
    'home',
    (tab) => {
      if (isPremiumTab(tab) && premiumLockedRef.current) {
        requestPremiumPreview(premiumFeatureOf(tab));
        return false;
      }
      return true;
    },
    () => mirrorUnsavedRef.current
  );
  const currentTabRef = useRef<NavTab>(currentTab);
  currentTabRef.current = currentTab;

  const navigate = (tab: NavTab) => {
    if (isPremiumTab(tab) && premiumLockedRef.current) {
      requestPremiumPreview(premiumFeatureOf(tab));
      return;
    }
    goTo(tab);
  };
  // Access ended while the person is on a premium tab: step back to Today (replacing the entry, so Back cannot return into it) and preview.
  // An unsaved Mirror report delays this: it runs once the report has been saved or discarded.
  useEffect(() => {
    if (premiumLocked && isPremiumTab(currentTab) && !mirrorUnsaved) {
      goTo('home', { replace: true });
      requestPremiumPreview(premiumFeatureOf(currentTab));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [premiumLocked, currentTab, mirrorUnsaved]);

  // Premium preview sheet (shared by every locked entry point).
  const [premiumPreview, setPremiumPreview] = useState<{ featureId?: string } | null>(null);
  useEffect(() => {
    const open = (e: Event) => setPremiumPreview({ featureId: (e as CustomEvent<{ featureId?: string }>).detail?.featureId });
    window.addEventListener(PREMIUM_PREVIEW_EVENT, open);
    return () => window.removeEventListener(PREMIUM_PREVIEW_EVENT, open);
  }, []);
  // Entitled again (or never locked): there is nothing to preview.
  useEffect(() => {
    if (!premiumLocked) setPremiumPreview(null);
  }, [premiumLocked]);
  const previewOpen = premiumPreview !== null && premiumLocked;
  useBackToClose(previewOpen, () => setPremiumPreview(null));
  const [profile, setProfile] = useState<UserProfile>(() => db.getProfile());
  const [activeSession, setActiveSession] = useState<WorkoutSession | null>(() =>
    db.getActiveSession()
  );
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => db.isDemoModeActive());

  // Cloud sync: when a cycle downloads changes made on another device, re-read local state and refresh the views.
  const sync = useSync();
  const syncDataVersion = sync.state?.dataVersion ?? 0;
  const [viewKey, setViewKey] = useState(0);
  // Latest download whose view refresh is waiting for an unsaved Mirror report to be saved or discarded.
  const deferredViewVersionRef = useRef<number | null>(null);
  // Never remount the workout screen underneath someone who is mid-workout on this device.
  const refreshViews = (version: number) => {
    const midWorkout = currentTabRef.current === 'workouts' && db.getActiveSession() !== null;
    if (!midWorkout) setViewKey(version);
  };
  useEffect(() => {
    if (syncDataVersion === 0) return;
    setProfile(db.getProfile());
    setActiveSession(db.getActiveSession());
    // Nor underneath an unsaved Mirror report, which only exists in memory. A newer version replaces an older waiting one.
    if (mirrorUnsavedRef.current) {
      deferredViewVersionRef.current = syncDataVersion;
      return;
    }
    deferredViewVersionRef.current = null;
    refreshViews(syncDataVersion);
  }, [syncDataVersion]);
  // The report has been saved or discarded: apply the waiting refresh, once.
  useEffect(() => {
    const version = deferredViewVersionRef.current;
    if (mirrorUnsaved || version === null) return;
    deferredViewVersionRef.current = null;
    refreshViews(version);
  }, [mirrorUnsaved]);

  // First-run setup: offered only to an account with no sign of prior use that has not answered or skipped it.
  // With cloud sync on, wait for the first sync cycle so an existing account on a new device is recognised from its synced data.
  const [firstRunOpen, setFirstRunOpen] = useState(false);
  const syncStatus = sync.state?.status;
  const syncSettled = !sync.enabled || !!sync.state?.lastSyncAt || syncStatus === 'offline' || syncStatus === 'error';
  useEffect(() => {
    if (!syncSettled) return;
    const status = evaluateFirstRun(); // idempotent; for an account in use it only adds the exemption marker
    if (status === 'needs') setFirstRunOpen(true);
    else if (status === 'exempt') {
      setFirstRunOpen(false);
      setProfile(db.getProfile());
    }
  }, [syncSettled, syncDataVersion]);
  useEffect(() => {
    const open = () => setFirstRunOpen(true);
    window.addEventListener(OPEN_FIRST_RUN_EVENT, open);
    return () => window.removeEventListener(OPEN_FIRST_RUN_EVENT, open);
  }, []);

  // Offer (never force) the one-time import of workouts saved before accounts existed.
  const [legacyPrompt, setLegacyPrompt] = useState<boolean>(() => shouldPromptLegacyClaim() !== null);

  // Listen for database changes & maintain sync
  useEffect(() => {
    setProfile(db.getProfile());
    setActiveSession(db.getActiveSession());
    setIsDemoMode(db.isDemoModeActive());
  }, []);

  const handleToggleUnit = () => {
    const nextUnit: PreferredUnit = profile.preferredUnit === 'kg' ? 'lbs' : 'kg';
    const updated: UserProfile = { ...profile, preferredUnit: nextUnit };
    db.saveProfile(updated);
    setProfile(updated);
  };

  const handleLoadDemoData = () => {
    db.loadDemoData();
    setIsDemoMode(true);
    setProfile(db.getProfile());
    setActiveSession(db.getActiveSession());
    // Trigger re-render
  };

  const handleClearDemoData = () => {
    db.clearDemoData();
    setIsDemoMode(false);
    setProfile(db.getProfile());
    setActiveSession(db.getActiveSession());
  };

  const [progressionPlanId, setProgressionPlanId] = useState<string | undefined>();

  // "View plans" (from the app-wide subscription prompt) opens Settings on the Billing category.
  const [openCategory, setOpenCategory] = useState<{ id: 'billing'; nonce: number } | undefined>();
  useEffect(() => {
    const open = () => {
      goTo('settings');
      setOpenCategory({ id: 'billing', nonce: Date.now() });
    };
    window.addEventListener(OPEN_BILLING_EVENT, open);
    return () => window.removeEventListener(OPEN_BILLING_EVENT, open);
  }, []);

  // Start each screen at the top when switching tabs
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [currentTab]);

  const handleResumeActiveSession = () => {
    goTo('workouts');
  };

  const handleNavigateToProgressionWithPlan = (planId: string) => {
    setProgressionPlanId(planId);
    goTo('progression');
  };

  return (
      <BluetoothGadgetProvider profile={profile}>
        <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col font-sans transition-colors duration-200">
          <a
            href="#main-content"
            onClick={(e) => {
              // Move focus without writing "#main-content" into the URL, which would add a history entry and break tab history.
              e.preventDefault();
              document.getElementById('main-content')?.focus();
            }}
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-accent focus:text-accent-ink focus:text-sm focus:font-semibold"
          >
            Skip to content
          </a>
          {/* One-time, non-blocking notice when the Terms / Privacy Policy have been updated for this account */}
          <PolicyUpdateNotice />
          {/* Top Application Header */}
        <TopHeader
          currentTab={currentTab}
          onSelectTab={navigate}
          activeSession={activeSession}
          onResumeActiveSession={handleResumeActiveSession}
          profile={profile}
          isDemoMode={isDemoMode}
          onClearDemoData={handleClearDemoData}
          onToggleUnit={handleToggleUnit}
        />

        <div className="flex flex-1 max-w-7xl w-full mx-auto">
          {/* Desktop Left Sidebar */}
          <DesktopSidebar
            currentTab={currentTab}
            onSelectTab={navigate}
            activeSession={activeSession}
          />

          {/* Main View Area */}
          <main
            id="main-content"
            tabIndex={-1}
            className="flex-1 px-4 sm:px-6 lg:px-8 pt-5 lg:pt-7 min-w-0 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-12 overflow-x-clip outline-none"
          >
            <React.Fragment key={viewKey}>
            {isProgressTab(currentTab) && (
              <ProgressSectionNav
                currentTab={currentTab}
                onNavigate={navigate}
                isDemoMode={isDemoMode}
                onClearDemoData={handleClearDemoData}
              />
            )}
            {currentTab === 'home' && (
              <HomeView
                profile={profile}
                activeSession={activeSession}
                onNavigate={navigate}
                onResumeActiveSession={handleResumeActiveSession}
                isDemoMode={isDemoMode}
                onLoadDemoData={handleLoadDemoData}
                onClearDemoData={handleClearDemoData}
              />
            )}

            {currentTab === 'dashboard' && (
              <DashboardView
                profile={profile}
                activeSession={activeSession}
                onNavigate={navigate}
                onResumeActiveSession={handleResumeActiveSession}
                isDemoMode={isDemoMode}
                onLoadDemoData={handleLoadDemoData}
              />
            )}

            {currentTab === 'workouts' && (
              <WorkoutSessionTracker
                profile={profile}
                activeSession={activeSession}
                onSessionUpdated={setActiveSession}
                onNavigateToPlans={() => goTo('plans')}
                onNavigateToMirror={() => navigate('mirror')}
                isDemoMode={isDemoMode}
              />
            )}

            {currentTab === 'mirror' && (
              <WorkoutMirrorContainer
                onUnsavedChange={handleMirrorUnsavedChange}
                navigationRequest={
                  leaveGuard.pending ? { onStay: leaveGuard.cancel, onDiscard: leaveGuard.confirm } : undefined
                }
                onSetLoggedToWorkout={(exerciseName, reps) => {
                  // Integrated set logged
                }}
              />
            )}

            {currentTab === 'trainer' && (
              <AiTrainerView
                profile={profile}
                activeSession={activeSession}
                onNavigate={navigate}
                onProfileUpdated={setProfile}
              />
            )}

            {currentTab === 'videos' && <VideoLibraryView profile={profile} />}

            {currentTab === 'progression' && (
              <ProgressionView
                profile={profile}
                initialPlanId={progressionPlanId}
                isDemoMode={isDemoMode}
              />
            )}

            {currentTab === 'nutrition' && (
              <NutritionView profile={profile} onProfileUpdated={setProfile} />
            )}

            {currentTab === 'body' && (
              <BodyMetricsView
                profile={profile}
                onProfileUpdated={setProfile}
              />
            )}

            {currentTab === 'plans' && (
              <PlansUploadView
                profile={profile}
                onPlanActivated={() => {
                  // Refresh active session or prompt
                }}
                onNavigateToProgression={handleNavigateToProgressionWithPlan}
                onStartWorkout={(session) => {
                  setActiveSession(session);
                  goTo('workouts');
                }}
              />
            )}

            {currentTab === 'reports' && (
              <ReportsView profile={profile} isDemoMode={isDemoMode} />
            )}

            {currentTab === 'timeline' && (
              <ProgressTimelineView
                profile={profile}
                isDemoMode={isDemoMode}
                onProfileUpdated={setProfile}
              />
            )}

            {currentTab === 'settings' && (
              <SettingsView
                profile={profile}
                onProfileUpdated={setProfile}
                isDemoMode={isDemoMode}
                onLoadDemoData={handleLoadDemoData}
                onClearDemoData={handleClearDemoData}
                openCategory={openCategory}
              />
            )}
            </React.Fragment>
          </main>
        </div>

        <LegacyDataClaim
          open={legacyPrompt}
          onClose={() => setLegacyPrompt(false)}
          onClaimed={() => {
            setProfile(db.getProfile());
            setActiveSession(db.getActiveSession());
            setViewKey((k) => k + 1);
          }}
        />

        {/* Mobile Fixed Bottom Navigation */}
        <MobileBottomNav
          currentTab={currentTab}
          onSelectTab={navigate}
          activeSession={activeSession}
        />

        {/* Floating Quick AI Coach Widget */}
        <FloatingTrainerWidget
          currentTab={currentTab}
          onNavigate={navigate}
          activeSession={activeSession}
          profile={profile}
        />

        <PremiumPreviewSheet
          open={previewOpen}
          featureId={premiumPreview?.featureId}
          onClose={() => setPremiumPreview(null)}
          onSeePlans={() => {
            setPremiumPreview(null);
            requestOpenBilling();
          }}
        />

        {firstRunOpen && (
          <FitnessOnboarding
            onConfirmed={(p) => {
              setProfile(p);
              setFirstRunOpen(false);
            }}
            onSkipped={(p) => {
              setProfile(p);
              setFirstRunOpen(false);
            }}
            onSetTargets={() => goTo('nutrition')}
          />
        )}

        <BillingRefusalNotice onOpenBilling={() => window.dispatchEvent(new Event(OPEN_BILLING_EVENT))} />

        {/* Global Bluetooth Fitness Gadgets Hub Modal */}
        <BluetoothGadgetModal />
      </div>
    </BluetoothGadgetProvider>
  );
}

/** One shared read of the billing entitlement for every screen, scoped to the signed-in account. */
function EntitlementScope({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return <EntitlementProvider userId={user?.id ?? null}>{children}</EntitlementProvider>;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AuthGate>
          {/* 18+ eligibility comes from the database and blocks the private app (and its cloud sync / billing screens) until confirmed. */}
          <AgeEligibilityProvider>
            <AgeEligibilityGate>
              <SyncProvider>
                <BillingOnboardingGate>
                  <EntitlementScope>
                    <AppShell />
                  </EntitlementScope>
                </BillingOnboardingGate>
              </SyncProvider>
            </AgeEligibilityGate>
          </AgeEligibilityProvider>
        </AuthGate>
      </AuthProvider>
    </ThemeProvider>
  );
}
