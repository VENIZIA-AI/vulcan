import { houseConfigs } from '@venizia/dev-configs/linters';

// UNTIL_FIXED: these rules arrive with @venizia/dev-configs 0.5.1-0 and the package still has sites that break them; the
// PR that fixes them deletes this block.
const UNTIL_FIXED = {
  rules: {
    '@venizia/no-call-in-loop-head': 'off',
    'max-depth': 'off',
    '@venizia/prefer-framework-api': 'off',
  },
};

export default [...houseConfigs, UNTIL_FIXED];
