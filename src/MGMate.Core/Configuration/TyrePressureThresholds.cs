namespace MGMate.Core.Configuration;

/// <param name="LowBar">Below this a tyre is low: a warning on the dashboard and a notification.</param>
/// <param name="GoodBar">From this up to <paramref name="HighBar"/> a tyre is fine; between it and <paramref name="LowBar"/> it is on the low side.</param>
/// <param name="HighBar">Above this a tyre is overinflated: a warning and a notification.</param>
/// <param name="DropBar">
/// How far one tyre may fall behind the other three over <see cref="Helpers.TyreTrend.WindowDays"/>
/// days before that is a slow puncture. Zero switches the alert off.
/// </param>
/// <param name="RecommendedBar">
/// The maker's cold pressure for normal load, drawn across the tyre chart. The default is the
/// MG4 EV handbook's 2.5 bar (about 36 psi), front and rear, for every wheel size.
/// </param>
public record TyrePressureThresholds(
    double LowBar, double GoodBar, double HighBar, double DropBar = 0.15, double RecommendedBar = 2.5)
{
    /// <summary>
    /// How far under the recommended pressure still counts as right: a tyre set to 36 psi is at
    /// 2.48 bar, and the car reports in small steps.
    /// </summary>
    public const double RecommendedMarginBar = 0.05;

    public static readonly TyrePressureThresholds Default =
        new(LowBar: 2.2, GoodBar: 2.45, HighBar: 3.2, DropBar: 0.15, RecommendedBar: 2.5);

    /// <summary>Where a tyre is fine from, for a recommended pressure, when nothing else was configured.</summary>
    public static double GoodBarFor(double recommendedBar) => Math.Round(recommendedBar - RecommendedMarginBar, 2);
}
