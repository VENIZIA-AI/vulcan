import { defineRenderer } from '../../../index.ts';

export default defineRenderer({
  id: 'providers',
  collect: () => {
    return ['AuthProvider'];
  },
  render: ({ facts }) => {
    return {
      path: 'reference/providers.md',
      content: `---\ntype: Reference\n---\n\n${facts.join(', ')}\n`,
    };
  },
  coverage: ({ facts }) => {
    return { name: 'providers', count: facts.length };
  },
});
