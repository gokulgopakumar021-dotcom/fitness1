import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertCircle, ChevronRight, RefreshCw, Sparkles } from 'lucide-react';
import { UserProfile, WorkoutPlan, WorkoutSession } from '../../types';
import { calculateReadiness } from '../../utils/readiness';
import { localTips, parseAiTips, selectRecentSessions } from '../../utils/dashboardRecovery';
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
  isDemoMode?: boolean;
}

const TipList: React.FC<{ title: string; tips: string[] }> = ({ title, tips }) => (
  <div className="p-4 bg-canvas/80 border border-line rounded-2xl space-y-2">
    <div className="flex items-center gap-2 text-zinc-400 text-xs font-mono font-bold">
      <Activity className="w-3.5 h-3.5 text-accent" />
      <span>{title}</span>
    </div>
    <ul className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
      {tips.map((tip) => (
        <li key={tip} className="p-3 bg-surface-2/60 border border-line rounded-xl text-label text-zinc-300 leading-relaxed">
          {tip}
        </li>
      ))}
    </ul>
  </div>
);

export const AiRecoveryInsightsPanel: React.FC<AiRecoveryInsightsPanelProps> = ({
  profile,
  recentSessions,
  activePlan,
  onNavigate,
  isDemoMode = false
}) => {
  const [aiTips, setAiTips] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const { guard } = usePremiumGate();
  const requestId = useRef(0);

  // R1 is the only source of status and explanation. AI output is held separately and never merged into it.
  const readiness = calculateReadiness(recentSessions);
  const aiSessions = useMemo(() => selectRecentSessions(recentSessions), [recentSessions]);

  // New data or a mode switch drops earlier AI output, including a reply still in flight.
  useEffect(() => {
    requestId.current += 1;
    setAiTips([]);
    setAiError(null);
    setIsLoading(false);
  }, [recentSessions, isDemoMode]);

  const runAi = async () => {
    const id = ++requestId.current;
    setIsLoading(true);
    setAiError(null);
    setAiTips([]);
    try {
      const response = await apiFetch('/api/ai-recovery-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessions: aiSessions, profile, activePlan })
      });
      const tips = parseAiTips(await response.json());
      if (id !== requestId.current) return;
      setAiTips(tips);
      if (!tips.length) setAiError('No AI suggestions are available right now. Your training estimate is unchanged.');
    } catch (err) {
      logClientWarn('ai recovery insights failed, using local model', err);
      if (id === requestId.current) setAiError('AI suggestions are unavailable. Your training estimate is unchanged.');
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  };

  const headline = isDemoMode
    ? 'Demo data — not a readiness assessment'
    : `${readiness.label}${readiness.provisional ? ' (provisional)' : ''}`;

  return (
    <div className="reshape-card p-6 lg:p-7 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <h2 className="text-base sm:text-lg font-nrc font-bold text-white tracking-tight flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-accent" />
          Muscle Recovery &amp; Rest Insights
        </h2>
        {!isDemoMode && (
          <button
            onClick={guard(runAi, 'recovery-insights')}
            disabled={isLoading}
            className="touch-press px-5 py-2.5 bg-canvas hover:bg-surface-2 text-accent border border-accent/40 font-mono font-bold text-xs rounded-xl flex items-center justify-center gap-2 disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'Analyzing Recovery...' : 'Run AI Recovery Analysis'}</span>
            <PremiumMark />
          </button>
        )}
      </div>

      <p className="text-xs text-zinc-400">Training estimate from your logs, analyzing {recentSessions.length} logged sessions.</p>

      <AiNotice kind="recovery" />

      <div className="p-4 bg-canvas/80 border border-line rounded-2xl space-y-2">
        <h3 className="text-sm font-bold text-white">{headline}</h3>
        <p className="text-xs text-zinc-300 leading-relaxed">
          {isDemoMode ? 'These are sample sessions. Switch off demo mode to see an estimate from your own logs.' : readiness.explanation}
        </p>
        {!isDemoMode && readiness.signals.map((s) => (
          <p key={s.id} className="text-xs text-amber-300">{s.detail}</p>
        ))}
        {!isDemoMode && (
          <p className="text-label text-zinc-400 border-t border-line pt-2">
            {readiness.limitations.join(' ')} This is an estimate from your logs, not a measurement of recovery.
          </p>
        )}
      </div>

      {!isDemoMode && <TipList title="Suggestions" tips={localTips(readiness)} />}
      {aiError && (
        <div className="p-3 border border-amber-500/30 rounded-2xl flex items-center gap-2 text-xs text-amber-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{aiError}</span>
        </div>
      )}
      {!isDemoMode && aiTips.length > 0 && <TipList title="AI suggestions (optional, not measurements)" tips={aiTips} />}

      <button onClick={() => onNavigate('workouts')} className="touch-press text-xs font-mono text-accent flex items-center gap-1">
        Go to workouts <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
