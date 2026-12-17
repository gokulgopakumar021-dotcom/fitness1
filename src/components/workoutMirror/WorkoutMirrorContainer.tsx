import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import {
  ExerciseDefinition,
  MirrorSetData,
  WorkoutMirrorExerciseId,
  WorkoutMirrorSession,
} from '../../types/workoutMirror';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import { CameraController } from '../../services/camera';
import { mirrorPoseService } from '../../services/workoutMirror/mirrorPoseService';
import { saveMirrorSessionChecked } from '../../services/workoutMirror/mirrorStorage';
import {
  isHoldExercise,
  MirrorSetRejectedError,
  resolveSetFinalReps,
  ZERO_REP_SET_REJECTED_MESSAGE,
} from '../../services/workoutMirror/repCount';
import { getStorageScope } from '../../storage/storageScope';
import { ExerciseSelector } from './ExerciseSelector';
import { PreWorkoutCalibration } from './PreWorkoutCalibration';
import { LiveMirrorView } from './LiveMirrorView';
import { PostWorkoutMirrorReport } from './PostWorkoutMirrorReport';
import { MirrorHistoryList } from './MirrorHistoryList';
import { MirrorHistoryDetail } from './MirrorHistoryDetail';
import type { MirrorHistoryItem } from '../../services/workoutMirror/mirrorHistory';
import { AiNotice } from '../legal/AiNotice';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

type MirrorStage = 'select' | 'calibrate' | 'setup' | 'live' | 'report' | 'history' | 'historyDetail';

/** Which exit the user asked for while completed sets are still unsaved. */
type LeaveRequest = 'report' | 'live' | 'calibrate';

const SAVE_FAILED_MESSAGE =
  'The report could not be stored on this device (storage may be full or unavailable). Nothing was lost: your sets are still here. Select “Save form report” to try again.';

interface WorkoutMirrorContainerProps {
  initialExerciseId?: WorkoutMirrorExerciseId;
  onSetLoggedToWorkout?: (exerciseName: string, reps: number) => void;
  onExit?: () => void;
  /** Told whether completed, unsaved sets exist, so the app can hold navigation that would unmount this screen. */
  onUnsavedChange?: (unsaved: boolean) => void;
  /** Set while the app is holding a navigation: this screen asks the person what to do. */
  navigationRequest?: { onStay: () => void; onDiscard: () => void };
}

