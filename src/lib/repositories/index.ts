import type { CarCareDatabase } from '@/lib/db/dexie';
import type { ICarCareRepositories } from '@/lib/repositories/interfaces';
import {
  createDexieRepositories as createDexieRepositoriesImpl,
} from './dexie';
import { notifyDataChanged, subscribeDataChanged } from './dexie/notifications';

/**
 * Car Care — Repository entry point
 *
 * The only place UI code obtains repositories. Components/hooks depend on the
 * `ICarCareRepositories` contract and the change-notification bus, never on
 * Dexie directly.
 */

export type { ICarCareRepositories } from '@/lib/repositories/interfaces';
export { subscribeDataChanged, notifyDataChanged };

let singletonRepositories: ICarCareRepositories | null = null;

/** Returns the process-wide repository bundle backed by the default Dexie DB. */
export function getRepositories(): ICarCareRepositories {
  if (!singletonRepositories) {
    singletonRepositories = createDexieRepositoriesImpl();
  }
  return singletonRepositories;
}

/**
 * Creates a repository bundle bound to a specific database instance. Primarily
 * used by tests and future non-singleton consumers.
 */
export function createDexieRepositories(db?: CarCareDatabase): ICarCareRepositories {
  return createDexieRepositoriesImpl(db);
}
