using MGMate.Core.Helpers;
using MGMate.Core.Interfaces;

namespace MGMate.Worker.Services;

/// <summary>
/// Runs <see cref="ChargeRecorder"/> for every vehicle on a timer. A charge counts as finished once
/// the car has not reported charging for <see cref="ChargeSegmenter.PauseThreshold"/>.
/// </summary>
public class ChargeRecorderService(
    ILogger<ChargeRecorderService> logger,
    IServiceScopeFactory scopeFactory) : PeriodicBackgroundService(logger)
{
    protected override string Name => "Charge recorder";

    protected override TimeSpan Interval => TimeSpan.FromMinutes(5);

    // Charges saved before the charger's energy was recorded get it once per start of the Worker:
    // one without the readings for it would otherwise be read again every five minutes. Charges
    // saved with too low an end level are corrected in the same pass.
    private bool _backfilled;

    protected override async Task RunOnceAsync(CancellationToken ct)
    {
        using var scope = scopeFactory.CreateScope();
        var vehicles = await scope.ServiceProvider.GetRequiredService<IVehicleRepository>().GetAllAsync(ct);
        var recorder = new ChargeRecorder(
            scope.ServiceProvider.GetRequiredService<ITelemetryRepository>(),
            scope.ServiceProvider.GetRequiredService<IChargeRepository>(),
            logger);

        foreach (var vehicle in vehicles)
        {
            var saved = await recorder.RecordAsync(vehicle.Id, DateTime.UtcNow, ct);
            if (saved > 0)
                logger.LogInformation("Saved {Count} finished charge(s) for VIN={Vin}", saved, LogRedaction.Vin(vehicle.Vin));
            if (!_backfilled)
            {
                var filled = await recorder.BackfillChargerEnergyAsync(vehicle.Id, ct);
                if (filled > 0)
                    logger.LogInformation("Worked out the charger's energy for {Count} earlier charge(s) for VIN={Vin}", filled, LogRedaction.Vin(vehicle.Vin));
                var corrected = await recorder.CorrectEndLevelsAsync(vehicle.Id, DateTime.UtcNow, ct);
                if (corrected > 0)
                    logger.LogInformation("Corrected the end level of {Count} earlier charge(s) for VIN={Vin}", corrected, LogRedaction.Vin(vehicle.Vin));
            }
        }
        _backfilled = true;
    }
}
