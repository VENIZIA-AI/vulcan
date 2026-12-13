import { EventLog, VulzLogger } from '../../events/index.ts';

/** Appends `count` events to the project at `root` as fast as it can; run by several processes at once by the log test. */
const [root, worker, count] = process.argv.slice(2);

for (let index = 0; index < Number(count); index++) {
  VulzLogger.commit({
    source: 'cli',
    root,
    events: [
      EventLog.build({
        type: 'commit',
        summary: `worker ${worker} line ${index} ${'x'.repeat(300)}`,
        actor: `worker-${worker}`,
        source: 'cli',
      }),
    ],
  });
}
