import { houseConfigs } from '@venizia/dev-configs/linters';

// UNTIL_FIXED: `max-depth` arrives with @venizia/dev-configs 0.5.1-0 and the package still has sites that break it; the PR that
// fixes them deletes this block.
const UNTIL_FIXED = { rules: { 'max-depth': 'off' } };

export default [...houseConfigs, UNTIL_FIXED];
