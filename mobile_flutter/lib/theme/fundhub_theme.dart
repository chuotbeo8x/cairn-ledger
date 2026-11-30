import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// FundHub Brand Blue design system mirroring the web application.
class FundHubColors {
  static const Color brand = Color(0xFF0080EE);
  static const Color brandHover = Color(0xFF006CD1);
  static const Color brandDeep = Color(0xFF0058B8);
  static const Color brandVivid = Color(0xFF008FFC);
  static const Color brandCyan = Color(0xFF00A3EF);
  static const Color brandGreen = Color(0xFF1CC560);
  static const Color brandGreenBright = Color(0xFF38E378);

  static const Color canvas = Color(0xFFF5F8FC);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color subtle = Color(0xFFEDF3FA);
  static const Color border = Color(0xFFE2E8F0);

  static const Color inkPrimary = Color(0xFF0F172A);
  static const Color inkSecondary = Color(0xFF475569);
  static const Color inkMuted = Color(0xFF64748B);

  static const Color emerald = Color(0xFF059669);
  static const Color emeraldSoft = Color(0xFFECFDF5);
  static const Color amber = Color(0xFFD97706);
  static const Color amberSoft = Color(0xFFFFFBEB);
  static const Color crimson = Color(0xFFDC2626);
  static const Color crimsonSoft = Color(0xFFFEF2F2);
  static const Color skySoft = Color(0xFFE0F2FE);
}

class FundHubTheme {
  static const List<FontFeature> tabularFeatures = [FontFeature.tabularFigures()];

  static TextStyle mono({
    double size = 14,
    FontWeight weight = FontWeight.w600,
    Color color = FundHubColors.inkPrimary,
    double? letterSpacing,
  }) {
    return GoogleFonts.jetBrainsMono(
      fontSize: size,
      fontWeight: weight,
      color: color,
      letterSpacing: letterSpacing,
      fontFeatures: tabularFeatures,
    );
  }

  static LinearGradient get heroGradient => const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [
          FundHubColors.brandDeep,
          Color(0xFF007CE8),
          Color(0xFF0094F2),
        ],
      );

  static BoxDecoration get cardDecoration => BoxDecoration(
        color: FundHubColors.surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: FundHubColors.border.withValues(alpha: 0.9)),
        boxShadow: [
          BoxShadow(
            color: FundHubColors.brandDeep.withValues(alpha: 0.05),
            blurRadius: 16,
            offset: const Offset(0, 6),
          ),
        ],
      );

  static ThemeData light() {
    final baseText = GoogleFonts.dmSansTextTheme();
    final displayText = GoogleFonts.plusJakartaSansTextTheme();

    return ThemeData(
      useMaterial3: true,
      scaffoldBackgroundColor: FundHubColors.canvas,
      colorScheme: ColorScheme.fromSeed(
        seedColor: FundHubColors.brand,
        primary: FundHubColors.brand,
        onPrimary: Colors.white,
        secondary: FundHubColors.brandGreen,
        surface: FundHubColors.surface,
        error: FundHubColors.crimson,
      ),
      textTheme: baseText.copyWith(
        displaySmall: displayText.displaySmall?.copyWith(
          color: FundHubColors.inkPrimary,
          fontWeight: FontWeight.w800,
        ),
        headlineMedium: displayText.headlineMedium?.copyWith(
          color: FundHubColors.inkPrimary,
          fontWeight: FontWeight.w800,
        ),
        titleLarge: displayText.titleLarge?.copyWith(
          color: FundHubColors.inkPrimary,
          fontWeight: FontWeight.w700,
        ),
        titleMedium: displayText.titleMedium?.copyWith(
          color: FundHubColors.inkPrimary,
          fontWeight: FontWeight.w700,
        ),
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.white,
        foregroundColor: FundHubColors.inkPrimary,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: FundHubColors.brand,
          foregroundColor: Colors.white,
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: GoogleFonts.plusJakartaSans(
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: FundHubColors.inkPrimary,
          side: const BorderSide(color: FundHubColors.border),
          minimumSize: const Size(44, 44),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: FundHubColors.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: FundHubColors.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: FundHubColors.brand, width: 1.6),
        ),
      ),
    );
  }
}
