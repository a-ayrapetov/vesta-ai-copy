# Vesta for iPhone

This iOS 17 SwiftUI project uses the shared **Vesta** scheme and has no third-party packages. The proposed bundle ID is `co.ayrapetov.vesta`.

Shop searches the live Vesta catalog only after a search is submitted. Native Saved keeps selected offers in protected app storage, excluded from backup. Its Clear action removes only that list. The stylist keeps its own wardrobe and chats in the app’s WebKit workspace. Retailer links open in Safari.

**Find my look** uses `https://vestastyles.com/shop#find-my-look`. The deployed Shop must support this entry point and have visitor access enabled. Try it on uses Shop’s existing scoped offer handoff. Neither action submits a photo automatically.

## Before release

- On a Mac, open `Vesta.xcodeproj`, select the **Vesta** scheme and an iPhone simulator, then run **Product > Test**. Four XCTest cases cover the search contract, link policy, exact-size selection and local saves.
- On an iPhone, check first-time and denied camera and library access, photo cancellation, visitor entry, returning from a store and both Saved lists. Review the privacy manifest and App Store disclosures against the production services.
- Select the authorized signing team, confirm the bundle ID, set the next build number, then archive for distribution when approved.

The Windows review verified project structure and an offline simulation of the Shop handoff. Compilation, XCTest, device checks, signing and distribution remain open.
