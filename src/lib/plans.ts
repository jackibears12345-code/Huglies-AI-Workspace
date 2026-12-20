import type { AiTier, PlanTier } from '../types/workspace';

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  priceLabel: string;
  monthlyCredits: number;
  standardWorkspaceSummary: string;
  developerWorkspaceSummary: string;
  allowsZip: boolean;
  allowsEliteModels: boolean;
  allowsSecrets: boolean;
  allowsPublish: boolean;
  maxCycleSec: number;
  maxRecords: number;
}

export const PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Free',
    priceLabel: '$0/mo',
    monthlyCredits: 20,
    standardWorkspaceSummary: 'All office apps + Lite/Nano AI (1 cr/action)',
    developerWorkspaceSummary: '20s builder cycles, .huglies.ai preview, no ZIP/secrets',
    allowsZip: false,
    allowsEliteModels: false,
    allowsSecrets: false,
    allowsPublish: false,
    maxCycleSec: 20,
    maxRecords: 50,
  },
  {
    id: 'starter',
    name: 'Starter',
    priceLabel: '$10/mo',
    monthlyCredits: 80,
    standardWorkspaceSummary: 'All office apps + 10 GB Drive storage',
    developerWorkspaceSummary: '40s cycles, Download ZIP, basic terminal sandbox',
    allowsZip: true,
    allowsEliteModels: false,
    allowsSecrets: false,
    allowsPublish: false,
    maxCycleSec: 40,
    maxRecords: 150,
  },
  {
    id: 'pro',
    name: 'Pro',
    priceLabel: '$20/mo',
    monthlyCredits: 200,
    standardWorkspaceSummary: 'Unlocks 1.6 Elite & 1.9 Max + 1-mo rollover',
    developerWorkspaceSummary: 'Real DB, API Secrets Vault, IDE extensions, live publish',
    allowsZip: true,
    allowsEliteModels: true,
    allowsSecrets: true,
    allowsPublish: true,
    maxCycleSec: 60,
    maxRecords: 500,
  },
  {
    id: 'expert',
    name: 'Expert',
    priceLabel: '$35/mo',
    monthlyCredits: 450,
    standardWorkspaceSummary: '100 GB storage + priority AI across all apps',
    developerWorkspaceSummary: 'Faster cloud IDE containers + higher DB/API limits',
    allowsZip: true,
    allowsEliteModels: true,
    allowsSecrets: true,
    allowsPublish: true,
    maxCycleSec: 90,
    maxRecords: 2000,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    priceLabel: '$80/mo',
    monthlyCredits: 1200,
    standardWorkspaceSummary: 'Team workspaces, shared Docs/Files + 2-mo rollover',
    developerWorkspaceSummary: 'Multi-seat dev repos, staging environments & priority builds',
    allowsZip: true,
    allowsEliteModels: true,
    allowsSecrets: true,
    allowsPublish: true,
    maxCycleSec: 120,
    maxRecords: 10000,
  },
];

export interface AiTierOption {
  id: AiTier;
  label: string;
  creditCost: number;
  proRequired: boolean;
}

export const AI_TIERS: AiTierOption[] = [
  { id: 'lite', label: 'Lite / Nano', creditCost: 1, proRequired: false },
  { id: 'elite', label: '1.6 Elite', creditCost: 2, proRequired: true },
  { id: 'max', label: '1.9 Max', creditCost: 3, proRequired: true },
];

export function getPlanDefinition(plan?: PlanTier): PlanDefinition {
  return PLANS.find((p) => p.id === plan) || PLANS[0];
}

export function getAiTierOption(tier?: AiTier): AiTierOption {
  return AI_TIERS.find((t) => t.id === tier) || AI_TIERS[0];
}
