import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

/// Firebase runtime configuration for FundHub Mobile.
///
/// Connects to the exact same Firestore named database used by the FundHub web app:
/// - Project ID: battrace
/// - Firestore Database ID: ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218
///
/// Run `flutterfire configure --project=battrace` or pass `--dart-define` flags
/// to bind native Android (`google-services.json`) & iOS (`GoogleService-Info.plist`) apps.
class FundHubFirebaseConfig {
  static const String projectId = String.fromEnvironment(
    'FIREBASE_PROJECT_ID',
    defaultValue: 'battrace',
  );

  static const String firestoreDatabaseId = String.fromEnvironment(
    'FIREBASE_DATABASE_ID',
    defaultValue: 'ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218',
  );

  static const String messagingSenderId = String.fromEnvironment(
    'FIREBASE_MESSAGING_SENDER_ID',
    defaultValue: '20546086688',
  );

  static const String storageBucket = String.fromEnvironment(
    'FIREBASE_STORAGE_BUCKET',
    defaultValue: 'battrace.firebasestorage.app',
  );

  static const String authDomain = String.fromEnvironment(
    'FIREBASE_AUTH_DOMAIN',
    defaultValue: 'battrace.firebaseapp.com',
  );

  static const String androidApiKey = String.fromEnvironment('FIREBASE_ANDROID_API_KEY');
  static const String androidAppId = String.fromEnvironment('FIREBASE_ANDROID_APP_ID');
  static const String iosApiKey = String.fromEnvironment('FIREBASE_IOS_API_KEY');
  static const String iosAppId = String.fromEnvironment('FIREBASE_IOS_APP_ID');
  static const String iosBundleId = String.fromEnvironment(
    'FIREBASE_IOS_BUNDLE_ID',
    defaultValue: 'com.fundhub.mobile',
  );
  static const String webApiKey = String.fromEnvironment('FIREBASE_WEB_API_KEY');
  static const String webAppId = String.fromEnvironment('FIREBASE_WEB_APP_ID');

  /// Returns explicit [FirebaseOptions] when provided via `--dart-define`,
  /// otherwise returns `null` so native `google-services.json` / `GoogleService-Info.plist`
  /// is used automatically by [Firebase.initializeApp].
  static FirebaseOptions? get currentPlatformOrNull {
    if (kIsWeb) {
      if (webApiKey.isEmpty || webAppId.isEmpty) return null;
      return FirebaseOptions(
        apiKey: webApiKey,
        appId: webAppId,
        messagingSenderId: messagingSenderId,
        projectId: projectId,
        authDomain: authDomain,
        storageBucket: storageBucket,
      );
    }

    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        if (androidApiKey.isEmpty || androidAppId.isEmpty) return null;
        return FirebaseOptions(
          apiKey: androidApiKey,
          appId: androidAppId,
          messagingSenderId: messagingSenderId,
          projectId: projectId,
          storageBucket: storageBucket,
        );
      case TargetPlatform.iOS:
      case TargetPlatform.macOS:
        if (iosApiKey.isEmpty || iosAppId.isEmpty) return null;
        return FirebaseOptions(
          apiKey: iosApiKey,
          appId: iosAppId,
          messagingSenderId: messagingSenderId,
          projectId: projectId,
          storageBucket: storageBucket,
          iosBundleId: iosBundleId,
        );
      default:
        return null;
    }
  }
}
