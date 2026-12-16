import { addColumns, schemaMigrations } from '@nozbe/watermelondb/Schema/migrations';

export default schemaMigrations({
  migrations: [
    {
      toVersion: 3,
      steps: [
        addColumns({
          table: 'nodes',
          columns: [
            { name: 'owner_id', type: 'string', isOptional: true },
            { name: 'image_key', type: 'string', isOptional: true },
            { name: 'image_url', type: 'string', isOptional: true },
            { name: 'thumbnail_url', type: 'string', isOptional: true },
            { name: 'sha256_hash', type: 'string', isOptional: true },
          ],
        }),
      ],
    },
  ],
});
