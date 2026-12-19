import { BindingKey } from '@venizia/ignis';
import type { IngestHTTP } from './http.ts';

/** The keys a server binds in its application. Apart from `constants.ts`, which a token command loads without the framework. */
export class IngestBindings {
  static readonly HTTP = BindingKey.build<IngestHTTP>({ namespace: 'ingest', key: 'http' });
}
