import type { SlideItem, VideoStoryboard } from '../types/workspace';

export type StarterTemplateId =
  | 'project_brief_doc'
  | 'monthly_budget_sheet'
  | 'product_pitch_slides'
  | 'social_promo_video';

export interface StarterTemplateMeta {
  id: StarterTemplateId;
  kind: 'doc' | 'sheet' | 'slide' | 'video';
  title: string;
  description: string;
  badgeLabel: string;
}

export const STARTER_TEMPLATES: StarterTemplateMeta[] = [
  {
    id: 'project_brief_doc',
    kind: 'doc',
    title: 'Project Brief',
    description: 'Goals, milestones, owners, and launch checklist ready to edit.',
    badgeLabel: 'Docs',
  },
  {
    id: 'monthly_budget_sheet',
    kind: 'sheet',
    title: 'Monthly Budget',
    description: 'Income, operating costs, and live =SUM() net total formulas.',
    badgeLabel: 'Sheets',
  },
  {
    id: 'product_pitch_slides',
    kind: 'slide',
    title: 'Product Pitch Deck',
    description: '4-slide story covering problem, solution, traction metrics, and ask.',
    badgeLabel: 'Slides',
  },
  {
    id: 'social_promo_video',
    kind: 'video',
    title: 'Social Promo Reel',
    description: '3-scene animated launch storyboard ready to play or render.',
    badgeLabel: 'Video',
  },
];

export const TEMPLATE_PROJECT_BRIEF_TEXT = `# Project Launch Brief

## Objective
Align product, engineering, and marketing around our upcoming release with clear milestones and measurable outcomes.

## Core Goals
- Ship a fast, reliable v1 experience for early adopters
- Maintain 99.9% uptime during launch week
- Reach 1,000 active workspaces within 30 days

## Key Milestones
- Week 1: Finalize core workflows and QA testing
- Week 2: Publish onboarding documentation and demo video
- Week 3: Open public rollout and collect customer feedback

## Ownership & Risks
- Product Lead: Scope prioritization and customer interviews
- Engineering Lead: Performance monitoring and release sign-off`;

export const TEMPLATE_MONTHLY_BUDGET_CELLS: Record<string, string> = {
  A1: 'Category',
  B1: 'Planned ($)',
  C1: 'Actual ($)',
  D1: 'Variance ($)',
  A2: 'Cloud Infrastructure',
  B2: '450',
  C2: '420',
  D2: '=B2-C2',
  A3: 'Software & Tools',
  B3: '320',
  C3: '310',
  D3: '=B3-C3',
  A4: 'Marketing & Content',
  B4: '800',
  C4: '740',
  D4: '=B4-C4',
  A5: 'Design & Media',
  B5: '400',
  C5: '350',
  D5: '=B5-C5',
  A6: 'Total Operating',
  B6: '=SUM(B2:B5)',
  C6: '=SUM(C2:C5)',
  D6: '=SUM(D2:D5)',
};

export const TEMPLATE_PRODUCT_PITCH_SLIDES: SlideItem[] = [
  {
    id: 'tpl_pitch_1',
    title: 'Introducing Huglies Studio',
    subtitle: 'One connected workspace for documents, metrics, decks, and motion video',
    body: 'Series Seed Overview · Q2 Release',
    layout: 'cover',
    notes: 'Open with the core problem: teams switch across 6 disconnected tools to ship one launch.',
    accentColor: '#111111',
  },
  {
    id: 'tpl_pitch_2',
    title: 'Why Workflows Break Today',
    subtitle: 'Context gets lost between planning docs, spreadsheets, and media',
    body: 'Briefs live in static docs without live numbers\nDecks require manual copy-paste before every review\nVideo updates take days instead of minutes',
    layout: 'bullets',
    notes: 'Highlight time wasted reformatting content across separate apps.',
    accentColor: '#111111',
  },
  {
    id: 'tpl_pitch_3',
    title: 'Early Momentum',
    subtitle: 'Measured across pilot teams during our private beta',
    body: '3.4x : Faster Launch Prep\n92% : Weekly Retention\n18m : Avg Time to First Deck',
    layout: 'metrics',
    notes: 'Point to retention and speed to value.',
    accentColor: '#111111',
  },
  {
    id: 'tpl_pitch_4',
    title: 'What Ships Next',
    subtitle: 'Expanding cross-app automation and team sharing',
    body: 'One-click conversion from briefs to decks and video\nInstant read-only share links for stakeholders\nShared team templates and custom workflows',
    layout: 'bullets',
    notes: 'Close with next quarter priorities and Q&A.',
    accentColor: '#111111',
  },
];

export const TEMPLATE_SOCIAL_PROMO_STORYBOARD: VideoStoryboard = {
  scenes: [
    {
      id: 'tpl_vid_1',
      headline: 'Ideas Move Faster Here',
      subtitle: 'Docs, Sheets, Slides, and Video in one clean workspace',
      captionPosition: 'center',
      durationSec: 3,
      motion: 'ken_burns',
      transition: 'none',
      bgStyle: 'gradient',
      bgPrimary: '#09090b',
      bgSecondary: '#18181b',
      accentColor: '#38bdf8',
      textColor: '#ffffff',
    },
    {
      id: 'tpl_vid_2',
      headline: 'From Brief to Motion',
      subtitle: 'Convert any document or deck into an animated story in seconds',
      captionPosition: 'bottom',
      durationSec: 3,
      motion: 'zoom_in',
      transition: 'crossfade',
      bgStyle: 'grid',
      bgPrimary: '#0f172a',
      bgSecondary: '#1e293b',
      accentColor: '#a78bfa',
      textColor: '#ffffff',
    },
    {
      id: 'tpl_vid_3',
      headline: 'Create. Share. Ship.',
      subtitle: 'Built in Huglies AI Workspace',
      captionPosition: 'center',
      durationSec: 3,
      motion: 'pan_right',
      transition: 'slide_left',
      bgStyle: 'waves',
      bgPrimary: '#111827',
      bgSecondary: '#09090b',
      accentColor: '#34d399',
      textColor: '#ffffff',
    },
  ],
  filter: 'cinema',
  speed: 1,
  trimStartSec: 0,
  trimEndSec: 0,
  overlayTitle: 'HUGLIES STUDIO',
};
