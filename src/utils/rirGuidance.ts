/** Plain-language RIR (reps in reserve) guidance shown in the workout screen (U4-B, UX-012). */
export const RIR_GUIDANCE_INTRO =
  'RIR means reps in reserve: how many more good reps you think you could have done at the end of a set. It is your own estimate, not a measured value.';

export const RIR_GUIDANCE_LEVELS: ReadonlyArray<{ rir: string; text: string }> = [
  { rir: 'RIR 0', text: 'You could not have done another rep.' },
  { rir: 'RIR 1', text: 'About one more rep was left.' },
  { rir: 'RIR 2', text: 'About two more reps were left.' },
  { rir: 'Higher RIR', text: 'More reps were left in reserve, so the set was easier.' }
];

export function rirTargetLine(targetRir: number): string {
  return `Target for this exercise: ${targetRir} RIR.`;
}
