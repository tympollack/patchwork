import { Database } from '@nozbe/watermelondb';
import LokiJSAdapter from '@nozbe/watermelondb/adapters/lokijs';
import schema from './schema';
import Node from './models/Node';

const adapter = new LokiJSAdapter({
  schema,
  dbName: 'patchwork',
  useWebWorker: false,
  useIncrementalIndexedDB: true,
  extraLokiOptions: {
    autosave: true,
    autosaveInterval: 1000,
  },
  onSetUpError: (error) => {
    console.error('PatchWork web database failed to initialize', error);
  },
});

export const database = new Database({
  adapter,
  modelClasses: [Node],
});
