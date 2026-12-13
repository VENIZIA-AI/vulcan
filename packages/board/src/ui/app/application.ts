import AutoArtifacts from '@venizia/ignis-boot/auto';
import { BindingScopes } from '@venizia/ignis-inversion';
import { BaseArdorApplication, CoreBindings } from '@venizia/ardor';
import type { IApplicationInfo, IArdorArtifactIndex } from '@venizia/ardor';
import { BoardDataProvider } from './data.provider.ts';
import { BoardSnapshot } from './snapshot.ts';

/** The board page as an application: its decorated classes found at build time, and the snapshot as its data. */
export class BoardUiApplication extends BaseArdorApplication {
  getAppInfo(): IApplicationInfo {
    // The id scopes the stored language to the board of one project.
    return {
      name: 'board',
      version: '0',
      description: 'The VULCAN board',
      id: `board.${BoardSnapshot.get().key.replaceAll(/[^\w.-]/g, '-')}`,
    };
  }

  override artifacts(): IArdorArtifactIndex[] {
    return [AutoArtifacts];
  }

  bindContext(): void {
    this.bind({ key: CoreBindings.DEFAULT_REST_DATA_PROVIDER })
      .toProvider(BoardDataProvider)
      .setScope(BindingScopes.SINGLETON);
  }
}
