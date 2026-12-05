using System.Collections.Concurrent;
using MGMate.Core.Helpers;
using MGMate.Core.Interfaces;
using MGMate.Core.Models;
using MGMate.Data;
using MGMate.Data.Extensions;
using Microsoft.Extensions.Localization;

namespace MGMate.Worker.Mqtt;

/// <summary>
/// Stores a telemetry message as a field on the vehicle's current telemetry row, and watches the
/// engine across messages: this is the one place that tells a start from a stop. Last in the
/// consumer's chain, so it takes every vehicle message nothing more specific claimed.
/// </summary>
public sealed class TelemetryHandler(
    ILogger logger,
    VehicleResolver vehicles,
    IPushSender pushSender,
    IStringLocalizer<NotificationStrings> strings,
    Func<string, string, CancellationToken, Task>? publish = null) : IMqttMessageHandler
{
    // MQTT polling cycles emit several messages within ~2 seconds (one per topic). Messages
    // arriving within this window are merged into the same DB row so that each row represents a
    // complete poll rather than a single field, reducing row count by ~9x and ensuring all chart
    // fields land in the same sample.
    //
    // This state is read, awaited on (the DB call in MergeOrAddTelemetryAsync), then written back,
    // which a plain lock can't cover without blocking across an await. Each vehicle gets its own
    // SemaphoreSlim instead (same pattern as VehicleCommandGate), rather than relying on MQTTnet
    // invoking ApplicationMessageReceivedAsync for one message at a time, an implementation detail
    // this class shouldn't assume. The dictionary itself is concurrent for the same reason: two
    // different vehicles may write it at once.
    private static readonly TimeSpan MergeWindow = TimeSpan.FromSeconds(15);

    // A row carries the time of its first message. The window above is measured from the latest
    // one, so messages that keep coming less than 15 seconds apart (two polls back to back, or a
    // backlog) would otherwise all land in one row, however long that went on. Past this age the
    // row is closed and the next message starts a new one.
    internal static readonly TimeSpan MaxRowSpan = TimeSpan.FromSeconds(30);
    internal readonly ConcurrentDictionary<int, (long RowId, DateTime RecordedAt, DateTime StartedAt)> _mergeState = new();
    private readonly ConcurrentDictionary<int, SemaphoreSlim> _mergeGates = new();

    // Subtopics already reported as unmapped. The gateway republishes every topic on every poll, so
    // one it adds after a release would otherwise write a warning per poll, for good.
    private readonly ConcurrentDictionary<string, byte> _reportedUnmapped = new();

    // The last known EngineRunning per VIN. The first observation for a VIN only seeds it and never
    // counts as a start or a stop, which keeps a deploy or crash mid-drive from alerting.
    private readonly VinStateTracker<bool> _engineRunning = new();

    // The last known odometer per VIN. A drive the gateway never followed shows up as the odometer
    // moving, so a rise asks the gateway to follow the drive. The first reading only seeds the baseline.
    private readonly ConcurrentDictionary<string, double> _lastOdometerKm = new();

    // A flapping EngineRunning signal (reconnect or replay noise) would otherwise push on every
    // observed start. The gate also checks AppNotifications, so a restart does not forget a push
    // it just sent.
    private readonly NotificationCooldownGate _engineStartCooldownGate = new(NotificationCooldownGate.AlertCooldown);

    // When the gateway was last asked for a live poll to follow a drive, per VIN.
    internal static readonly TimeSpan FollowRequestCooldown = TimeSpan.FromMinutes(5);
    private readonly ConcurrentDictionary<string, DateTime> _lastFollowRequest = new();

    // When each vehicle parked, until its parking poll's position is in. The gateway publishes a
    // poll's basic status (the engine stopping among it) before that poll's GPS fix, so at the
    // moment the engine stops the merged position is still the previous poll's: at speed, hundreds
    // of metres back, which the moved-while-parked check then took for a move.
    private readonly ConcurrentDictionary<int, DateTime> _awaitingParkedFix = new();

    // Arriving at and leaving home or work, for the places that ask for it.
    private readonly PlaceAlerts _placeAlerts = new(logger, pushSender, strings);

    // Topics the gateway publishes that are left out on purpose, so they are no news either:
    // hybrid_electrical_range repeats drivetrain/range (see TelemetryMapper), and
    // chargingDataAvailable only goes offline after charge status requests fail, which
    // refresh/lastChargeState already dates.
    private static readonly HashSet<string> NotStoredSubtopics = new(StringComparer.Ordinal)
    {
        "drivetrain/hybrid_electrical_range",
        "drivetrain/chargingDataAvailable",
    };

    public async Task<bool> TryHandleAsync(MqttMessage message, CancellationToken ct)
    {
        if (message.Vehicle is not { } topic)
            return false;

        var (saicUser, vin, subtopic) = topic;
        var payload = message.Payload;
        // VIN and account email identify one person; only the Debug lines carry them in full.
        var vinForLog = LogRedaction.Vin(vin);

        var patch = new TelemetrySnapshot();
        var mapping = TelemetryMapper.Map(patch, subtopic, payload);
        if (mapping == TelemetryMapping.MalformedPayload)
        {
            logger.LogWarning("Unreadable payload on a telemetry topic - VIN={Vin} subtopic={Subtopic} payloadBytes={PayloadBytes}", vinForLog, subtopic, payload.Length);
            return true;
        }

        if (mapping == TelemetryMapping.UnknownTopic)
        {
            var ns = subtopic.Split('/')[0];
            // "command" is the gateway's command/error event, which repeats the failure its
            // {topic}/result already carried. A {topic}/set is a command the Api published, which
            // the broker hands back to this subscriber too.
            if (ns is "info" or "refresh" or "_internal" or "available" or "command"
                || NotStoredSubtopics.Contains(subtopic)
                || subtopic.EndsWith("/set", StringComparison.Ordinal))
                logger.LogDebug("MQTT metadata (skipped) - VIN={Vin} subtopic={Subtopic}", vin, subtopic);
            else if (_reportedUnmapped.TryAdd(subtopic, 0))
                logger.LogWarning("Unmapped telemetry topic (reported once per topic until restart) - VIN={Vin} subtopic={Subtopic} payloadBytes={PayloadBytes}", vinForLog, subtopic, payload.Length);
            else
                logger.LogDebug("Unmapped telemetry topic - VIN={Vin} subtopic={Subtopic}", vin, subtopic);
            return true;
        }

        logger.LogDebug("MQTT mapped - VIN={Vin} subtopic={Subtopic} payloadBytes={PayloadBytes}", vin, subtopic, payload.Length);

        try
        {
            using var resolved = await vehicles.ResolveAsync(vin, saicUser, ct);
            var vehicleId = resolved.VehicleId;
            var telemetryRepo = resolved.Services.GetRequiredService<ITelemetryRepository>();
            var db = resolved.Services.GetRequiredService<AppDbContext>();
            var notifications = resolved.Services.GetRequiredService<INotificationRepository>();
            var places = resolved.Services.GetRequiredService<ICommutePlaceRepository>();

            patch.VehicleId = vehicleId;
            patch.RecordedAt = DateTime.UtcNow;

            await MergeOrAddTelemetryAsync(vehicleId, patch, telemetryRepo, ct);
            await ParkAtThisPollsFixAsync(vehicleId, patch, telemetryRepo, resolved.Vehicles, places, ct);
            await ArriveWithoutAFixAsync(vin, vehicleId, patch.RecordedAt, resolved.Vehicles, places, ct);

            var transition = await ObserveEngineAsync(vin, patch, notifications, ct, () => FollowTheDriveAsync(saicUser, vin, ct));
            await ObserveOdometerAsync(vin, patch, () => FollowTheDriveAsync(saicUser, vin, ct, "Odometer moved"));
            if (transition == StateTransition.TurnedOn && vehicleId > 0)
                await _placeAlerts.EngineStartedAsync(vehicleId, await resolved.Vehicles.GetByVinAsync(vin, ct), places, ct);

            if (patch is not { Latitude: null, Longitude: null } && _placeAlerts.IsLeaving(vehicleId)
                && await telemetryRepo.GetMergedLatestAsync(vehicleId, ct) is { Latitude: { } lat, Longitude: { } lon })
                await _placeAlerts.PositionAsync(vehicleId, lat, lon, ct);

            if (transition == StateTransition.TurnedOff && vehicleId > 0)
            {
                // The engine stopping ends the trip and parks the car: the Api refreshes the trip
                // list, and the push checks give the driver a grace period before warning about an
                // open door or window, and watch for the car leaving the spot it parked on.
                var parkedAt = await telemetryRepo.GetMergedLatestAsync(vehicleId, ct);
                await resolved.Vehicles.SetParkedAsync(vehicleId, patch.RecordedAt, parkedAt?.Latitude, parkedAt?.Longitude, ct);
                _awaitingParkedFix[vehicleId] = patch.RecordedAt;
                _placeAlerts.Parked(vehicleId, patch.RecordedAt);
                await db.Database.NotifyAsync(PgChannels.TripCompleted, vehicleId.ToString(), ct);
                logger.LogInformation("Trip completed for vehicleId={VehicleId} - notifying SignalR clients", vehicleId);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to persist telemetry for VIN={Vin} topic={Topic}", vinForLog, LogRedaction.MqttTopic(message.Topic));
        }

        return true;
    }

    /// <summary>
    /// A position from the poll the car parked in (within <see cref="MergeWindow"/> of the engine
    /// stopping) is where it parked, so it replaces the previous poll's fix stored a moment ago.
    /// Read back merged, since a gateway may send latitude and longitude as separate topics. Later
    /// fixes are the car reporting from its spot, which the moved-while-parked check compares.
    /// </summary>
    internal async Task ParkAtThisPollsFixAsync(
        int vehicleId, TelemetrySnapshot patch, ITelemetryRepository telemetryRepo, IVehicleRepository vehicleRepo,
        ICommutePlaceRepository places, CancellationToken ct)
    {
        if (!_awaitingParkedFix.TryGetValue(vehicleId, out var parkedAt)) return;
        // Past the window any message ends the wait, fix or not, so a car parked where it has no
        // GPS (a garage) does not leave its entry behind until it next moves.
        if (patch.RecordedAt - parkedAt > MergeWindow)
        {
            _awaitingParkedFix.TryRemove(vehicleId, out _);
            return;
        }
        if (patch is { Latitude: null, Longitude: null }) return;

        var merged = await telemetryRepo.GetMergedLatestAsync(vehicleId, ct);
        await vehicleRepo.SetParkedAsync(vehicleId, parkedAt, merged?.Latitude, merged?.Longitude, ct);
        await _placeAlerts.ParkedAtAsync(vehicleId, merged?.Latitude, merged?.Longitude, places, ct);
    }

    /// <summary>
    /// A parking whose poll sent no position within <see cref="MergeWindow"/> (a garage without GPS,
    /// a gateway that skipped it): the arrival is told from where the car was taken to have parked,
    /// the position the engine stopping found.
    /// </summary>
    private async Task ArriveWithoutAFixAsync(
        string vin, int vehicleId, DateTime now, IVehicleRepository vehicleRepo, ICommutePlaceRepository places, CancellationToken ct)
    {
        if (!_placeAlerts.IsAwaitingArrival(vehicleId, out var parkedAt) || now - parkedAt <= MergeWindow) return;

        var vehicle = await vehicleRepo.GetByVinAsync(vin, ct);
        await _placeAlerts.ParkedAtAsync(vehicleId, vehicle?.ParkedLatitude, vehicle?.ParkedLongitude, places, ct);
    }

    // Serializes read-await-write access to _mergeState per vehicle so two concurrently
    // dispatched messages for the same vehicle can't race on which row they merge into.
    internal async Task MergeOrAddTelemetryAsync(
        int vehicleId, TelemetrySnapshot patch, ITelemetryRepository telemetryRepo, CancellationToken ct)
    {
        var gate = _mergeGates.GetOrAdd(vehicleId, static _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (_mergeState.TryGetValue(vehicleId, out var last) &&
                patch.RecordedAt - last.RecordedAt <= MergeWindow &&
                patch.RecordedAt - last.StartedAt <= MaxRowSpan)
            {
                await telemetryRepo.MergeIntoAsync(last.RowId, patch, ct);
                _mergeState[vehicleId] = (last.RowId, patch.RecordedAt, last.StartedAt);
            }
            else
            {
                var newId = await telemetryRepo.AddAsync(patch, ct);
                _mergeState[vehicleId] = (newId, patch.RecordedAt, patch.RecordedAt);
            }
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Asks the gateway for a live poll: the moment the engine is seen running, and — for a drive MG
    /// never announced, where the engine state is never seen — the moment the odometer moves. The
    /// gateway only starts following a drive (a live poll every 30 s, which is where the route comes
    /// from) when MG sends a "vehicle started" message, and MG does not always send one: not for a
    /// start with the phone's digital key, for one. The cached status read, every 30 seconds, cannot
    /// catch the engine running (it does not carry the engine state), so a rise on the odometer asks
    /// the gateway to follow the drive; a live poll that sees the car running makes the gateway follow
    /// it from there. Once the engine is known running the odometer stops asking: the gateway was asked
    /// at the start, or is following already, and the rises of one long drive would otherwise ask
    /// again every five minutes and wake the car for polls it makes on its own.
    /// When the gateway is following already, this is one extra poll.
    /// </summary>
    internal async Task FollowTheDriveAsync(string saicUser, string vin, CancellationToken ct, string reason = "Engine seen running")
    {
        if (publish is null) return;

        // A live poll wakes the car. One is enough to make the gateway follow a drive, so neither
        // an engine reading that flips back and forth (a cached status that lags behind a live one)
        // nor an odometer that keeps rising in one drive gets to ask for one each time.
        var now = DateTime.UtcNow;
        if (_lastFollowRequest.TryGetValue(vin, out var asked) && now - asked < FollowRequestCooldown) return;
        _lastFollowRequest[vin] = now;

        try
        {
            logger.LogInformation("{Reason} for VIN={Vin} - asking the gateway for a live poll so it follows the drive", reason, LogRedaction.Vin(vin));
            await publish($"saic/{saicUser}/vehicles/{vin}/refresh/mode/set", "force", ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Could not ask the gateway for a live poll - VIN={Vin}", LogRedaction.Vin(vin));
        }
    }

    /// <summary>
    /// Follows the odometer across messages. A drive the gateway never followed shows up as the
    /// odometer moving, and a rise asks the gateway for a live poll the same way an engine start
    /// does: otherwise a drive MG never announced goes unfollowed. The first reading only seeds
    /// the baseline, and a rise too small to be a drive is rounding or a late reading. Once the
    /// engine is known running the rises ask nothing: a drive whose engine was seen was asked for
    /// at its start, or is one MG announced and the gateway follows on its own.
    /// </summary>
    // onMoved runs on the rise, before anything else, so a slow push service does not hold it up.
    internal async Task ObserveOdometerAsync(string vin, TelemetrySnapshot snapshot, Func<Task>? onMoved = null)
    {
        if (snapshot.OdometerKm is not { } km) return;

        var hadPrevious = _lastOdometerKm.TryGetValue(vin, out var previous);
        _lastOdometerKm[vin] = km;
        if (!hadPrevious || km - previous < OdometerMoveThresholdKm) return;

        // The trigger is for a drive MG never announced, where the engine state is never seen. A
        // car whose engine is known running has been asked for at its start, or is one the gateway
        // follows on its own announcement: asking again every five minutes across the drive would
        // only wake the car for the polls it makes anyway.
        if (_engineRunning.TryGet(vin, out var engineRunning) && engineRunning) return;

        if (onMoved is not null) await onMoved();
    }

    // The smallest rise on the odometer that means "the car moved": far more than one poll's
    // rounding, far less than any drive, so a start is caught as it begins rather than after it.
    internal const double OdometerMoveThresholdKm = 0.5;

    /// <summary>
    /// Follows the engine across messages. A start sends the engine-start push, once per cooldown.
    /// </summary>
    /// <returns>What the message changed about the engine; a message without an engine reading changes nothing.</returns>
    // onStarted runs on a start, before the push goes out, so a slow push service does not hold it up.
    internal async Task<StateTransition> ObserveEngineAsync(
        string vin, TelemetrySnapshot snapshot, INotificationRepository notifications, CancellationToken ct, Func<Task>? onStarted = null)
    {
        if (snapshot.EngineRunning is not { } running)
            return StateTransition.Unchanged;

        var hadPrevious = _engineRunning.TryUpdate(vin, running, out var wasRunning);
        var transition = BoolTransitionDetector.Detect(hadPrevious, wasRunning, running);

        if (transition == StateTransition.TurnedOn)
        {
            if (onStarted is not null) await onStarted();

            var shouldNotify = await _engineStartCooldownGate.ShouldNotifyAsync(
                vin, snapshot.VehicleId, NotificationCategories.EngineStart, notifications, ct);
            if (shouldNotify)
            {
                logger.LogInformation("Engine started for VIN={Vin} - sending push notification", LogRedaction.Vin(vin));
                await pushSender.SendToAllAsync(
                    strings["EngineStartTitle"], strings["EngineStartBody"], ct,
                    NotificationCategories.EngineStart, snapshot.VehicleId);
            }
        }

        return transition;
    }
}
