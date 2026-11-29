module.exports = {
  appId: 'com.codifyapps.flotravel',
  productName: 'FloTravel',
  copyright: 'Copyright © 2026 Codify Apps Private Limited',
  forceCodeSigning: true,
  directories: { output: 'release' },
  files: ['desktop/**', 'public/**', 'src/**', 'package.json'],
  mac: {
    category: 'public.app-category.business',
    icon: 'build/icon.icns',
    hardenedRuntime: true,
    notarize: true,
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
  },
  dmg: { sign: true },
};
