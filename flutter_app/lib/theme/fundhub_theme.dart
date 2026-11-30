import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class FundHubColors {
  static const Color brand = Color(0xFF0080EE);
  static const Color brandHover = Color(0xFF006CD1);
  static const Color brandDeep = Color(0xFF0058B8);
  static const Color brandVivid = Color(0xFF008FFC);
  static const Color brandCyan = Color(0xFF00A3EF);
  static const Color brandGreen = Color(0xFF1CC560);
  static const Color brandGreenLight = Color(0xFF38E378);

  static const Color canvas = Color(0xFFF5F8FC);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color subtle = Color(0xFFEDF3FA);
  static const Color border = Color(0xFFE2E8F0);

  static const Color inkPrimary = Color(0xFF0F172A);
  static const Color inkSecondary = Color(0xFF475569);
  static const Color inkMuted = Color(0xFF64748B);

  static const Color emerald = Color(0xFF059669);
  static const Color emeraldBg = Color(0xFFECFDF5);
  static const Color amber = Color(0xFFD97706);
  static const Color amberBg = Color(0xFFFFFBEB);
  static const Color crimson = Color(0xFFDC2626);
  static const Color crimsonBg = Color(0xFFFEF2F2);
}

class FundHubTheme {
  static const LinearGradient heroGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [
      FundHubColors.brandDeep,
      FundHubColors.brand,
      FundHubColors.brandCyan,
    ],
  );

  static TextStyle mono({
    double fontSize = 14,
    FontWeight fontWeight = FontWeight.w600,
    Color color = FundHubColors.inkPrimary,
  }) {
    return GoogleFonts.jetBrainsMono(
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
  }

  static ThemeData light() {
    final base = ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      colorScheme: ColorScheme.fromSeed(
        seedColor: FundHubColors.brand,
        primary: FundHubColors.brand,
        secondary: FundHubColors.brandGreen,
        surface: FundHubColors.surface,
        error: FundHubColors.crimson,
      ),
      scaffoldBackgroundColor: FundHubColors.canvas,
    );

    return base.copyWith(
      textTheme: GoogleFonts.dmSansTextTheme(base.textTheme).copyWith(
        headlineSmall: GoogleFonts.plusJakartaSans(
          fontWeight: FontWeight.w800,
          color: FundHubColors.inkPrimary,
          letterSpacing: -0.4,
        ),
        titleLarge: GoogleFonts.plusJakartaSans(
          fontWeight: FontWeight.w700,
          color: FundHubColors.inkPrimary,
          letterSpacing: -0.2,
        ),
        titleMedium: GoogleFonts.plusJakartaSans(
          fontWeight: FontWeight.w700,
          color: FundHubColors.inkPrimary,
        ),
        bodyMedium: GoogleFonts.dmSans(
          color: FundHubColors.inkPrimary,
        ),
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.white,
        foregroundColor: FundHubColors.inkPrimary,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        surfaceTintColor: Colors.transparent,
      ),
      cardTheme: CardThemeData(
        color: FundHubColors.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: FundHubColors.border),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: FundHubColors.brand,
          foregroundColor: Colors.white,
          minimumSize: const Size(0, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
          textStyle: GoogleFonts.plusJakartaSans(
            fontSize: 13,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: FundHubColors.inkPrimary,
          side: const BorderSide(color: FundHubColors.border),
          minimumSize: const Size(0, 44),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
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
          borderSide: const BorderSide(color: FundHubColors.brand, width: 1.8),
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: Colors.white,
        indicatorColor: FundHubColors.brand.withValues(alpha: 0.12),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            color: selected ? FundHubColors.brand : FundHubColors.inkMuted,
          );
        }),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return GoogleFonts.dmSans(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? FundHubColors.brand : FundHubColors.inkMuted,
          );
        }),
      ),
    );
  }
}