export const WorkoutMirrorContainer: React.FC<WorkoutMirrorContainerProps> = ({
  initialExerciseId,
  onSetLoggedToWorkout,
  onExit,
  onUnsavedChange,
  navigationRequest,
}) => {
  const cameraControllerRef = useRef<CameraController>(new CameraController());
  const cameraController = cameraControllerRef.current;

  const [stage, setStage] = useState<MirrorStage>(() =>
    initialExerciseId && EXERCISE_CATALOG[initialExerciseId] ? 'calibrate' : 'select'
  );

  const [selectedExercise, setSelectedExercise] = useState<ExerciseDefinition | null>(() =>
    initialExerciseId && EXERCISE_CATALOG[initialExerciseId]
      ? EXERCISE_CATALOG[initialExerciseId]
      : null
  );

  // The saved session shown in the read-only detail view. Display state only: never written anywhere.
  const [historyItem, setHistoryItem] = useState<MirrorHistoryItem | null>(null);

  const [currentSetNumber, setCurrentSetNumber] = useState(1);
  const [completedSets, setCompletedSets] = useState<MirrorSetData[]>([]);
  // Synchronous guard for this container's own set collection: one completed set per live set, however many times
  // the completion callback runs before React re-renders. Released whenever a new live set begins.
  const setSubmitLockedRef = useRef(false);

  // Save protection. One report gets one stable record id, so a repeated or retried save replaces the same record
  // instead of adding another. The in-flight guard stops re-entrant calls; it is released after a failure so the
  // user can retry. The saved flag stays set until a new report begins, so a late repeat action cannot save again.
  const reportIdRef = useRef<string | null>(null);
  const saveInFlightRef = useRef(false);
  const reportSavedRef = useRef(false);
  // A confirmed save or discard leaves exactly once, however many times the confirming control is activated.
  const leavingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leaveRequest, setLeaveRequest] = useState<LeaveRequest | null>(null);

  const hasUnsavedSets = completedSets.length > 0;

  // Layout effect so the app's guard is current before the person can interact with what was just rendered.
  useLayoutEffect(() => {
    onUnsavedChange?.(hasUnsavedSets);
  }, [hasUnsavedSets, onUnsavedChange]);
  useLayoutEffect(() => () => onUnsavedChange?.(false), [onUnsavedChange]);

  // Browser-level guard for reload or tab close while completed sets are unsaved (same convention as Settings).
  useEffect(() => {
    if (!hasUnsavedSets) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedSets]);

  const resetReportState = () => {
    setCompletedSets([]);
    setCurrentSetNumber(1);
    setSaveError(null);
    setLeaveRequest(null);
    setSubmitLockedRef.current = false;
  };
  const startNewReport = () => {
    reportIdRef.current = null;
    reportSavedRef.current = false;
    saveInFlightRef.current = false;
    leavingRef.current = false;
  };

  // Guarantee that camera stream and pose model are released on unmount
  useEffect(() => {
    return () => {
      cameraController.stop();
      mirrorPoseService.dispose();
    };
  }, [cameraController]);

  // Handler: Exercise chosen
  const handleSelectExercise = (exercise: ExerciseDefinition) => {
    setSelectedExercise(exercise);
    resetReportState();
    startNewReport();
    setStage('calibrate');
  };

  // Handler: Ready to start from setup guide
  const handleReadyToStart = (facing: 'user' | 'environment') => {
    setSubmitLockedRef.current = false; // a new live set begins
    setStage('live');
  };

  // Handler: Set finished in live view
  const handleSetCompleted = (setData: MirrorSetData) => {
    if (setSubmitLockedRef.current) return; // duplicate callback for a set that is already being collected
    // Defensive validation at the container boundary (the live view already blocks this). A repetition set whose
    // resolved final count is zero is refused before anything happens: it is not appended, the workout callback is
    // not invoked and the submit guard is never taken, so the next valid set is not blocked. Static holds (Plank)
    // are timed, not counted, so the repetition rule never applies to them. Throwing uses the existing failure path.
    if (selectedExercise && !isHoldExercise(selectedExercise.id) && resolveSetFinalReps(setData, selectedExercise.id) === 0) {
      throw new MirrorSetRejectedError(ZERO_REP_SET_REJECTED_MESSAGE);
    }
    setSubmitLockedRef.current = true;
    // First set of a new report: forget any previous report's save state.
    if (completedSets.length === 0) startNewReport();
    try {
      // The reps passed on are the single final count (zero included). A static hold is time, not reps, so it is not
      // passed as a rep count. Real tracker logging is a later phase; this callback is unchanged.
      if (onSetLoggedToWorkout && selectedExercise && !isHoldExercise(selectedExercise.id)) {
        onSetLoggedToWorkout(selectedExercise.name, resolveSetFinalReps(setData, selectedExercise.id));
      }
      setCompletedSets((prev) => [...prev, setData]);
      setStage('report');
    } catch (error) {
      setSubmitLockedRef.current = false; // nothing was collected: let the user try again
      throw error;
    }
  };

  // Handler: Log another set
  const handleLogAnotherSet = () => {
    setSubmitLockedRef.current = false;
    setSaveError(null);
    setCurrentSetNumber((prev) => prev + 1);
    setStage('calibrate');
  };

  // Leave the Mirror flow with nothing kept (only reached after an explicit choice, or when nothing was completed).
  const leaveAndClear = () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    cameraController.stop();
    resetReportState();
    if (onExit) onExit();
    else setStage('select');
  };

  // Back to the unsaved report after dropping only the set that was in progress. Completed sets are untouched and
  // nothing is recorded for the abandoned attempt. The set number is wound back so numbering has no gap.
  const returnToReport = () => {
    cameraController.stop();
    setLeaveRequest(null);
    setSubmitLockedRef.current = false;
    // Absolute, not "previous minus one", so a repeated click cannot wind the number back twice.
    setCurrentSetNumber(Math.max(1, completedSets.length));
    setStage('report');
  };

  // The person chose to abandon the report in order to navigate. Discard first, then let the held navigation finish.
  const discardAndNavigate = () => {
    if (leavingRef.current || !navigationRequest) return;
    leavingRef.current = true;
    cameraController.stop();
    resetReportState();
    setStage('select');
    navigationRequest.onDiscard();
  };

  // Handler: Discard the whole report (button on the report). Completed sets exist here, so ask first.
  const handleDiscard = () => {
    if (completedSets.length > 0) {
      setLeaveRequest('report');
      return;
    }
    leaveAndClear();
  };

  // Handler: Discard on the live view. Only the current set is in progress; earlier completed sets must survive it.
  const handleCancelLive = () => {
    if (completedSets.length > 0) {
      setLeaveRequest('live');
      return;
    }
    cameraController.stop();
    setStage('select');
  };

  // Handler: Back to Exercises on the camera setup screen of a further set.
  const handleCancelCalibration = () => {
    if (completedSets.length > 0) {
      setLeaveRequest('calibrate');
      return;
    }
    cameraController.stop();
    setStage('select');
  };

  // Handler: Save and finish. Success means the storage layer confirmed the record is really there.
  const handleSaveAndExit = () => {
    if (saveInFlightRef.current || reportSavedRef.current) return; // repeated or re-entrant action for this report
    if (!selectedExercise || completedSets.length === 0) {
      leaveAndClear();
      return;
    }
    saveInFlightRef.current = true;
    setSaveError(null);
    let persisted = false;
    try {
      const totalActiveTime = completedSets.reduce((sum, s) => sum + s.activeDurationSec, 0);
      const totalScore = completedSets.reduce((sum, s) => sum + s.averageFormScore, 0);
      const overallConsistency = Math.round(totalScore / completedSets.length);

      // Aggregate observations across sets
      const obsMap = new Map<string, number>();
      completedSets.forEach((s) => {
        if (s.observationsSummary) {
          Object.entries(s.observationsSummary).forEach(([code, count]) => {
            obsMap.set(code, (obsMap.get(code) || 0) + count);
          });
        }
      });
      const primaryObservations = Array.from(obsMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([code]) => code);

      const feedbackNotes =
        primaryObservations.length > 0
          ? primaryObservations
          : selectedExercise.techniquePoints || [];

      if (!reportIdRef.current) reportIdRef.current = `mirror-${Date.now()}`;

      const session: WorkoutMirrorSession = {
        id: reportIdRef.current,
        userId: getStorageScope() || 'local-user',
        exerciseId: selectedExercise.id,
        exerciseName: selectedExercise.name,
        startedAt: new Date(Date.now() - totalActiveTime * 1000).toISOString(),
        endedAt: new Date().toISOString(),
        totalDurationSec: totalActiveTime,
        sets: completedSets,
        overallConsistencyScore: overallConsistency,
        primaryObservations,
        feedbackNotes,
      };

      persisted = saveMirrorSessionChecked(session).ok;
    } catch {
      persisted = false;
    }

    if (!persisted) {
      // Keep everything: report, completed sets and stage. Release the guard so the user can retry.
      saveInFlightRef.current = false;
      setSaveError(SAVE_FAILED_MESSAGE);
      return;
    }

    reportSavedRef.current = true;
    saveInFlightRef.current = false;
    leaveAndClear();
  };

  // Current session object for report
  const currentSession: WorkoutMirrorSession | null = useMemo(() => {
    if (!selectedExercise || completedSets.length === 0) return null;
    const totalActiveTime = completedSets.reduce((sum, s) => sum + s.activeDurationSec, 0);
    const totalScore = completedSets.reduce((sum, s) => sum + s.averageFormScore, 0);
    const overallConsistency = Math.round(totalScore / completedSets.length);

    const obsMap = new Map<string, number>();
    completedSets.forEach((s) => {
      if (s.observationsSummary) {
        Object.entries(s.observationsSummary).forEach(([code, count]) => {
          obsMap.set(code, (obsMap.get(code) || 0) + count);
        });
      }
    });
    const primaryObservations = Array.from(obsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([code]) => code);

    const feedbackNotes =
      primaryObservations.length > 0
        ? primaryObservations
        : selectedExercise.techniquePoints || [];

    return {
      id: `current-mirror-${Date.now()}`,
      userId: getStorageScope() || 'local-user',
      exerciseId: selectedExercise.id,
      exerciseName: selectedExercise.name,
      startedAt: new Date(Date.now() - totalActiveTime * 1000).toISOString(),
      endedAt: new Date().toISOString(),
      totalDurationSec: totalActiveTime,
      sets: completedSets,
      overallConsistencyScore: overallConsistency,
      primaryObservations,
      feedbackNotes,
    };
  }, [selectedExercise, completedSets]);

  return (
    <div className="w-full">
      <AiNotice kind="mirror" className="mb-3" />
      {stage === 'select' && (
        <ExerciseSelector onSelectExercise={handleSelectExercise} onOpenHistory={() => setStage('history')} />
      )}

      {stage === 'history' && (
        <MirrorHistoryList
          onBack={() => setStage('select')}
          onOpenSession={(item) => {
            setHistoryItem(item);
            setStage('historyDetail');
          }}
        />
      )}

      {stage === 'historyDetail' && historyItem && (
        <MirrorHistoryDetail
          item={historyItem}
          onBack={() => {
            setHistoryItem(null);
            setStage('history');
          }}
        />
      )}

      {(stage === 'calibrate' || stage === 'setup') && selectedExercise && (
        <PreWorkoutCalibration
          exercise={selectedExercise}
          cameraController={cameraController}
          onReadyToStart={handleReadyToStart}
          onCancel={handleCancelCalibration}
        />
      )}

      {stage === 'live' && selectedExercise && (
        <LiveMirrorView
          key={`live-${currentSetNumber}`}
          exercise={selectedExercise}
          cameraController={cameraController}
          initialSetNumber={currentSetNumber}
          onSetCompleted={handleSetCompleted}
          onCancelSession={handleCancelLive}
          isHeld={leaveRequest === 'live' || Boolean(navigationRequest)}
        />
      )}

      {stage === 'report' && selectedExercise && currentSession && (
        <PostWorkoutMirrorReport
          exercise={selectedExercise}
          session={currentSession}
          onLogAnotherSet={handleLogAnotherSet}
          onSaveAndExit={handleSaveAndExit}
          onDiscard={handleDiscard}
          saveError={saveError}
        />
      )}

      {navigationRequest && hasUnsavedSets && (
        <Modal
          open
          onClose={navigationRequest.onStay}
          title="Leave without saving?"
          footer={
            <>
              <Button variant="ghost" onClick={navigationRequest.onStay}>
                Stay
              </Button>
              <Button variant="danger" onClick={discardAndNavigate}>
                Discard report and leave
              </Button>
            </>
          }
        >
          <p data-testid="mirror-navigation-description" className="text-sm text-zinc-300">
            {`${completedSets.length} completed set${completedSets.length === 1 ? ' has' : 's have'} not been saved. Leaving deletes the whole report${stage === 'live' ? ', including the set in progress,' : ''} and cannot be undone. To keep it, stay and save the form report first.`}
          </p>
        </Modal>
      )}

      {leaveRequest && !navigationRequest && (
        <Modal
          open
          onClose={() => setLeaveRequest(null)}
          title={
            leaveRequest === 'report'
              ? 'Discard this unsaved report?'
              : leaveRequest === 'live'
              ? 'Discard the current set?'
              : 'Leave without saving?'
          }
          footer={
            <>
              <Button variant="ghost" onClick={() => setLeaveRequest(null)}>
                {leaveRequest === 'live' ? 'Keep recording' : leaveRequest === 'calibrate' ? 'Stay here' : 'Keep report'}
              </Button>
              {leaveRequest === 'live' && (
                <Button variant="secondary" onClick={returnToReport}>
                  Discard this set only
                </Button>
              )}
              {leaveRequest === 'calibrate' && (
                <Button variant="secondary" onClick={returnToReport}>
                  Back to report
                </Button>
              )}
              <Button variant="danger" onClick={leaveAndClear}>
                {leaveRequest === 'report' ? 'Discard report' : leaveRequest === 'live' ? 'Discard whole report' : 'Discard report and leave'}
              </Button>
            </>
          }
        >
          <p data-testid="mirror-leave-description" className="text-sm text-zinc-300">
            {leaveRequest === 'live'
              ? `Only the set in progress is discarded. Your ${completedSets.length} completed set${completedSets.length === 1 ? '' : 's'} stay in this unsaved report. “Discard whole report” deletes the in-progress set and all ${completedSets.length} completed set${completedSets.length === 1 ? '' : 's'}.`
              : `${completedSets.length} completed set${completedSets.length === 1 ? ' has' : 's have'} not been saved. Discarding deletes the whole report and cannot be undone.`}
          </p>
        </Modal>
      )}
    </div>
  );
};
