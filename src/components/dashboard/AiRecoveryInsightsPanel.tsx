import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  BatteryCharging,
  BatteryFull,
  BatteryMedium,
  BatteryLow,
  ShieldCheck,
  AlertCircle,
  Calendar,
  Flame,
  Dumbbell,
  RefreshCw,
  CheckCircle2,
  BedDouble,
  ChevronRight,
  Info,
  HeartPulse,
  TrendingUp,
  Activity,
  Layers,
  Clock
} from 'lucide-react';
import {
  MuscleGroupRecovery,
  SystemicRecoveryData,
  UserProfile,
  WorkoutPlan,
  WorkoutSession
} from '../../types';
import { calculateLocalRecoveryInsights } from '../../utils/recoveryAnalytics';
import { formatDayKey } from '../../utils/localDate';
import { NavTab } from '../layout/Navbar';
import { apiFetch } from '../../lib/apiFetch';
import { logClientWarn } from '../../lib/clientLog';
import { AiNotice } from '../legal/AiNotice';
import { PremiumMark } from '../billing/PremiumLock';
import { usePremiumGate } from '../../context/EntitlementContext';

interface AiRecoveryInsightsPanelProps {
  profile: UserProfile;
  recentSessions: WorkoutSession[];
  activePlan: WorkoutPlan | null;
  onNavigate: (tab: NavTab) => void;
}

