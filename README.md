# FloTravel

FloTravel is an offline desktop workspace for travel agents. Track an enquiry from the first customer call through booking confirmation, invoicing, and payment. Customer and booking records are stored on the computer where you install the app.

## Get FloTravel

Choose the installer for your operating system and processor. Intel and AMD computers generally use x64, also called amd64. Apple silicon Macs use ARM64.

| Platform | Intel or AMD (x64) | ARM64 |
| --- | --- | --- |
| Ubuntu or Debian | [Download .deb](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-Linux-amd64.deb) | [Download .deb](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-Linux-arm64.deb) |
| Other Linux distributions | [Download AppImage](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-Linux-x86_64.AppImage) | [Download AppImage](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-Linux-arm64.AppImage) |
| Windows | [Download installer](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-Windows-x64.exe) | [Download installer](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-Windows-arm64.exe) |
| macOS | [Download for Intel Mac](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-mac-x64.dmg) | [Download for Apple silicon](https://github.com/FreeOpenSourcePOS/FloTravel/releases/download/v0.1.1/FloTravel-0.1.1-mac-arm64.dmg) |

These downloads are for version 0.1.1. Windows installers are unsigned. The Mac builds are ad hoc signed and lack Apple notarization, so Gatekeeper may block them. [Latest release and checksums](https://github.com/FreeOpenSourcePOS/FloTravel/releases/latest)

## Getting started

1. Open the installer. On Ubuntu or Debian, open the downloaded `.deb` in your software installer. On macOS, drag FloTravel from the disk image into Applications.
2. Launch FloTravel and create your agency workspace and owner account. Indian agencies can enter their GSTIN during setup or add it later in Settings.
3. Add your first customer and booking. If you work with a team, create staff accounts under **Settings → Team** and assign each enquiry to the person handling it.

## Inside the workspace

- **Customers and bookings.** Keep contact details, passengers, routes, departure dates, booking references, and supplier costs together.
- **Team handoffs.** Consultants, operations staff, and accounts staff share booking records. Role permissions control access to supplier costs and billing.
- **Invoicing and payments.** Agencies without a GSTIN can issue printable commercial invoices for eligible domestic bookings and record deposits and balances. For GST-registered agencies, this release supports service-fee estimates. Statutory GST invoice issuance and filing exports are pending.
- **Personal appearance.** Choose a preset or custom accent and a light, dark, or system display mode for each staff account.

## Phone app (in development)

The phone app for solo agents is in `app/`. It has no login or server, and keeps its records in the browser for now. With Node.js installed, run `npm run dev` and open http://localhost:5180.
