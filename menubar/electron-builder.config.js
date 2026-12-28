// Packaging for Huddle.app + .dmg. Run through `sh build/release.sh` (it stages the pipe, the helpers and the icon first).
//
// Signing is switched by environment variables, so the same config makes both builds:
//   nothing set                → ad-hoc signed, not notarized (Gatekeeper warns on other Macs; see RELEASING.md)
//   HUDDLE_SIGN=1              → Developer ID signing with the certificate in the keychain (or CSC_LINK + CSC_KEY_PASSWORD,
//                                or CSC_NAME to pick one), hardened runtime, helpers signed too
//   + Apple credentials        → notarized and stapled as well (see README "Building a release" for the three ways)
const fs = require('node:fs');
const path = require('node:path');

const sign = process.env.HUDDLE_SIGN === '1' || !!process.env.CSC_LINK || !!process.env.CSC_NAME;
const creds = !!(process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER)
  || !!(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID)
  || !!process.env.APPLE_KEYCHAIN_PROFILE;
const arch = process.env.HUDDLE_ARCH || 'universal'; // universal = Apple silicon + Intel in one app; arm64 / x64 = one kind only
const entitlements = sign ? 'build/entitlements.mac.plist' : 'build/entitlements.adhoc.plist';

module.exports = {
  appId: 'dev.huddle.app',            // helpers are dev.huddle.listen and dev.huddle.keys
  productName: 'Huddle',
  copyright: 'Huddle',
  directories: { output: 'dist', buildResources: 'build' },
  // app.asar: the menu-bar app only. No tests, no build files, no helper sources.
  files: ['package.json', '*.js', '*.html', '*.css', 'fonts/**', '!*-test.js', '!aec-check.*', '!talk-check.js', '!ui-shots.js', '!electron-builder.config.js'],
  // Outside app.asar, because other programs run them: Claude Code starts pipe/server.js, `open` starts the helpers.
  extraResources: [{ from: 'build/stage/pipe', to: 'pipe', filter: ['*.js', 'package.json'] }],  // → Contents/Resources/pipe
  extraFiles: [{ from: 'build/stage/helpers', to: 'Helpers', filter: ['**/*'] }],               // → Contents/Helpers/*.app
  // electron-builder leaves node_modules out of extraResources, so the pipe's own (plain JS, no native code) are copied
  // here, before signing.
  afterPack: async ({ appOutDir, packager }) => {
    const pipe = path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'pipe');
    fs.cpSync(path.join(__dirname, 'build', 'stage', 'pipe', 'node_modules'), path.join(pipe, 'node_modules'), { recursive: true, filter: (f) => path.basename(f) !== '.bin' }); // .bin = symlinks, which break the signature
  },
  mac: {
    target: [{ target: 'dmg', arch: [arch] }],
    // universal: the helper apps are already two-in-one files, the same in the Intel and the Apple silicon half
    ...(arch === 'universal' && { x64ArchFiles: '**/Helpers/**' }),
    category: 'public.app-category.productivity',
    icon: 'build/icon.png',
    minimumSystemVersion: '13.0',
    identity: sign ? (process.env.CSC_NAME || undefined) : '-',   // '-' = ad-hoc
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements,
    entitlementsInherit: entitlements,                            // the two helper apps and Electron's own helpers
    notarize: sign && creds,
    extendInfo: {
      LSUIElement: true,                                          // menu-bar app: no Dock icon
      NSAppleEventsUsageDescription: 'Huddle sends your messages to chats open in your browser and opens sessions in Terminal.',
      NSMicrophoneUsageDescription: 'Huddle listens when you talk to it: hands-free, and when you talk over its voice.',
    },
  },
  dmg: { sign: false, title: 'Huddle ${version}' },
  artifactName: 'Huddle-${version}-${arch}.${ext}',
  publish: null,
};
