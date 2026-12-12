/**
 * U6-D Phase 3 Stage 2: the shared vocabulary every repetition engine uses to say how an attempt ended.
 *
 * Pure and free of React. Each engine decides WHEN an attempt ends (its own phases and thresholds, untouched by this file); this file
 * only builds the assessment object and holds the wording, so the rules for "what may be claimed" live in one place.
 *
 * What an assessment may claim, and what it may not:
 * - `completed`: range met, sequence met. `tracking` stays `unavailable` here; the TrackingGate sets it to `met` because only the gate
 *   knows every frame of the attempt passed the visibility check. No message: nothing is said about how good the repetition was.
 * - `incomplete_range` / `uncertain_range`: a message that says the repetition was NOT counted, and (for incomplete) the one thing
 *   that was short. Never a form grade, never a safety statement, never a number the camera cannot support.
 */

import { WorkoutMirrorExerciseId } from '../../../types/workoutMirror';
import { AttemptAssessment } from './types';

export type ShortfallDetail = 'range' | 'arms' | 'feet' | 'arms_and_feet';

/** A repetition that passed through the engine's peak phase and returned to start. */
export function completedAttempt(): AttemptAssessment {
  return { outcome: 'completed', rangeOfMotion: 'met', movementSequence: 'met', tracking: 'unavailable' };
}

/** A clear attempt that did not reach the peak phase. Not counted. */
export function incompleteRangeAttempt(exerciseId: WorkoutMirrorExerciseId, detail: ShortfallDetail = 'range'): AttemptAssessment {
  return {
    outcome: 'incomplete_range',
    rangeOfMotion: 'not_met',
    movementSequence: 'not_met',
    tracking: 'unavailable',
    message: incompleteMessage(exerciseId, detail),
  };
}

/** The peak was missed by less than the engine's own borderline margin: the camera cannot tell. Not counted. */
export function uncertainRangeAttempt(exerciseId: WorkoutMirrorExerciseId): AttemptAssessment {
  return {
    outcome: 'uncertain_range',
    rangeOfMotion: 'unavailable',
    movementSequence: 'unavailable',
    tracking: 'unavailable',
    message: uncertainMessage(exerciseId),
  };
}

/** The tracking gate dropped an attempt in progress. Says nothing about the movement itself. */
export function abandonedAttempt(): AttemptAssessment {
  return {
    outcome: 'abandoned_tracking',
    rangeOfMotion: 'unavailable',
    movementSequence: 'unavailable',
    tracking: 'not_met',
    message: 'Rep not counted — tracking was interrupted.',
  };
}

function incompleteMessage(id: WorkoutMirrorExerciseId, detail: ShortfallDetail): string {
  switch (id) {
    case 'squat':
      return 'Rep not counted — go a little lower to complete the squat.';
    case 'pushup':
      return 'Rep not counted — lower your chest further to complete the push-up.';
    case 'forward_lunge':
    case 'reverse_lunge':
      return 'Rep not counted — lower further into the lunge to complete it.';
    case 'bicep_curl':
      return 'Rep not counted — curl a little higher to complete the movement.';
    case 'shoulder_press':
      return 'Rep not counted — press all the way up to complete the movement.';
    case 'jumping_jack':
      if (detail === 'arms') return 'Rep not counted — raise your arms overhead to complete the jack.';
      if (detail === 'feet') return 'Rep not counted — jump your feet wider to complete the jack.';
      return 'Rep not counted — open fully (arms overhead, feet wide) to complete the jack.';
    default:
      return 'Rep not counted — range of motion was incomplete.';
  }
}

function uncertainMessage(id: WorkoutMirrorExerciseId): string {
  switch (id) {
    case 'squat':
      return 'Rep not counted — full squat depth could not be confirmed.';
    case 'pushup':
      return 'Rep not counted — full push-up depth could not be confirmed.';
    case 'forward_lunge':
    case 'reverse_lunge':
      return 'Rep not counted — full lunge depth could not be confirmed.';
    case 'bicep_curl':
      return 'Rep not counted — a full curl could not be confirmed.';
    case 'shoulder_press':
      return 'Rep not counted — full lockout could not be confirmed.';
    case 'jumping_jack':
      return 'Rep not counted — a full open position could not be confirmed.';
    default:
      return 'Rep not counted — full range of motion could not be confirmed.';
  }
}