export const AiRecoveryInsightsPanel: React.FC<AiRecoveryInsightsPanelProps> = ({
  profile,
  recentSessions,
  activePlan,
  onNavigate
}) => {
  const [recoveryData, setRecoveryData] = useState<SystemicRecoveryData | null>(null);
  const [isLoadingAi, setIsLoadingAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [isAiGenerated, setIsAiGenerated] = useState<boolean>(false);
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'fatigued' | 'fresh'>('all');

  // Compute baseline local recovery analytics immediately
  useEffect(() => {
    const initial = calculateLocalRecoveryInsights(recentSessions, profile, activePlan);
    setRecoveryData(initial);
  }, [recentSessions, profile, activePlan]);

  const { guard } = usePremiumGate();

  const handleRunAiAnalysis = async () => {
    setIsLoadingAi(true);
    setAiError(null);

    try {
      const response = await apiFetch('/api/ai-recovery-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessions: recentSessions,
          profile,
          activePlan
        })
      });

      const data = await response.json();

      if (data.success && data.recovery) {
        const aiRecovery = data.recovery;
        setRecoveryData((prev) => ({
          systemicFatigueScore: aiRecovery.systemicFatigueScore ?? prev?.systemicFatigueScore ?? 35,
          systemicFatigueLevel: aiRecovery.systemicFatigueLevel ?? prev?.systemicFatigueLevel ?? 'Optimal',
          overallReadiness: aiRecovery.overallReadiness ?? prev?.overallReadiness ?? 82,
          headline: aiRecovery.headline || prev?.headline || 'Recovery status synchronized',
          muscleRecovery: (aiRecovery.muscleRecovery && aiRecovery.muscleRecovery.length > 0)
            ? aiRecovery.muscleRecovery
            : prev?.muscleRecovery || [],
          optimalRestDays: {
            recommendedRestDays: aiRecovery.optimalRestDays?.recommendedRestDays || prev?.optimalRestDays.recommendedRestDays || ['Sunday'],
            isRestRecommendedToday: aiRecovery.optimalRestDays?.isRestRecommendedToday ?? prev?.optimalRestDays.isRestRecommendedToday ?? false,
            todayAdvice: aiRecovery.optimalRestDays?.todayAdvice || prev?.optimalRestDays.todayAdvice || 'Ready to train.',
            rationale: aiRecovery.optimalRestDays?.rationale || prev?.optimalRestDays.rationale || ''
          },
          suggestedNextWorkout: aiRecovery.suggestedNextWorkout || prev?.suggestedNextWorkout,
          recoveryTips: aiRecovery.recoveryTips || prev?.recoveryTips || [],
          lastCalculated: new Date().toISOString()
        }));
        setIsAiGenerated(true);
      } else {
        setAiError(data.error || 'Could not fetch AI recovery insights. Using biomechanical heuristic.');
      }
    } catch (err: any) {
      logClientWarn('ai recovery insights failed, using local model', err);
      setAiError('Gemini API is unavailable. Displaying local sports-science recovery calculation.');
    } finally {
      setIsLoadingAi(false);
    }
  };

  if (!recoveryData) return null;

  const {
    systemicFatigueScore,
    systemicFatigueLevel,
    overallReadiness,
    headline,
    muscleRecovery,
    optimalRestDays,
    suggestedNextWorkout,
    recoveryTips
  } = recoveryData;

  const isRestDayToday = optimalRestDays.isRestRecommendedToday;

  // Filter muscle groups
  const filteredMuscles = muscleRecovery.filter((m) => {
    if (filterMode === 'fatigued') return m.status !== 'fresh';
    if (filterMode === 'fresh') return m.status === 'fresh';
    return true;
  });

  const getStatusColor = (status: MuscleGroupRecovery['status']) => {
    switch (status) {
      case 'fresh':
        return 'text-accent bg-accent/10 border-accent/30';
      case 'recovering':
        return 'text-sky-400 bg-sky-400/10 border-sky-400/30';
      case 'fatigued':
        return 'text-danger bg-danger/10 border-danger/30';
    }
  };

  const getProgressBarColor = (status: MuscleGroupRecovery['status']) => {
    switch (status) {
      case 'fresh':
        return 'bg-accent';
      case 'recovering':
        return 'bg-sky-400';
      case 'fatigued':
        return 'bg-danger';
    }
  };

  const getBatteryIcon = (percentage: number) => {
    if (percentage >= 80) return <BatteryFull className="w-4 h-4 text-accent" />;
    if (percentage >= 50) return <BatteryMedium className="w-4 h-4 text-sky-400" />;
    return <BatteryLow className="w-4 h-4 text-danger" />;
  };

  return (
    <div className="reshape-card p-6 lg:p-7 space-y-6">
      {/* HEADER SECTION */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-accent/10 border border-accent/25 flex items-center justify-center text-accent">
              <Sparkles className="w-4 h-4" />
            </div>
            <h2 className="text-base sm:text-lg font-nrc font-bold text-white tracking-tight flex items-center gap-2">
              <span>Muscle Recovery &amp; Rest Insights</span>
              {isAiGenerated && (
                <span className="text-label font-mono px-2 py-0.5 rounded-lg bg-accent/15 border border-accent/30 text-accent font-bold tracking-wide not-">
                  Gemini Active
                </span>
              )}
            </h2>
          </div>
          <p className="text-xs text-zinc-400 font-sans">
            Biomechanical recovery tracking analyzing {recentSessions.length} logged sessions to detect muscle fatigue patterns and schedule optimal rest.
          </p>
        </div>

        <button
          onClick={guard(handleRunAiAnalysis, 'recovery-insights')}
          disabled={isLoadingAi}
          className="touch-press px-5 py-2.5 bg-canvas hover:bg-surface-2 text-accent border border-accent/40 font-mono font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAi ? 'animate-spin' : ''}`} />
          <span>{isLoadingAi ? 'Analyzing Recovery...' : 'Run AI Recovery Analysis'}</span>
          <PremiumMark />
        </button>
      </div>

      <AiNotice kind="recovery" />

      {aiError && (
        <div className="p-3 bg-canvas/90 border border-amber-500/30 rounded-2xl flex items-center gap-2 text-xs text-amber-300">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{aiError}</span>
        </div>
      )}

      {/* TOP STATS: READINESS GAUGE & REST DAY RECOMMENDATION */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Systemic Readiness & Fatigue Gauge */}
        <div className="p-4 bg-canvas/80 border border-line rounded-2xl space-y-3">
          <div className="flex items-center justify-between text-zinc-400 text-xs font-mono font-semibold">
            <span className="flex items-center gap-1.5">
              <HeartPulse className="w-4 h-4 text-accent" />
              OVERALL READINESS
            </span>
            <span className={`px-2 py-0.5 rounded text-label font-bold font-mono ${
              overallReadiness >= 80
                ? 'text-accent bg-accent/10'
                : overallReadiness >= 55
                ? 'text-sky-400 bg-sky-400/10'
                : 'text-danger bg-danger/10'
            }`}>
              {overallReadiness}%
            </span>
          </div>

          <div className="w-full bg-surface-2 h-2.5 rounded-full overflow-hidden border border-line">
            <div
              className={`h-full rounded-full transition-all duration-700 ${
                overallReadiness >= 80 ? 'bg-accent' : overallReadiness >= 55 ? 'bg-sky-400' : 'bg-danger'
              }`}
              style={{ width: `${overallReadiness}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-label text-zinc-400 font-mono">
            <span>CNS Fatigue: <strong className="text-zinc-200">{systemicFatigueLevel} ({systemicFatigueScore}/100)</strong></span>
            <span>Trend: <strong className="text-accent">Optimal</strong></span>
          </div>
        </div>

        {/* REST DAY ADVICE CARD */}
        <div className={`p-4 rounded-2xl border space-y-2 md:col-span-2 ${
          isRestDayToday
            ? 'bg-amber-950/20 border-amber-500/40 text-amber-200'
            : 'bg-canvas/80 border-line text-zinc-200'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {isRestDayToday ? (
                <BedDouble className="w-4 h-4 text-amber-400 animate-pulse" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-accent" />
              )}
              <span className="text-xs font-mono font-bold tracking-wide text-zinc-300">
                Optimal Rest Day Strategy
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-label font-mono text-zinc-400">Target Rest Days:</span>
              <div className="flex items-center gap-1 font-mono text-xs">
                {optimalRestDays.recommendedRestDays.map((day) => (
                  <span
                    key={day}
                    className="px-2 py-0.5 rounded bg-surface-2 border border-line text-zinc-200 text-label font-bold"
                  >
                    {day}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <p className="text-xs leading-relaxed font-sans text-zinc-300">
            {optimalRestDays.todayAdvice}
          </p>

          <p className="text-label text-zinc-400 leading-normal border-t border-line pt-2 font-mono">
            {optimalRestDays.rationale}
          </p>
        </div>
      </div>

      {/* SUGGESTED NEXT WORKOUT ACCORDING TO RECOVERY */}
      {suggestedNextWorkout && (
        <div className="p-4 bg-canvas/90 border border-accent/30 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Dumbbell className="w-3.5 h-3.5 text-accent" />
              <span className="text-label font-mono text-accent font-bold tracking-wide">
                Recommended Next Routine
              </span>
            </div>
            <div className="text-sm font-bold text-white">
              {suggestedNextWorkout.splitDay}
            </div>
            <p className="text-label text-zinc-400">
              {suggestedNextWorkout.reasoning}
            </p>
          </div>

          <button
            onClick={() => onNavigate('workouts')}
            className="touch-press px-4 py-2 bg-surface-2 hover:bg-surface-3 text-accent font-bold rounded-xl border border-line transition-colors flex items-center gap-1.5 self-start sm:self-auto shrink-0 text-xs font-mono"
          >
            <span>Log This Session</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MUSCLE GROUP RECOVERY CARDS */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-zinc-400" />
            <h3 className="text-xs font-mono font-bold tracking-wide text-zinc-300">
              Muscle Group Recovery Status ({filteredMuscles.length} Groups)
            </h3>
          </div>

          {/* Filter Controls */}
          <div className="flex items-center gap-1 p-0.5 bg-canvas border border-line rounded-xl text-xs font-mono">
            <button
              onClick={() => setFilterMode('all')}
              className={`px-2.5 py-1 rounded-lg transition-colors ${
                filterMode === 'all' ? 'bg-surface-3 text-white font-bold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              All ({muscleRecovery.length})
            </button>
            <button
              onClick={() => setFilterMode('fatigued')}
              className={`px-2.5 py-1 rounded-lg transition-colors ${
                filterMode === 'fatigued' ? 'bg-surface-3 text-amber-300 font-bold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Fatigued ({muscleRecovery.filter((m) => m.status !== 'fresh').length})
            </button>
            <button
              onClick={() => setFilterMode('fresh')}
              className={`px-2.5 py-1 rounded-lg transition-colors ${
                filterMode === 'fresh' ? 'bg-surface-3 text-accent font-bold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Fresh ({muscleRecovery.filter((m) => m.status === 'fresh').length})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredMuscles.map((muscle) => {
            const isSelected = selectedMuscle === muscle.muscleGroup;
            return (
              <div
                key={muscle.muscleGroup}
                onClick={() => setSelectedMuscle(isSelected ? null : muscle.muscleGroup)}
                className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-canvas border-accent/60 shadow-lg'
                    : 'bg-canvas/70 border-line hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    {getBatteryIcon(muscle.recoveryPercentage)}
                    <span className="font-bold text-white text-xs sm:text-sm">
                      {muscle.muscleGroup}
                    </span>
                  </div>

                  <span className={`px-2 py-0.5 rounded-lg text-label font-mono font-bold border ${getStatusColor(muscle.status)}`}>
                    {muscle.status} · {muscle.recoveryPercentage}%
                  </span>
                </div>

                {/* Progress bar */}
                <div className="w-full bg-surface-2 h-2 rounded-full overflow-hidden my-2 border border-line">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${getProgressBarColor(muscle.status)}`}
                    style={{ width: `${muscle.recoveryPercentage}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-label font-mono text-zinc-400 mt-1">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3 text-zinc-500" />
                    {muscle.hoursSinceLastTrained !== undefined
                      ? `${muscle.hoursSinceLastTrained}h ago`
                      : muscle.timingPrecision === 'date-only' && muscle.lastTrainedDate
                        ? `Trained ${formatDayKey(muscle.lastTrainedDate)} (time not recorded)`
                        : 'Not trained recently'}
                  </span>
                  <span>
                    {muscle.recoveryHoursRemaining > 0
                      ? `~${muscle.recoveryHoursRemaining}h to full`
                      : 'Fully Recovered'}
                  </span>
                </div>

                {/* Expanded details */}
                {isSelected && (
                  <div className="mt-3 pt-2.5 border-t border-line text-label space-y-1.5 animate-in fade-in duration-150">
                    <div className="text-zinc-400 flex items-center justify-between">
                      <span>7-Day Volume:</span>
                      <strong className="text-white font-mono">{muscle.totalSetsLast7Days} working sets</strong>
                    </div>
                    {muscle.exercisesTrained.length > 0 && (
                      <div className="text-zinc-400">
                        <span>Contributing Movements: </span>
                        <span className="text-zinc-200 font-medium">
                          {muscle.exercisesTrained.join(', ')}
                        </span>
                      </div>
                    )}
                    <div className="text-label text-zinc-400 ">
                      {muscle.status === 'fresh'
                        ? 'Muscle fibers fully regenerated. Ready for high-load overload stimulus.'
                        : muscle.status === 'recovering'
                        ? 'Hypertrophy remodeling in progress. Allow designated rest interval before heavy re-loading.'
                        : 'Significant microtrauma and fatigue. High DOMS likelihood; postpone direct loading.'}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* RECOVERY PROTOCOL TIPS */}
      <div className="p-4 bg-canvas/80 border border-line rounded-2xl space-y-2">
        <div className="flex items-center gap-2 text-zinc-400 text-xs font-mono font-bold ">
          <Activity className="w-3.5 h-3.5 text-accent" />
          <span>Evidence-Based Recovery Protocol</span>
        </div>
        <ul className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
          {recoveryTips.map((tip, idx) => (
            <li
              key={idx}
              className="p-3 bg-surface-2/60 border border-line rounded-xl text-label text-zinc-300 leading-relaxed flex items-start gap-2"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
              <span>{tip}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
