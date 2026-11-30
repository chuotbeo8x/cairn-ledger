// ignore_for_file: lines_longer_than_80_chars, avoid_classes_with_only_static_members
import 'package:firebase_core/firebase_core.dart' show FirebaseOptions;
import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, kIsWeb, TargetPlatform;

/// FundHub Firebase Configuration targeting project `battrace`
/// and Enterprise Firestore database `ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218`.
///
/// For native Android / iOS builds, run:
///   dart pub global activate flutterfire_cli
///   flutterfire configure --project=battrace
/// to populate platform-specific Android/iOS appId & OAuth client IDs while
/// keeping [firestoreDatabaseId] unchanged.
class DefaultFirebaseOptions {
  static const String firestoreDatabaseId =
      'ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218';

  static FirebaseOptions get currentPlatform {
    if (kIsWeb) {
      return web;
    }
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return android;
      case TargetPlatform.iOS:
        return ios;
      case TargetPlatform.macOS:
        return macos;
      case TargetPlatform.windows:
        return web;
      case TargetPlatform.linux:
        throw UnsupportedError(
          'DefaultFirebaseOptions have not been configured for linux.',
        );
      default:
        throw UnsupportedError(
          'DefaultFirebaseOptions are not supported for this platform.',
        );
    }
  }

  static const FirebaseOptions web = FirebaseOptions(
    apiKey: String.fromEnvironment(
      'FIREBASE_API_KEY',
      defaultValue: 'AIzaSyDob_S7qlnbkze1ikOtgnQq-HckCfLNIN4',
    ),
    appId: String.fromEnvironment(
      'FIREBASE_WEB_APP_ID',
      defaultValue: '1:20546086688:web:14c64a3b73a2b199401945',
    ),
    messagingSenderId: '20546086688',
    projectId: 'battrace',
    authDomain: 'battrace.firebaseapp.com',
    storageBucket: 'battrace.firebasestorage.app',
  );

  // Replace appId after running `flutterfire configure --project=battrace`
  // or pass via --dart-define=FIREBASE_ANDROID_APP_ID=...
  static const FirebaseOptions android = FirebaseOptions(
    apiKey: String.fromEnvironment(
      'FIREBASE_ANDROID_API_KEY',
      defaultValue: 'AIzaSyDob_S7qlnbkze1ikOtgnQq-HckCfLNIN4',
    ),
    appId: String.fromEnvironment(
      'FIREBASE_ANDROID_APP_ID',
      defaultValue: '1:20546086688:web:14c64a3b73a2b199401945',
    ),
    messagingSenderId: '20546086688',
    projectId: 'battrace',
    storageBucket: 'battrace.firebasestorage.app',
  );

  static const FirebaseOptions ios = FirebaseOptions(
    apiKey: String.fromEnvironment(
      'FIREBASE_IOS_API_KEY',
      defaultValue: 'AIzaSyDob_S7qlnbkze1ikOtgnQq-HckCfLNIN4',
    ),
    appId: String.fromEnvironment(
      'FIREBASE_IOS_APP_ID',
      defaultValue: '1:20546086688:web:14c64a3b73a2b199401945',
    ),
    messagingSenderId: '20546086688',
    projectId: 'battrace',
    storageBucket: 'battrace.firebasestorage.app',
    iosBundleId: 'com.fundhub.app',
  );

  static const FirebaseOptions macos = FirebaseOptions(
    apiKey: String.fromEnvironment(
      'FIREBASE_IOS_API_KEY',
      defaultValue: 'AIzaSyDob_S7qlnbkze1ikOtgnQq-HckCfLNIN4',
    ),
    appId: String.fromEnvironment(
      'FIREBASE_IOS_APP_ID',
      defaultValue: '1:20546086688:web:14c64a3b73a2b199401945',
    ),
    messagingSenderId: '20546086688',
    projectId: 'battrace',
    storageBucket: 'battrace.firebasestorage.app',
    iosBundleId: 'com.fundhub.app',
  );
}
