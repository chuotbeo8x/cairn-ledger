/**
 * Capacitor configuration for wrapping this single codebase into native iOS & Android apps.
 * Run:
 *   npm run build
 *   npx cap add ios && npx cap add android
 *   npx cap sync
 */
const config = {
  appId: 'vn.cairnledger.app',
  appName: 'Cairn Ledger',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  plugins: {
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#F8FAFC',
    },
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
