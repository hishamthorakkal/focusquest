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
