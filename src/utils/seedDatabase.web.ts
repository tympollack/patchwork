export async function seedDatabase() {
  // Web reports are stored per signed-in verifier in transactional IndexedDB.
  // Development fixtures are intentionally not seeded into that verifier-scoped store.
  console.log('Skipping database seed on web: verifier-scoped IndexedDB store is used.');
}
