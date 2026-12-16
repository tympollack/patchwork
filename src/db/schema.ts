import { appSchema, tableSchema } from '@nozbe/watermelondb';

export default appSchema({
  version: 3,
  tables: [
    tableSchema({
      name: 'nodes',
      columns: [
        { name: 'lat', type: 'number' },
        { name: 'long', type: 'number' },
        { name: 'timestamp', type: 'number' },
        { name: 'status', type: 'string' }, // e.g., pending_sync, awaiting_verification, denied
        { name: 'sync_status', type: 'string' }, // pending_sync, synced
        { name: 'description', type: 'string', isOptional: true }, // verifier field notes
        { name: 'owner_id', type: 'string', isOptional: true },
        { name: 'image_key', type: 'string', isOptional: true },
        { name: 'image_url', type: 'string', isOptional: true },
        { name: 'thumbnail_url', type: 'string', isOptional: true },
        { name: 'sha256_hash', type: 'string', isOptional: true },
      ],
    }),
  ],
});
