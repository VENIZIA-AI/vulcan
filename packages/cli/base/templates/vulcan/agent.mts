import type { VulcanConfig } from '@venizia/vulcan';

export const agent = {
  list: ['claude'],
  rules: { 'V-W02-001': 'on-user-word' },
} satisfies VulcanConfig.AgentType;
