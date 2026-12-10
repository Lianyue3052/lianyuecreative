# Atelier Board Firestore Security Spec (Phase 0)

## Data Invariants
1. Every document lives strictly under `/users/{userId}/...` and is readable/writable only when `request.auth != null && request.auth.uid == userId && request.auth.token.email_verified == true`.
2. Every document ID (`itemId`, `versionId`, `docId`, `eventId`, `imageId`) matches `^[a-zA-Z0-9_\-]+$` and is `<= 128` characters.
3. Workspace items (`/users/{userId}/items/{itemId}`) require valid `type` (from the 21 item types), `title` (`string <= 500`), `tags` (`list <= 20` of strings), `links` (`list <= 200`), immutable `id`, `type`, and `createdAt`.
4. Item versions (`/users/{userId}/items/{itemId}/versions/{versionId}`) are immutable after creation, tied to `itemId == itemId`, and store a valid snapshot (`type` string, `title` string, `tags` list).
5. Images (`/users/{userId}/images/{imageId}`) strictly enforce `mimeType == 'image/jpeg'`, `sizeBytes <= 716800` (700 KB), `dataUrl.size() <= 980000`, and valid positive dimensions.
6. Unmatched paths fail closed (`allow read, write: if false;`).

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated `get` on `/users/u1/items/card_1`.
2. Second Google account (`uid = u2`) attempting `get` or `list` on `/users/u1/items`.
3. Second Google account (`uid = u2`) attempting `write` to `/users/u1/settings/appearance_v1`.
4. Authenticated `u1` with `email_verified == false` attempting `create` on `/users/u1/items/card_1`.
5. Oversized path ID (`itemId` length 200 or containing invalid characters) on `/users/u1/items/...`.
6. Shadow field (`isAdmin: true`) injected on `/users/u1/items/card_1` `create`.
7. Invalid `type: "unknown_type"` or non-string `title: 123` on `/users/u1/items/card_1`.
8. Non-string first element in `tags: [123]` or `tags.size() > 20` on `/users/u1/items/card_1`.
9. Oversized `body` (> 300,000 chars) on `/users/u1/items/note_1`.
10. Update changing immutable `type` or `createdAt` or `id` on `/users/u1/items/card_1`.
11. Video upload spoof (`mimeType: "video/mp4"`) or `sizeBytes: 900000` (> 700 KB) on `/users/u1/images/img_1`.
12. Mismatched `itemId` inside `/users/u1/items/item_a/versions/ver_1` (`data.itemId == "item_b"`).
