/**
 * Registry of the premium (AI) features and where a person reaches them in the UI. Display only: the server's entitlement gate
 * (every `ai: true` route in src/server/security/endpoints.ts) is the real enforcement. This list exists so the UI locks and the
 * server gate cannot drift apart silently; premiumFeatures.test.ts fails if a server AI route is missing here.
 *
 * Free and NOT listed (never locked): basic workout tracking, manual/search/barcode nutrition logging, weight/BMI/measurement
 * logging, local analytics, the rule-based recovery model, and deleting your own stored data (Settings > Data controls, including
 * Body Scan data).
 *
 * `enforcement: 'ui-only'` marks premium features that no server route can enforce today: the Video Library is read straight from
 * Supabase (RLS + signed Storage URLs), and Workout Mirror and Body Scan run on-device. For those the lock is display only.
 */
export interface PremiumFeature {
  id: string;
  label: string;
  /** Server routes behind the feature (all `ai: true`). */
  routes: readonly string[];
  /** Where the lock is shown / the tap is intercepted. */
  entry: string;
  /** Omitted = the server's entitlement gate also refuses it. 'ui-only' = only the UI lock protects it (see header). */
  enforcement?: 'ui-only';
  /** One plain-language sentence for the premium preview sheet. Describes only what the feature does today; no prices or terms. */
  summary: string;
}

/** Navigation tabs that are premium as a whole. Tapping one while locked opens billing instead of the screen. */
export const PREMIUM_TABS = ['trainer', 'mirror', 'videos'] as const;
export const isPremiumTab = (tab: string): boolean => (PREMIUM_TABS as readonly string[]).includes(tab);

/** Which registry feature a premium tab opens. Used to show the right preview when a locked tab is tapped. */
export const PREMIUM_TAB_FEATURE: Record<(typeof PREMIUM_TABS)[number], string> = {
  trainer: 'ai-coach',
  mirror: 'workout-mirror',
  videos: 'video-library'
};

export const PREMIUM_FEATURES: readonly PremiumFeature[] = [
  { id: 'ai-coach', label: 'AI Coach (Coach Iron)', routes: ['/api/ai-personal-trainer', '/api/adaptive-coach/explain'], entry: 'Sidebar "Coach", Overview card, "Ask Coach" widget (tab and widget)', summary: "Ask Coach Iron training, nutrition and recovery questions and get AI-generated guidance." },
  { id: 'exercise-coach', label: 'AI Exercise Coach', routes: ['/api/exercise-coach'], entry: 'Workouts: "AI Coach & Subs" on each exercise', summary: "Get AI tips and exercise substitutions for a movement while you train." },
  { id: 'ai-food-parser', label: 'AI Food Parser', routes: ['/api/ai-food-parser'], entry: 'Nutrition: Add food > "AI Parser" tab', summary: "Describe a meal in your own words and let AI estimate what is in it." },
  { id: 'ai-routine-builder', label: 'AI workout generation', routes: ['/api/generate-ai-routine'], entry: 'Routines: "AI builder" and "Launch AI builder"', summary: "Have AI build a workout routine from the goals and setup you choose." },
  { id: 'plan-file-extraction', label: 'AI plan extraction from PDF/image', routes: ['/api/extract-plan'], entry: 'Routines: uploading a PDF/image (CSV and JSON import stay free)', summary: "Import a plan from a PDF or image and let AI read it into a routine. CSV and JSON import stay free." },
  { id: 'overload-optimizer', label: 'AI overload optimizer', routes: ['/api/ai-plan-overload-tuning'], entry: 'Progression: "AI optimizer"', summary: "Get AI suggestions for tuning how the weights in a plan progress." },
  { id: 'warmup-generator', label: 'AI dynamic warm-up', routes: ['/api/ai-warmup-generator'], entry: 'Workouts: "5-Min Warm-up" (two buttons)', summary: "Generate a short AI warm-up for your session." },
  { id: 'form-coach', label: 'AI Form Coach', routes: ['/api/ai-form-analyzer'], entry: 'Form & biomechanics modal: "AI Form Coach" tab (the diagram tabs stay free)', summary: "Get AI feedback on your exercise form. The form diagrams stay free." },
  { id: 'recovery-insights', label: 'AI recovery analysis', routes: ['/api/ai-recovery-insights'], entry: 'Overview: "Run AI Recovery Analysis" (the local recovery model stays free)', summary: "Run an AI analysis of your recovery. The basic recovery map stays free." },
  { id: 'workout-mirror', label: 'Workout Mirror', routes: [], entry: 'Sidebar, More sheet, Home "More" list; every navigation path to the tab', enforcement: 'ui-only', summary: "Use your camera to check exercise form and count repetitions during supported movements." },
  { id: 'body-scan', label: 'Body Scan', routes: [], entry: 'Body: "Body Scan" button (the rest of Body stays free)', enforcement: 'ui-only', summary: "Use your camera to take a guided Body Scan. The rest of Body stays free." },
  { id: 'video-library', label: 'Video Library and in-modal exercise videos', routes: [], entry: 'Sidebar, More sheet, Home "More" list; "Exercise video" section in the form modal', enforcement: 'ui-only', summary: "Browse exercise videos and form guides, including the video for each exercise in your workout." },
  { id: 'dream-physique', label: 'AI Dream Physique and physique analysis', routes: ['/api/ai-generate-physique', '/api/ai-physique-analysis'], entry: 'AI Coach tab > "Physique Blueprint" (modal also closes itself when locked)', summary: "Create an AI physique blueprint and physique analysis." }
];

/** Server AI routes that no screen calls today. They stay gated by the server; there is nothing to lock in the UI. */
export const AI_ROUTES_WITHOUT_UI: readonly string[] = ['/api/generate-plan', '/api/ai-workout-insights', '/api/ai-nutrition-coach'];
