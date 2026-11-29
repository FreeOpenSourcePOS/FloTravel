# FloTravel

An offline-first workspace for travel agencies. The macOS desktop app bundles its runtime and stores agency records in a local SQLite database.

## Installers

[GitHub Releases](https://github.com/FreeOpenSourcePOS/FloTravel/releases) hosts Windows NSIS installers, Linux AppImages and Debian packages, and macOS disk images. Select x64 for Intel or AMD computers and arm64 for ARM devices, including Apple silicon. Version tags trigger the native-runner build matrix. Manual runs on branches produce test artifacts.

## Install on a Mac

Open the macOS disk image for your processor and drag FloTravel to Applications. Launch it and create the owner account. The original v0.1.0 disk image is universal.

The installed app stores its database in `~/Library/Application Support/FloTravel/data/flotravel.sqlite`. The browser preview uses its own database. The installed app is local to the Mac. For a shared office-network pilot, use the browser mode below.

## Run in a browser

Use Node.js 24 or later. Browser mode uses Node's bundled modules.

```sh
npm start
```

Open http://127.0.0.1:3080 and create the owner account. The database is stored at `data/flotravel.sqlite`. Set `FLOTRAVEL_DB` to use a different path, or `FLOTRAVEL_PORT` to change the port.

For a team pilot, run first-time setup on the host computer and create staff accounts under Settings. Then restart with `FLOTRAVEL_HOST=0.0.0.0 npm start` and share the host's private IP and port with staff on a trusted office network. Use the local-only default for solo use. This preview serves HTTP, so keep it on a private test network. Each staff member's accent and light, dark, or system mode follow their FloTravel login.

## What works

- An owner can set up an agency, invite staff by creating accounts, and choose whether the agency has a tax registration.
- Staff can add customers, move bookings through enquiry, quoted, confirmed, and cancelled stages, and assign trips.
- Operations, accounts, and the owner can see and record supplier details and costs. Accounts and the owner can issue commercial invoices for domestic non-package bookings when the agency has no GSTIN, print the documents, and record payments.
- The India tax module supplies estimate rules for a taxable booking fee and a qualifying reimbursement. Estimates for registered agents have no issue action.

FreeOpenSourcePOS integration, supplier payable settlement, refunds and credit notes, statutory GST invoicing and exports, and overseas-package TCS are future work.

`src/tax/index.mjs` selects the jurisdiction module. `src/tax/india.mjs` owns the India tax treatment and fiscal period. Issued invoices record the exact calculation used. The accent token generator matches the one used in FloCafe.

Run `npm test` to verify workspace permissions, billing, registration isolation, and palette behavior.


## Build the macOS disk image

On a Mac with Xcode and a Developer ID Application signing identity, run:

```sh
npm ci
npm test
npm run build:mac
```

The disk image goes into `release/`. Build on the same source revision as the release tag. To enable notarization, configure a supported credential set for electron-builder. Check the mounted app's signing and notarization before distributing the disk image outside the development machine. [Apple's direct distribution requirements](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution) · [electron-builder notarization settings](https://www.electron.build/v26/docs/mac/#notarize)

Use `npm run desktop` to run the app from source on a development Mac. Set `FLOTRAVEL_DESKTOP_DATA_DIR` to an absolute path to run with a separate test workspace.
