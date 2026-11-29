module.exports = {
  appId: 'com.codifyapps.flotravel',
  productName: 'FloTravel',
  copyright: 'Copyright © 2026 Codify Apps Private Limited',
  win: { target: ['nsis'], icon: 'build/icon.ico', artifactName: 'FloTravel-${version}-Windows-${arch}.${ext}' },
  linux: {
    target: ['AppImage', 'deb'], category: 'Office', icon: 'build/icon.png',
    maintainer: 'Codify Apps Private Limited <bkm@codify.tech>',
    artifactName: 'FloTravel-${version}-Linux-${arch}.${ext}',
  },
  directories: { output: 'release' },
  files: ['desktop/**', 'public/**', 'src/**', 'package.json'],
  mac: {
    forceCodeSigning: process.env.FLOTRAVEL_PREVIEW_ADHOC !== '1',
    ...(process.env.FLOTRAVEL_PREVIEW_ADHOC === '1' ? { identity: '-' } : {}),
    category: 'public.app-category.business',
    icon: 'build/icon.icns',
    hardenedRuntime: true,
    notarize: process.env.FLOTRAVEL_PREVIEW_ADHOC !== '1',
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
  },
  dmg: { sign: process.env.FLOTRAVEL_PREVIEW_ADHOC !== '1' },
};
