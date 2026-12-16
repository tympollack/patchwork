import { registerRootComponent } from 'expo';

// @digitalcanopy/ui currently evaluates its optional Supabase AuthGate module
// when the package barrel is imported. Bridge PatchWork's Expo public env names
// before any application imports so that unused optional primitive cannot throw
// during native/web module initialization. These values are public client keys,
// not secrets, and the placeholders match the local zero-secret test contract.
process.env.NEXT_PUBLIC_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  'placeholder-anon-key';

const App = require('./App').default;

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
