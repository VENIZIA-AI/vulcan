import { BindingKeys } from '@venizia/ignis';
import type { IngestHttp } from './http.ts';

/** The keys a server binds in its application. Apart from `constants.ts`, which a token command loads without the framework. */
export class IngestBindings {
  static readonly HTTP = BindingKeys.build<IngestHttp>({ namespace: 'ingest', key: 'http' });
}
