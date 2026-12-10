# Atelier Board — Firebase Rules & Setup

## Firestore Security Rules (Minimal Owner-Only Rule)

If you ever paste rules manually into the Firebase Console, you can restrict all user data under `/users/{userId}` with:

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

The production `firestore.rules` file in this repository extends that owner check with per-collection field validation (`type`, `title` text length, `tags` list checks, JPEG-only <= 700 KB image enforcement, and immutable version snapshots).

## Authorized Domains (Google Sign-In)

If you host Atelier Board on a custom domain, add that hostname in:
**Firebase Console -> Authentication -> Settings -> Authorized domains**.
