import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:provider/provider.dart';

import 'firebase_options.dart';
import 'screens/home_shell.dart';
import 'screens/sign_in_screen.dart';
import 'state/app_controller.dart';
import 'theme/fundhub_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    await Firebase.initializeApp(
      options: DefaultFirebaseOptions.currentPlatform,
    );
  } catch (_) {
    // Allow UI preview in Demo Mode even if native Firebase isn't configured yet.
  }
  runApp(const FundHubApp());
}

class FundHubApp extends StatelessWidget {
  const FundHubApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider<AppController>(
      create: (_) => AppController(),
      child: MaterialApp(
        title: 'FundHub — Your Funds, One Place',
        debugShowCheckedModeBanner: false,
        theme: FundHubTheme.light(),
        home: const _AuthGate(),
      ),
    );
  }
}

class _AuthGate extends StatelessWidget {
  const _AuthGate();

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    if (ctrl.authLoading) {
      return Scaffold(
        backgroundColor: FundHubColors.canvas,
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SvgPicture.asset(
                'assets/images/logo_fundhub.svg',
                width: 48,
                height: 48,
              ),
              const SizedBox(height: 16),
              const CircularProgressIndicator(color: FundHubColors.brand),
              const SizedBox(height: 12),
              Text(
                ctrl.lang == 'vi'
                    ? 'Đang kết nối FundHub...'
                    : 'Connecting FundHub...',
                style: const TextStyle(
                  fontSize: 13,
                  color: FundHubColors.inkMuted,
                ),
              ),
            ],
          ),
        ),
      );
    }

    if (ctrl.user == null && !ctrl.demoMode) {
      return const SignInScreen();
    }
    return const HomeShell();
  }
}
