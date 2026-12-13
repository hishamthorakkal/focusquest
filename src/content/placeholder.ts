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
