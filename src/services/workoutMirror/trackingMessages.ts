/**
 * U6-D Phase 3 Stage 1: short, user-facing wording for a tracking snapshot. Pure and free of React so it can be tested directly.
 *
 * Deliberately shows no confidence number: `visibility` is the model's own score for one landmark, not a percentage of anything the
 * user could act on, and an average of it would read as a precision it does not have.
 */

import { POSE_LANDMARKS } from '../../types/workoutMirror';
import { TrackingSnapshot } from './trackingGate';

export type TrackingTone = 'warning' | 'danger' | 'success';

export interface TrackingMessage {
  tone: TrackingTone;
  text: string;
}

/** Body parts in head-to-toe order, so a hint reads naturally ("shoulders and wrists", not "wrists and shoulders"). */
const PARTS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'SHOULDER', label: 'shoulders' },
  { key: 'ELBOW', label: 'elbows' },
  { key: 'WRIST', label: 'wrists' },
  { key: 'HIP', label: 'hips' },
  { key: 'KNEE', label: 'knees' },
  { key: 'ANKLE', label: 'ankles' },
];

const NAME_BY_INDEX: Record<number, string> = Object.fromEntries(Object.entries(POSE_LANDMARKS).map(([name, index]) => [index, name]));

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "knees and ankles" for the landmark indices that need to come back into view, or null when there is nothing specific to say. */
export function describeProblemParts(problemJoints: readonly number[]): string | null {
  const present = new Set<string>();
  for (const idx of problemJoints) {
    const name = NAME_BY_INDEX[idx] ?? '';
    for (const part of PARTS) if (name.endsWith(`_${part.key}`)) present.add(part.label);
  }
  const ordered = PARTS.map((p) => p.label).filter((label) => present.has(label));
  return ordered.length ? joinList(ordered) : null;
}

/**
 * The banner text for a snapshot, or null when nothing needs saying (normal tracking).
 * `isHold` switches "counting" to "timing" for a static hold such as Plank.
 */
export function describeTracking(snapshot: TrackingSnapshot, isHold = false): TrackingMessage | null {
  const doing = isHold ? 'Timing' : 'Counting';
  switch (snapshot.status) {
    case 'tracking':
      return null;
    case 'recovered':
      return { tone: 'success', text: `Tracking recovered. ${doing} resumed.` };
    case 'unstable':
    case 'lost': {
      const lost = snapshot.status === 'lost';
      if (snapshot.reason === 'reacquiring') {
        return { tone: 'warning', text: `Hold your position. ${doing} will resume in a moment.` };
      }
      const parts = describeProblemParts(snapshot.problemJoints);
      if (snapshot.reason === 'no_pose' || !parts) {
        return lost
          ? { tone: 'danger', text: `Tracking lost. ${doing} is paused. Step back into camera view.` }
          : { tone: 'warning', text: `No pose detected. ${doing} is paused.` };
      }
      return lost
        ? { tone: 'danger', text: `Tracking lost. ${doing} is paused. Keep your ${parts} in view.` }
        : { tone: 'warning', text: `Pose partly hidden. ${doing} is paused. Keep your ${parts} in view.` };
    }
  }
}
