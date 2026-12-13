import type { ContentBody, ContentKind } from './schema';

// Placeholder content for testing the review pipeline: the demo's homework-start mission as a content
// version. It is not reviewed intervention content (plan section 18) and must go through all four
// review stages like anything else before a family can be assigned it.
export const placeholderMission: { interventionId: string; kind: ContentKind; body: ContentBody } = {
  interventionId: 'PLACEHOLDER_TASK_START',
  kind: 'mission',
  body: {
    title: { en: 'Start your homework', ml: 'ഗൃഹപാഠം തുടങ്ങാം' },
    steps: [
      { en: 'Find your notebook', ml: 'നിന്റെ നോട്ട്ബുക്ക് എടുക്കൂ' },
      { en: 'Open it to a clean page', ml: 'ഒരു പുതിയ പേജ് തുറക്കൂ' },
      { en: 'Try one thing', ml: 'ഒരു കാര്യം ശ്രമിച്ചു നോക്കൂ' },
    ],
    ageBands: ['7-8', '9-10'],
    coins: 10,
  },
};

// Week 8 placeholders: a Parent Academy lesson (plan section 12, week 4) and an offline practice
// activity matched to interests (plan section 6). Both need specialist review before any family sees them.
export const placeholderLesson: { interventionId: string; kind: ContentKind; body: ContentBody } = {
  interventionId: 'PLACEHOLDER_LESSON_CLEAR_INSTRUCTIONS',
  kind: 'lesson',
  body: {
    title: { en: 'Clear instructions: one manageable step', ml: 'വ്യക്തമായ നിർദ്ദേശങ്ങൾ: ഒരു സമയം ഒരു ഘട്ടം' },
    steps: [
      {
        en: 'Get close and get your child’s attention before you ask. Calling from another room rarely works.',
        ml: 'ചോദിക്കുന്നതിന് മുമ്പ് അടുത്ത് ചെന്ന് കുട്ടിയുടെ ശ്രദ്ധ നേടുക. മറ്റൊരു മുറിയിൽ നിന്ന് വിളിക്കുന്നത് പലപ്പോഴും ഫലിക്കില്ല.',
      },
      {
        en: 'Give one step at a time: "Open your notebook" rather than "Get ready for homework".',
        ml: 'ഒരു സമയം ഒരു ഘട്ടം പറയുക: "ഗൃഹപാഠത്തിന് തയ്യാറാകൂ" എന്നതിന് പകരം "നോട്ട്ബുക്ക് തുറക്കൂ".',
      },
      {
        en: 'Say what to do, not what to stop. Then wait a little before repeating.',
        ml: 'എന്ത് നിർത്തണം എന്നല്ല, എന്ത് ചെയ്യണം എന്ന് പറയുക. ആവർത്തിക്കുന്നതിന് മുമ്പ് അല്പം കാത്തിരിക്കുക.',
      },
      {
        en: 'Notice the start, not only the finish: "You opened it straight away."',
        ml: 'പൂർത്തിയാക്കിയത് മാത്രമല്ല, തുടങ്ങിയതും ശ്രദ്ധിക്കുക: "നീ ഉടനെ തുറന്നല്ലോ."',
      },
    ],
    ageBands: ['5-6', '7-8', '9-10'],
    week: 4,
    practice: {
      en: 'This week, give one homework instruction a day as a single step, and note whether your child started.',
      ml: 'ഈ ആഴ്ച, ദിവസവും ഒരു ഗൃഹപാഠ നിർദ്ദേശം ഒറ്റ ഘട്ടമായി നൽകുക, കുട്ടി തുടങ്ങിയോ എന്ന് ശ്രദ്ധിക്കുക.',
    },
  },
};

export const placeholderOffline: { interventionId: string; kind: ContentKind; body: ContentBody } = {
  interventionId: 'PLACEHOLDER_OFFLINE_CARDBOARD_ROBOT',
  kind: 'offline',
  body: {
    title: { en: 'Build a cardboard robot', ml: 'കാർഡ്ബോർഡ് റോബോട്ട് ഉണ്ടാക്കാം' },
    steps: [
      { en: 'Find a box and some paper', ml: 'ഒരു പെട്ടിയും കുറച്ച് പേപ്പറും കണ്ടെത്തൂ' },
      { en: 'Give your robot a face', ml: 'റോബോട്ടിന് ഒരു മുഖം നൽകൂ' },
      { en: 'Show a grown-up what it can do', ml: 'അതിന് എന്ത് ചെയ്യാനാകുമെന്ന് ഒരു മുതിർന്നയാളെ കാണിക്കൂ' },
    ],
    ageBands: ['5-6', '7-8', '9-10'],
    coins: 10,
  },
};

// Week 7 prototype for the mobile transition programme (plan section 6): an advance reminder, a
// predictable ending and an offline alternative. Placeholder wording, pending review like the above.
export const placeholderScreenEnd: { interventionId: string; kind: ContentKind; body: ContentBody } = {
  interventionId: 'PLACEHOLDER_SCREEN_END',
  kind: 'mission',
  body: {
    title: { en: 'Switching off kindly', ml: 'സ്ക്രീൻ സൗമ്യമായി നിർത്താം' },
    steps: [
      { en: 'When you hear the 5-minute reminder, find a good place to stop', ml: '5 മിനിറ്റ് ഓർമ്മപ്പെടുത്തൽ കേൾക്കുമ്പോൾ, നിർത്താൻ നല്ലൊരു ഇടം കണ്ടെത്തൂ' },
      { en: 'Put the device in its resting place', ml: 'ഉപകരണം അതിന്റെ വിശ്രമ സ്ഥലത്ത് വയ്ക്കൂ' },
      { en: 'Choose something to do with your hands', ml: 'കൈകൊണ്ട് ചെയ്യാവുന്ന ഒരു കാര്യം തിരഞ്ഞെടുക്കൂ' },
    ],
    ageBands: ['7-8', '9-10'],
    coins: 10,
  },
};
