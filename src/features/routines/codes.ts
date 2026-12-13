// Routine names and steps are codes with a picture and a translated label, never free text, so a
// routine shows in either language and holds nothing personal. Must match the check constraints in
// supabase/migrations/20261213170000_routines_and_todays_plan.sql; a database test checks.

export const routineNames = ['morning', 'afterSchool', 'homework', 'screenEnd', 'evening', 'bedtime'] as const;
export type RoutineName = (typeof routineNames)[number];

export const routineSteps = {
  wake: '⏰',
  toilet: '🚽',
  washFace: '🧼',
  brushTeeth: '🪥',
  getDressed: '👕',
  breakfast: '🥣',
  packBag: '🎒',
  shoes: '👟',
  clearSpace: '🧹',
  getMaterials: '✏️',
  openBook: '📖',
  tryOne: '1️⃣',
  askForHelp: '🙋',
  takeBreak: '🧃',
  packAway: '📦',
  fiveMinuteWarning: '⏳',
  finishLevel: '🏁',
  deviceAway: '📱',
  chooseOffline: '🧩',
  tidyToys: '🧸',
  bath: '🛁',
  pyjamas: '🌙',
  drinkWater: '💧',
  story: '📚',
  lightsOut: '💡',
} as const;
export type RoutineStep = keyof typeof routineSteps;
export const routineStepCodes = Object.keys(routineSteps) as RoutineStep[];

export const maxRoutineSteps = 10;

// Starting points a parent can adapt. Placeholder templates, not the reviewed routine library of plan
// section 18. "homework" and "screenEnd" are the week 7 prototypes of the homework initiation and
// mobile transition programmes (plan sections 5 and 6).
export const starterRoutines: Record<RoutineName, RoutineStep[]> = {
  morning: ['wake', 'toilet', 'washFace', 'brushTeeth', 'getDressed', 'breakfast', 'packBag', 'shoes'],
  afterSchool: ['shoes', 'packAway', 'drinkWater', 'takeBreak'],
  homework: ['clearSpace', 'getMaterials', 'openBook', 'tryOne', 'askForHelp', 'takeBreak', 'packAway'],
  screenEnd: ['fiveMinuteWarning', 'finishLevel', 'deviceAway', 'chooseOffline'],
  evening: ['tidyToys', 'bath', 'pyjamas', 'drinkWater'],
  bedtime: ['brushTeeth', 'toilet', 'story', 'lightsOut'],
};

export interface ChildRoutine {
  id: string;
  name: RoutineName;
  steps: RoutineStep[];
  version: number;
  done: RoutineStep[];
}
