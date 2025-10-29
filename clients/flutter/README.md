# Flutter Resumable Upload Toolkit

The Dart utilities in this folder mirror the behaviour of the React client but are tailored for Flutter + Riverpod applications.  They can be dropped into any project without additional dependencies beyond `http`, `riverpod`, and `shared_preferences`.

## Files

| File | Purpose |
| --- | --- |
| `lib/resumable_upload_service.dart` | Core service that handles chunking, retries, and completion polling. |
| `lib/resumable_upload_provider.dart` | Riverpod provider + state representation for UI layers. |
| `lib/resumable_upload_widget.dart` | Example widget that wires everything together with progress + retry controls. |

## Getting Started

1. Copy the `lib` files into your Flutter project.
2. Add the dependencies below to `pubspec.yaml`:
   ```yaml
   dependencies:
     http: ^0.13.0
     riverpod: ^2.4.0
     shared_preferences: ^2.1.0
   ```
3. Wrap your app with `ProviderScope` and render `ResumableUploadWidget`.

Uploads automatically resume after the app is backgrounded or restarted thanks to the persisted upload session metadata.
