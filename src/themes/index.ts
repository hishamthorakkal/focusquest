// Themes are presentation layers only: they change colours, the guide character and wording,
// never the activities or their order (plan section 3).
export const themes = {
  wild: { guideIcon: '🦉' },
  robo: { guideIcon: '🤖' },
} as const;

export type ThemeId = keyof typeof themes;
